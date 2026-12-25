"""Training. Private: other modules use ``orgflow.modules.training.interface``.

A course is a catalogue entry; a session is one run of it. An enrolment ties one employee to one
session (waitlisted, enrolled or cancelled) and carries attendance and outcome. Every change of an
enrolment is also written once to ``EnrolmentEvent``, which is append-only for the runtime role.
A completion issues one ``Certificate``; its expiry is computed from the course validity.
"""

from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower

from orgflow.common.models import BaseModel


class Course(BaseModel):
    class Mode(models.TextChoices):
        IN_PERSON = "in_person", "In person"
        ONLINE = "online", "Online"

    title = models.CharField(max_length=200)
    description = models.TextField(blank=True, default="")
    provider = models.CharField(max_length=150, blank=True, default="")
    delivery_mode = models.CharField(max_length=10, choices=Mode.choices, default=Mode.IN_PERSON)
    duration_hours = models.DecimalField(max_digits=6, decimal_places=2, default=1)
    cost = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    currency = models.CharField(max_length=3, blank=True, default="")
    prerequisites = models.CharField(max_length=1000, blank=True, default="")
    is_active = models.BooleanField(default=True)
    # How long a certificate of this course stays valid, in months. ``None``: it never expires.
    validity_months = models.PositiveSmallIntegerField(null=True, blank=True)
    created_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ("title", "id")
        constraints = [
            models.UniqueConstraint(Lower("title"), name="uniq_course_title"),
            models.CheckConstraint(
                condition=Q(delivery_mode__in=["in_person", "online"]), name="chk_course_mode"
            ),
            models.CheckConstraint(
                condition=Q(duration_hours__gt=0) & Q(duration_hours__lte=1000),
                name="chk_course_duration",
            ),
            models.CheckConstraint(
                condition=Q(validity_months__isnull=True)
                | (Q(validity_months__gte=1) & Q(validity_months__lte=240)),
                name="chk_course_validity",
            ),
        ]


class Session(BaseModel):
    class Status(models.TextChoices):
        SCHEDULED = "scheduled", "Scheduled"
        COMPLETED = "completed", "Completed"
        CANCELLED = "cancelled", "Cancelled"

    course = models.ForeignKey(Course, on_delete=models.PROTECT, related_name="sessions")
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    venue = models.CharField(max_length=200, blank=True, default="")
    link = models.CharField(max_length=500, blank=True, default="")
    trainer_name = models.CharField(max_length=150, blank=True, default="")
    # A trainer who is an employee may record attendance and completion of this session.
    trainer = models.ForeignKey(
        "people.Employee", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    capacity = models.PositiveIntegerField(null=True, blank=True)
    enrol_deadline = models.DateTimeField(null=True, blank=True)
    # The hours a person is credited with for a completed session (the course's by default).
    hours = models.DecimalField(max_digits=6, decimal_places=2)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.SCHEDULED)
    status_note = models.CharField(max_length=300, blank=True, default="")
    completed_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ("starts_at", "id")
        indexes = [models.Index(fields=["status", "starts_at"], name="idx_session_status_start")]
        constraints = [
            models.CheckConstraint(
                condition=Q(status__in=["scheduled", "completed", "cancelled"]),
                name="chk_session_status",
            ),
            models.CheckConstraint(
                condition=Q(ends_at__gte=models.F("starts_at")), name="chk_session_times"
            ),
            models.CheckConstraint(
                condition=Q(capacity__isnull=True) | Q(capacity__gte=1), name="chk_session_capacity"
            ),
            models.CheckConstraint(
                condition=Q(hours__gt=0) & Q(hours__lte=1000), name="chk_session_hours"
            ),
        ]


class TrainingRequest(BaseModel):
    class Status(models.TextChoices):
        SUBMITTED = "submitted", "Waiting for approval"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"
        CANCELLED = "cancelled", "Withdrawn"

    employee = models.ForeignKey("people.Employee", on_delete=models.PROTECT, related_name="+")
    course = models.ForeignKey(Course, on_delete=models.PROTECT, related_name="requests")
    session = models.ForeignKey(
        Session, null=True, blank=True, on_delete=models.SET_NULL, related_name="requests"
    )
    reason = models.CharField(max_length=1000)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.SUBMITTED)
    approval_request_id = models.UUIDField(null=True, blank=True)
    # The enrolment an approval made (when a session was named and still open).
    enrolment = models.ForeignKey(
        "training.Enrolment", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    decided_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at", "id")
        constraints = [
            models.CheckConstraint(
                condition=Q(status__in=["submitted", "approved", "rejected", "cancelled"]),
                name="chk_trainingrequest_status",
            ),
            models.UniqueConstraint(
                fields=["employee", "course"],
                condition=Q(status="submitted"),
                name="uniq_open_trainingrequest",
            ),
        ]


class Enrolment(BaseModel):
    class Status(models.TextChoices):
        WAITLISTED = "waitlisted", "On the waiting list"
        ENROLLED = "enrolled", "Enrolled"
        CANCELLED = "cancelled", "Cancelled"

    class Attendance(models.TextChoices):
        NONE = "", "Not recorded"
        PRESENT = "present", "Present"
        ABSENT = "absent", "Absent"
        EXCUSED = "excused", "Excused"

    class Outcome(models.TextChoices):
        NONE = "", "Not decided"
        COMPLETED = "completed", "Completed"
        NOT_COMPLETED = "not_completed", "Not completed"

    session = models.ForeignKey(Session, on_delete=models.CASCADE, related_name="enrolments")
    employee = models.ForeignKey("people.Employee", on_delete=models.PROTECT, related_name="+")
    status = models.CharField(max_length=12, choices=Status.choices)
    # When the person took the seat or joined the waiting list: the waiting list runs in this order.
    queued_at = models.DateTimeField()
    attendance = models.CharField(
        max_length=8, choices=Attendance.choices, blank=True, default="", db_default=""
    )
    outcome = models.CharField(
        max_length=14, choices=Outcome.choices, blank=True, default="", db_default=""
    )
    score = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    feedback = models.CharField(max_length=1000, blank=True, default="")
    enrolled_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    cancel_reason = models.CharField(max_length=20, blank=True, default="")
    cancelled_at = models.DateTimeField(null=True, blank=True)
    outcome_at = models.DateTimeField(null=True, blank=True)
    reminded_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("queued_at", "id")
        indexes = [
            models.Index(fields=["employee", "status"], name="idx_enrolment_employee"),
            models.Index(fields=["session", "status", "queued_at"], name="idx_enrolment_session"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(status__in=["waitlisted", "enrolled", "cancelled"]),
                name="chk_enrolment_status",
            ),
            models.CheckConstraint(
                condition=Q(attendance__in=["", "present", "absent", "excused"]),
                name="chk_enrolment_attendance",
            ),
            models.CheckConstraint(
                condition=Q(outcome__in=["", "completed", "not_completed"]),
                name="chk_enrolment_outcome",
            ),
            models.CheckConstraint(
                condition=Q(score__isnull=True) | (Q(score__gte=0) & Q(score__lte=100)),
                name="chk_enrolment_score",
            ),
            models.UniqueConstraint(
                fields=["session", "employee"],
                condition=~Q(status="cancelled"),
                name="uniq_active_enrolment",
            ),
        ]


class EnrolmentEvent(BaseModel):
    """One line of an enrolment's history. Insert-only for the runtime role (deploy/db-grants.sql):
    never ``select_for_update`` or update a row."""

    enrolment = models.ForeignKey(Enrolment, on_delete=models.CASCADE, related_name="events")
    kind = models.CharField(max_length=30)
    actor = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    actor_name = models.CharField(max_length=150, blank=True, default="")
    detail = models.CharField(max_length=300, blank=True, default="")

    class Meta:
        ordering = ("created_at", "id")


class Certificate(BaseModel):
    class Status(models.TextChoices):
        VALID = "valid", "Valid"
        EXPIRED = "expired", "Expired"
        VOID = "void", "Withdrawn"

    enrolment = models.OneToOneField(Enrolment, on_delete=models.PROTECT, related_name="+")
    employee = models.ForeignKey("people.Employee", on_delete=models.PROTECT, related_name="+")
    course = models.ForeignKey(Course, on_delete=models.PROTECT, related_name="certificates")
    issued_on = models.DateField()
    expires_on = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.VALID)
    expiry_reminded_on = models.DateField(null=True, blank=True)

    class Meta:
        ordering = ("-issued_on", "id")
        indexes = [models.Index(fields=["status", "expires_on"], name="idx_certificate_expiry")]
        constraints = [
            models.CheckConstraint(
                condition=Q(status__in=["valid", "expired", "void"]), name="chk_certificate_status"
            ),
            models.CheckConstraint(
                condition=Q(expires_on__isnull=True) | Q(expires_on__gte=models.F("issued_on")),
                name="chk_certificate_dates",
            ),
        ]
