"""Recruitment: position requests, job openings, candidates, interviews, scorecards and offers.
Private: other modules use ``orgflow.modules.recruitment.interface``.

Salary figures (the range of a request or opening, the amount of an offer) are sensitive: only a
holder of ``recruitment.manage`` ever sees them (the range of an opening is public only when HR
ticks "show salary range"). A candidate's personal data is removed by the retention job; the row
stays, anonymised, so reports keep their counts.
"""

from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower

from orgflow.common.models import BaseModel

EMPLOYMENT_TYPES = ("full_time", "part_time", "contract", "intern", "temporary")
SOURCES = ("careers_page", "referral", "other")
RECOMMENDATIONS = ("hire", "maybe", "no")


class RecruitmentSettings(BaseModel):
    """One row (key ``main``): the stage template, the scorecard criteria and the retention."""

    key = models.CharField(max_length=10, unique=True, default="main")
    retention_months = models.PositiveSmallIntegerField(default=12)
    # [{"name": "Applied", "kind": "applied"}, ...] copied to every new opening.
    stages = models.JSONField(default=list, blank=True)
    criteria = models.JSONField(default=list, blank=True)
    # Anonymous count of the candidates whose data the retention job removed.
    removed_total = models.PositiveIntegerField(default=0)
    # The careers add-on (PO decision 2026-12-25 10:44): off until switched on, answers only to the
    # websites listed here (scheme + host [+ port], nothing else) and only with the public key.
    addon_enabled = models.BooleanField(default=False)
    addon_origins = models.JSONField(default=list, blank=True)
    # Not a secret (it sits in the web page's HTML): it ties a site's snippet to this installation
    # and is rotated to cut off a copied snippet.
    addon_key = models.CharField(max_length=64, blank=True, default="")

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(retention_months__gte=1, retention_months__lte=120),
                name="chk_recruitsettings_retention",
            )
        ]


class PositionRequest(BaseModel):
    class Status(models.TextChoices):
        SUBMITTED = "submitted", "Waiting for approval"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"
        CANCELLED = "cancelled", "Cancelled"

    title = models.CharField(max_length=150)
    department = models.ForeignKey(
        "organization.Department", on_delete=models.PROTECT, related_name="+"
    )
    branch = models.ForeignKey(
        "organization.Branch", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    headcount = models.PositiveSmallIntegerField(default=1)
    employment_type = models.CharField(max_length=12, default="full_time")
    salary_min = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    salary_max = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    currency = models.CharField(max_length=3, blank=True, default="")
    reason = models.TextField(max_length=2000, blank=True, default="")
    wanted_start = models.DateField(null=True, blank=True)
    requester = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="position_requests"
    )
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.SUBMITTED)
    approval_request_id = models.UUIDField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at", "id")
        constraints = [
            models.CheckConstraint(
                condition=Q(status__in=["submitted", "approved", "rejected", "cancelled"]),
                name="chk_positionrequest_status",
            ),
            models.CheckConstraint(
                condition=Q(headcount__gte=1, headcount__lte=500), name="chk_positionrequest_count"
            ),
        ]


class JobOpening(BaseModel):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        PUBLISHED = "published", "Published"
        CLOSED = "closed", "Closed"

    position_request = models.OneToOneField(
        PositionRequest, null=True, blank=True, on_delete=models.PROTECT, related_name="opening"
    )
    title = models.CharField(max_length=150)
    slug = models.SlugField(max_length=80, unique=True)
    department = models.ForeignKey(
        "organization.Department", on_delete=models.PROTECT, related_name="+"
    )
    branch = models.ForeignKey(
        "organization.Branch", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    headcount = models.PositiveSmallIntegerField(default=1)
    employment_type = models.CharField(max_length=12, default="full_time")
    description = models.TextField(max_length=8000, blank=True, default="")
    requirements = models.TextField(max_length=8000, blank=True, default="")
    location_text = models.CharField(max_length=150, blank=True, default="")
    closing_date = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    published_at = models.DateTimeField(null=True, blank=True)
    show_salary = models.BooleanField(default=False)
    salary_min = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    salary_max = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    currency = models.CharField(max_length=3, blank=True, default="")
    owner = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    hiring_manager = models.ForeignKey(
        "people.Employee", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    criteria = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ("-created_at", "id")
        constraints = [
            models.CheckConstraint(
                condition=Q(status__in=["draft", "published", "closed"]),
                name="chk_jobopening_status",
            ),
        ]


class OpeningStage(BaseModel):
    """A column of the pipeline of one opening. ``kind`` is fixed (applied, hired and rejected are
    required and cannot be removed); the name can be changed."""

    opening = models.ForeignKey(JobOpening, on_delete=models.CASCADE, related_name="stages")
    name = models.CharField(max_length=60)
    kind = models.CharField(max_length=10, default="other")
    order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ("order", "id")
        constraints = [
            models.UniqueConstraint(Lower("name"), "opening", name="uniq_openingstage_name"),
            models.CheckConstraint(
                condition=Q(
                    kind__in=["applied", "screening", "interview", "offer", "hired", "rejected"]
                )
                | Q(kind="other"),
                name="chk_openingstage_kind",
            ),
        ]


class Candidate(BaseModel):
    opening = models.ForeignKey(JobOpening, on_delete=models.PROTECT, related_name="candidates")
    name = models.CharField(max_length=150, blank=True, default="")
    # Lower case. Blank once the personal data was removed.
    email = models.CharField(max_length=254, blank=True, default="")
    phone = models.CharField(max_length=40, blank=True, default="")
    cover_note = models.TextField(max_length=2000, blank=True, default="")
    source = models.CharField(max_length=12, default="careers_page")
    consent_at = models.DateTimeField(null=True, blank=True)
    stage = models.ForeignKey(OpeningStage, on_delete=models.PROTECT, related_name="candidates")
    rejection_reason = models.CharField(max_length=500, blank=True, default="")
    # When the candidate left the process (rejected or withdrew): drives the retention.
    closed_at = models.DateTimeField(null=True, blank=True)
    withdrawn = models.BooleanField(default=False)
    employee_id = models.UUIDField(null=True, blank=True)
    anonymized_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at", "id")
        constraints = [
            # One application per address and opening (a repeat changes nothing).
            models.UniqueConstraint(
                "opening",
                "email",
                condition=Q(anonymized_at__isnull=True),
                name="uniq_candidate_opening_email",
            ),
        ]
        indexes = [models.Index(fields=["closed_at"], name="idx_candidate_closed")]


class CandidateHistory(BaseModel):
    candidate = models.ForeignKey(Candidate, on_delete=models.CASCADE, related_name="history")
    from_stage = models.CharField(max_length=60, blank=True, default="")
    to_stage = models.CharField(max_length=60)
    by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    note = models.CharField(max_length=500, blank=True, default="")

    class Meta:
        ordering = ("created_at", "id")


class Interview(BaseModel):
    class Status(models.TextChoices):
        SCHEDULED = "scheduled", "Scheduled"
        CANCELLED = "cancelled", "Cancelled"

    candidate = models.ForeignKey(Candidate, on_delete=models.CASCADE, related_name="interviews")
    scheduled_at = models.DateTimeField()
    duration_minutes = models.PositiveSmallIntegerField(default=45)
    place = models.CharField(max_length=300, blank=True, default="")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.SCHEDULED)
    created_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ("scheduled_at", "id")


class Scorecard(BaseModel):
    """One interviewer's scorecard for one interview. Created empty with the interview; once
    ``submitted_at`` is set it cannot change."""

    interview = models.ForeignKey(Interview, on_delete=models.CASCADE, related_name="scorecards")
    interviewer = models.ForeignKey(
        "accounts.User", on_delete=models.PROTECT, related_name="recruitment_scorecards"
    )
    ratings = models.JSONField(default=dict, blank=True)
    recommendation = models.CharField(max_length=5, blank=True, default="")
    note = models.TextField(max_length=2000, blank=True, default="")
    submitted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("created_at", "id")
        constraints = [
            models.UniqueConstraint(
                fields=["interview", "interviewer"], name="uniq_scorecard_interview_interviewer"
            ),
        ]


class Offer(BaseModel):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        EXTENDED = "extended", "Extended"
        ACCEPTED = "accepted", "Accepted"
        DECLINED = "declined", "Declined"

    candidate = models.OneToOneField(Candidate, on_delete=models.CASCADE, related_name="offer")
    salary = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    currency = models.CharField(max_length=3, blank=True, default="")
    start_date = models.DateField(null=True, blank=True)
    notes = models.TextField(max_length=2000, blank=True, default="")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
