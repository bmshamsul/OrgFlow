"""Approval workflows, requests, steps and comments. Private: other modules use
``orgflow.modules.approvals.interface``.

History is kept permanently (BR-62, BR-05): requests are never deleted, a decided step never
changes, and comments are append-only.
"""

from typing import Any, ClassVar

from django.db import models

from orgflow.common.models import BaseModel, current_time
from orgflow.common.uuid7 import uuid7


class HistoryError(RuntimeError):
    """Approval history cannot be edited or deleted."""


class ApprovalWorkflow(BaseModel):
    key = models.CharField(max_length=100, unique=True)
    subject_type = models.CharField(max_length=100, unique=True)
    name = models.CharField(max_length=150)
    is_active = models.BooleanField(default=True)
    # Holders of these access levels do not ask: their request is recorded as a notice and approved
    # at once (PO decision 2026-12-14). Requesters with no line manager never ask either.
    notice_only_role_ids = models.JSONField(default=list, db_default=[], blank=True)

    def __str__(self) -> str:
        return self.name


class WhenUnavailable(models.TextChoices):
    PASS_UP = "pass_up", "Pass to their manager (chain of command)"
    WAIT = "wait", "Wait for them"


class ApprovalLevel(BaseModel):
    class Rule(models.TextChoices):
        USER = "user", "A specific user"
        ROLE = "role", "Anyone with an access level"
        LINE_MANAGER = "line_manager", "The requester's line manager"
        DEPARTMENT_HEAD = "department_head", "The head of the requester's department"
        BRANCH_HEAD = "branch_head", "The head of the requester's branch"

    workflow = models.ForeignKey(ApprovalWorkflow, on_delete=models.CASCADE, related_name="levels")
    order = models.PositiveSmallIntegerField()
    approver_rule = models.CharField(max_length=20, choices=Rule.choices)
    rule_param = models.CharField(max_length=100, blank=True, default="")
    name = models.CharField(max_length=100, blank=True, default="")
    # What happens when the approver is away (on approved leave): the level goes to the next
    # available person up their reporting line, or keeps waiting for them (PO decision
    # 2026-12-14 17:42). A missing account always passes up (BR-61).
    when_unavailable = models.CharField(
        max_length=10,
        choices=WhenUnavailable.choices,
        default=WhenUnavailable.PASS_UP,
        db_default=WhenUnavailable.PASS_UP,
    )

    class Meta:
        ordering = ("order",)
        constraints = [
            models.UniqueConstraint(fields=["workflow", "order"], name="uniq_approvallevel_order"),
            models.CheckConstraint(
                condition=models.Q(order__gte=1), name="chk_approvallevel_order"
            ),
            models.CheckConstraint(
                condition=models.Q(when_unavailable__in=["pass_up", "wait"]),
                name="chk_approvallevel_when_unavailable",
            ),
        ]


class ApprovalRequest(BaseModel):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"
        CANCELLED = "cancelled", "Cancelled"
        BLOCKED = "blocked", "Blocked"

    OPEN: ClassVar[tuple[str, ...]] = ("pending", "blocked")

    subject_module = models.CharField(max_length=50)
    subject_type = models.CharField(max_length=100)
    subject_id = models.CharField(max_length=100)
    title = models.CharField(max_length=200)
    summary = models.CharField(max_length=300, blank=True, default="")
    requested_by = models.ForeignKey(
        "accounts.User", on_delete=models.PROTECT, related_name="approval_requests"
    )
    requester = models.ForeignKey(
        "people.Employee",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="approval_requests",
    )
    # The workflow as it was when the request was submitted: later edits never change it (BR-60).
    workflow = models.JSONField(default=dict)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    current_level = models.PositiveSmallIntegerField(default=1)
    decided_at = models.DateTimeField(null=True, blank=True)
    # Recorded as a notice and approved at once; nobody was asked.
    is_notice = models.BooleanField(default=False, db_default=False)
    resubmission_of = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.PROTECT, related_name="resubmissions"
    )

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [
            models.Index(fields=["subject_type", "subject_id"], name="idx_approvalreq_subject"),
            models.Index(fields=["requested_by", "-created_at"], name="idx_approvalreq_requester"),
            models.Index(fields=["status"], name="idx_approvalreq_status"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(
                    status__in=["pending", "approved", "rejected", "cancelled", "blocked"]
                ),
                name="chk_approvalreq_status",
            ),
            # One open request per subject: a record is never in two approval flows at once.
            models.UniqueConstraint(
                fields=["subject_type", "subject_id"],
                condition=models.Q(status__in=["pending", "blocked"]),
                name="uniq_approvalreq_open_subject",
            ),
        ]


class ApprovalStep(BaseModel):
    class Decision(models.TextChoices):
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"
        # The approver was deactivated; the level was re-resolved (BR-66).
        SKIPPED = "skipped", "Skipped"

    class DecidedAs(models.TextChoices):
        APPROVER = "approver", "Assigned approver"
        SUPERIOR = "superior", "Superior of the requester"
        NOTICE = "notice", "Notice, nobody asked"

    request = models.ForeignKey(ApprovalRequest, on_delete=models.PROTECT, related_name="steps")
    level_order = models.PositiveSmallIntegerField()
    # Empty only for a notice (nobody was asked).
    approver = models.ForeignKey(
        "accounts.User",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="approval_steps",
    )
    decided_as = models.CharField(
        max_length=10, choices=DecidedAs.choices, default=DecidedAs.APPROVER, db_default="approver"
    )
    # The employee the level first resolved to, when that person had no active account and the
    # request went up the reporting line instead (BR-61).
    escalated_from = models.ForeignKey(
        "people.Employee",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
    )
    escalation_reason = models.CharField(max_length=30, blank=True, default="", db_default="")
    decision = models.CharField(max_length=10, choices=Decision.choices, null=True, blank=True)  # noqa: DJ001
    comment = models.TextField(max_length=2000, blank=True, default="")
    decided_at = models.DateTimeField(null=True, blank=True)
    # Reminders to the approver while the step waits (at most three, one per day).
    reminders_sent = models.PositiveSmallIntegerField(default=0, db_default=0)
    last_reminded_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("level_order", "created_at", "id")
        indexes = [
            models.Index(
                fields=["approver"],
                name="idx_approvalstep_open",
                condition=models.Q(decision__isnull=True),
            ),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["request", "level_order", "approver", "decided_as"],
                name="uniq_approvalstep_approver",
            ),
            models.CheckConstraint(
                condition=models.Q(decision__isnull=True)
                | models.Q(decision__in=["approved", "rejected", "skipped"]),
                name="chk_approvalstep_decision",
            ),
        ]

    def save(self, *args: Any, **kwargs: Any) -> None:
        # A decided step is history: only the first decision may be written.
        if not self._state.adding:
            stored = ApprovalStep.objects.filter(pk=self.pk).values_list("decision", flat=True)
            if stored.first() is not None:
                raise HistoryError("a decided approval step cannot change")
        super().save(*args, **kwargs)

    def delete(self, *args: Any, **kwargs: Any) -> tuple[int, dict[str, int]]:
        raise HistoryError("approval steps cannot be deleted")


class _CommentQuerySet(models.QuerySet["ApprovalComment"]):
    def update(self, **kwargs: Any) -> int:
        raise HistoryError("approval comments are append-only")

    def delete(self) -> tuple[int, dict[str, int]]:
        raise HistoryError("approval comments are append-only")


class ApprovalComment(models.Model):
    """A comment on a request (BR-62). Append-only; never edited or deleted."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    request = models.ForeignKey(ApprovalRequest, on_delete=models.PROTECT, related_name="comments")
    author = models.ForeignKey(
        "accounts.User", on_delete=models.PROTECT, related_name="approval_comments"
    )
    body = models.TextField(max_length=2000)
    created_at = models.DateTimeField(default=current_time, editable=False)

    objects: ClassVar[models.Manager["ApprovalComment"]] = _CommentQuerySet.as_manager()

    class Meta:
        ordering = ("created_at", "id")

    def __str__(self) -> str:
        return f"comment {self.pk} on {self.request_id}"

    def save(self, *args: Any, **kwargs: Any) -> None:
        if not self._state.adding:
            raise HistoryError("approval comments are append-only")
        super().save(*args, **kwargs)

    def delete(self, *args: Any, **kwargs: Any) -> tuple[int, dict[str, int]]:
        raise HistoryError("approval comments are append-only")
