"""Performance reviews. Private: other modules use ``orgflow.modules.performance.interface``.

A review belongs to one employee in one cycle. Every step a person submits is stored once, forever
(``ReviewSubmission`` is append-only for the runtime role); until then it lives in a mutable
``ReviewDraft`` that only its author can read. Increment proposals keep only the id of the payroll
salary change they created (no foreign key into an optional module); the amounts are salary data
and are masked in the audit log.
"""

from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower

from orgflow.common.models import BaseModel


class ReviewCycle(BaseModel):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        OPEN = "open", "Open"
        CLOSED = "closed", "Closed"

    name = models.CharField(max_length=150)
    period_start = models.DateField()
    period_end = models.DateField()
    self_due = models.DateField()
    manager_due = models.DateField()
    # Only used with ``skip_level``: the manager's manager signs off.
    signoff_due = models.DateField(null=True, blank=True)
    skip_level = models.BooleanField(default=False)
    # ``all``: every active employee with an account. ``selected``: the departments (with their
    # sub-departments) and offices below.
    scope = models.CharField(max_length=10, default="all")
    departments = models.ManyToManyField("organization.Department", blank=True, related_name="+")
    branches = models.ManyToManyField("organization.Branch", blank=True, related_name="+")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    opened_at = models.DateTimeField(null=True, blank=True)
    closed_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ("-period_start", "-created_at", "id")
        constraints = [
            models.CheckConstraint(
                condition=Q(status__in=["draft", "open", "closed"]), name="chk_reviewcycle_status"
            ),
            models.CheckConstraint(
                condition=Q(scope__in=["all", "selected"]), name="chk_reviewcycle_scope"
            ),
            models.CheckConstraint(
                condition=Q(period_end__gte=models.F("period_start")),
                name="chk_reviewcycle_period",
            ),
            models.CheckConstraint(
                condition=Q(manager_due__gte=models.F("self_due")), name="chk_reviewcycle_due"
            ),
        ]


class Competency(BaseModel):
    cycle = models.ForeignKey(ReviewCycle, on_delete=models.CASCADE, related_name="competencies")
    name = models.CharField(max_length=100)
    description = models.CharField(max_length=300, blank=True, default="")
    order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ("order", "created_at", "id")
        constraints = [
            models.UniqueConstraint(Lower("name"), "cycle", name="uniq_competency_cycle_name"),
        ]


class Review(BaseModel):
    class Status(models.TextChoices):
        SELF_REVIEW = "self_review", "Waiting for the self review"
        MANAGER_REVIEW = "manager_review", "Waiting for the manager"
        SIGNOFF = "signoff", "Waiting for the manager's manager"
        READY = "ready", "Complete, waiting for release"
        RELEASED = "released", "Released, waiting for acknowledgement"
        ACKNOWLEDGED = "acknowledged", "Acknowledged"

    cycle = models.ForeignKey(ReviewCycle, on_delete=models.PROTECT, related_name="reviews")
    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="performance_reviews"
    )
    # What the person was when the cycle opened (a later transfer must not rewrite it).
    employee_name = models.CharField(max_length=250)
    job_title = models.CharField(max_length=150, blank=True, default="")
    department_name = models.CharField(max_length=150, blank=True, default="")
    manager = models.ForeignKey(
        "people.Employee", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    signoff_by = models.ForeignKey(
        "people.Employee", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    status = models.CharField(max_length=14, choices=Status.choices, default=Status.SELF_REVIEW)
    released_at = models.DateTimeField(null=True, blank=True)
    acknowledged_at = models.DateTimeField(null=True, blank=True)
    # The step a due-date reminder was last sent for (one reminder per step).
    reminded_step = models.CharField(max_length=14, blank=True, default="")

    class Meta:
        ordering = ("employee_name", "id")
        constraints = [
            models.UniqueConstraint(
                fields=["cycle", "employee"], name="uniq_review_cycle_employee"
            ),
            models.CheckConstraint(
                condition=Q(
                    status__in=[
                        "self_review",
                        "manager_review",
                        "signoff",
                        "ready",
                        "released",
                        "acknowledged",
                    ]
                ),
                name="chk_review_status",
            ),
        ]
        indexes = [
            models.Index(fields=["manager", "status"], name="idx_review_manager"),
            models.Index(fields=["signoff_by", "status"], name="idx_review_signoff"),
            models.Index(fields=["employee"], name="idx_review_employee"),
        ]


class ReviewDraft(BaseModel):
    """What someone has typed but not submitted. Readable only by its author."""

    review = models.ForeignKey(Review, on_delete=models.CASCADE, related_name="drafts")
    step = models.CharField(max_length=12)
    author = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="+")
    data = models.JSONField(default=dict)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["review", "step"], name="uniq_reviewdraft_step"),
        ]


class ReviewSubmission(BaseModel):
    """One submitted step of a review. Never changed or removed (append-only for the runtime role
    since migration 0001; no code may ``select_for_update`` this table)."""

    review = models.ForeignKey(Review, on_delete=models.PROTECT, related_name="submissions")
    step = models.CharField(max_length=12)
    author = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    author_name = models.CharField(max_length=250)
    # [{"competency_id": "...", "name": "...", "rating": 1-5 or null, "comment": "..."}]
    ratings = models.JSONField(default=list)
    overall_rating = models.PositiveSmallIntegerField(null=True, blank=True)
    comments = models.TextField(blank=True, default="")
    goals = models.TextField(blank=True, default="")
    agree = models.BooleanField(null=True, blank=True)

    class Meta:
        ordering = ("created_at", "id")
        constraints = [
            models.UniqueConstraint(fields=["review", "step"], name="uniq_reviewsubmission_step"),
            models.CheckConstraint(
                condition=Q(step__in=["self", "manager", "signoff", "acknowledge"]),
                name="chk_reviewsubmission_step",
            ),
            models.CheckConstraint(
                condition=Q(overall_rating__isnull=True)
                | Q(overall_rating__gte=1, overall_rating__lte=5),
                name="chk_reviewsubmission_overall",
            ),
        ]


class IncrementProposal(BaseModel):
    """A proposal made from a finished review. The salary change itself (and its approval by a
    second person) lives in Payroll: ``salary_change_id`` is only the reference."""

    review = models.ForeignKey(Review, on_delete=models.PROTECT, related_name="increments")
    employee = models.ForeignKey("people.Employee", on_delete=models.PROTECT, related_name="+")
    proposed_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    percent = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    new_basic = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    effective_from = models.DateField()
    reason = models.CharField(max_length=300)
    salary_change_id = models.UUIDField()

    class Meta:
        ordering = ("-created_at", "id")
        constraints = [
            models.CheckConstraint(
                condition=(Q(percent__isnull=False) & Q(new_basic__isnull=True))
                | (Q(percent__isnull=True) & Q(new_basic__isnull=False)),
                name="chk_increment_one_amount",
            )
        ]
