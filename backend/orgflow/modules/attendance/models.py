"""Attendance records, corrections, shifts and settings. Private: other modules use
``orgflow.modules.attendance.interface``.

An attendance record is a fact and is never edited or deleted (BR-41). The only change a record
ever gets is its closing: the check-out time is set once, or the record is closed automatically
(``auto_closed_at``). A correction is a request through the approval engine; when it is approved a
new record with source ``correction`` is added. For reports, such a record supersedes the records
it corrects (same employee and work date) while the originals stay visible.
"""

from django.db import models
from django.db.models.functions import Lower

from orgflow.common.models import BaseModel


class AttendanceSettings(BaseModel):
    """The one settings row of this installation (``singleton`` is always true and unique)."""

    singleton = models.BooleanField(default=True, editable=False)
    web_checkin_enabled = models.BooleanField(default=False)
    # Minutes after the shift start before a check-in counts as late.
    late_after_minutes = models.PositiveSmallIntegerField(default=15)
    # Minutes before the shift end before a check-out counts as leaving early.
    early_leave_minutes = models.PositiveSmallIntegerField(default=15)
    # An open check-in older than this is closed automatically and flagged incomplete.
    auto_close_after_hours = models.PositiveSmallIntegerField(default=16)
    default_shift = models.ForeignKey(
        "attendance.Shift", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["singleton"], name="uniq_attendancesettings_single"),
            models.CheckConstraint(
                condition=models.Q(singleton=True), name="chk_attendancesettings_single"
            ),
            models.CheckConstraint(
                condition=models.Q(late_after_minutes__lte=240, early_leave_minutes__lte=240)
                & models.Q(auto_close_after_hours__gte=1, auto_close_after_hours__lte=48),
                name="chk_attendancesettings_ranges",
            ),
        ]


class Shift(BaseModel):
    name = models.CharField(max_length=100)
    start_time = models.TimeField()
    end_time = models.TimeField()
    crosses_midnight = models.BooleanField(default=False)
    break_minutes = models.PositiveSmallIntegerField(default=0)
    # Working days of this shift (weekday names); null means the organization's weekly days.
    weekdays = models.JSONField(null=True, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("name", "id")
        constraints = [
            models.UniqueConstraint(Lower("name"), name="uniq_shift_name"),
            models.CheckConstraint(
                condition=models.Q(break_minutes__lte=480), name="chk_shift_break"
            ),
        ]

    def __str__(self) -> str:
        return self.name


class ShiftAssignment(BaseModel):
    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="shift_assignments"
    )
    shift = models.ForeignKey(Shift, on_delete=models.PROTECT, related_name="assignments")
    valid_from = models.DateField()
    valid_to = models.DateField(null=True, blank=True)

    class Meta:
        ordering = ("-valid_from", "id")
        indexes = [models.Index(fields=["employee", "valid_from"], name="idx_shiftassign_employee")]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(valid_to__isnull=True)
                | models.Q(valid_to__gte=models.F("valid_from")),
                name="chk_shiftassign_dates",
            )
        ]


class BranchGeofence(BaseModel):
    """The place where people of a branch are expected to check in. It only flags records."""

    branch = models.OneToOneField(
        "organization.Branch", on_delete=models.PROTECT, related_name="geofence"
    )
    latitude = models.DecimalField(max_digits=9, decimal_places=6)
    longitude = models.DecimalField(max_digits=9, decimal_places=6)
    radius_m = models.PositiveIntegerField()

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(latitude__range=(-90, 90), longitude__range=(-180, 180)),
                name="chk_geofence_position",
            ),
            models.CheckConstraint(
                condition=models.Q(radius_m__gte=10, radius_m__lte=50000),
                name="chk_geofence_radius",
            ),
        ]


class AttendanceRecord(BaseModel):
    class Source(models.TextChoices):
        MOBILE = "mobile", "Mobile app"
        WEB = "web", "Web"
        MANUAL = "manual", "Recorded on behalf"
        CORRECTION = "correction", "Approved correction"

    class CheckOutSource(models.TextChoices):
        MOBILE = "mobile", "Mobile app"
        WEB = "web", "Web"
        MANUAL = "manual", "Recorded on behalf"
        CORRECTION = "correction", "Approved correction"

    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="attendance_records"
    )
    # The day the record belongs to, in the organization time zone when it was made. A night shift
    # that starts on Monday evening belongs to Monday even after midnight.
    work_date = models.DateField()
    check_in_at = models.DateTimeField()
    check_out_at = models.DateTimeField(null=True, blank=True)
    source = models.CharField(max_length=12, choices=Source.choices)
    check_out_source = models.CharField(
        max_length=12, choices=CheckOutSource.choices, blank=True, default=""
    )
    # Set when the record was closed automatically without a check-out (it is incomplete).
    auto_closed_at = models.DateTimeField(null=True, blank=True)
    # Offline queue: ``client_id`` is the idempotency key of the check-in, ``out_client_id`` of
    # the check-out. ``received_at`` is when the server got the check-in.
    client_id = models.CharField(max_length=64, blank=True, default="")
    out_client_id = models.CharField(max_length=64, blank=True, default="")
    received_at = models.DateTimeField()
    out_received_at = models.DateTimeField(null=True, blank=True)
    check_in_latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    check_in_longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    check_in_accuracy_m = models.PositiveIntegerField(null=True, blank=True)
    check_out_latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    check_out_longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    check_out_accuracy_m = models.PositiveIntegerField(null=True, blank=True)
    outside_geofence_in = models.BooleanField(default=False)
    outside_geofence_out = models.BooleanField(default=False)
    late = models.BooleanField(default=False)
    early_leave = models.BooleanField(default=False)
    # Sent from the offline queue (more than a few minutes after it happened) / more than 48 h.
    offline = models.BooleanField(default=False)
    stale = models.BooleanField(default=False)
    note = models.CharField(max_length=300, blank=True, default="")
    created_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    # A correction record points at the correction it came from.
    correction = models.ForeignKey(
        "attendance.AttendanceCorrection",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="records",
    )

    class Meta:
        ordering = ("-check_in_at", "id")
        indexes = [
            models.Index(fields=["employee", "-check_in_at"], name="idx_attrecord_employee"),
            models.Index(fields=["work_date", "employee"], name="idx_attrecord_day"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(source__in=["mobile", "web", "manual", "correction"]),
                name="chk_attrecord_source",
            ),
            models.CheckConstraint(
                condition=models.Q(check_out_at__isnull=True)
                | models.Q(check_out_at__gt=models.F("check_in_at")),
                name="chk_attrecord_order",
            ),
            # One open check-in per employee at a time.
            models.UniqueConstraint(
                fields=["employee"],
                condition=models.Q(check_out_at__isnull=True, auto_closed_at__isnull=True),
                name="uniq_attrecord_open",
            ),
            # The same queued check-in sent twice is one record.
            models.UniqueConstraint(
                fields=["employee", "client_id"],
                condition=~models.Q(client_id=""),
                name="uniq_attrecord_client",
            ),
            models.UniqueConstraint(
                fields=["employee", "out_client_id"],
                condition=~models.Q(out_client_id=""),
                name="uniq_attrecord_out_client",
            ),
        ]


class AttendanceCorrection(BaseModel):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"
        CANCELLED = "cancelled", "Cancelled"

    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="attendance_corrections"
    )
    work_date = models.DateField()
    requested_check_in_at = models.DateTimeField()
    requested_check_out_at = models.DateTimeField(null=True, blank=True)
    reason = models.CharField(max_length=500)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    approval_request_id = models.UUIDField(null=True, blank=True)
    created_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    cancelled_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ("-work_date", "-created_at", "-id")
        indexes = [
            models.Index(fields=["employee", "work_date"], name="idx_attcorr_employee"),
            models.Index(fields=["status", "work_date"], name="idx_attcorr_status"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(status__in=["pending", "approved", "rejected", "cancelled"]),
                name="chk_attcorr_status",
            ),
            models.CheckConstraint(
                condition=models.Q(requested_check_out_at__isnull=True)
                | models.Q(requested_check_out_at__gt=models.F("requested_check_in_at")),
                name="chk_attcorr_order",
            ),
            # One open correction per employee and day.
            models.UniqueConstraint(
                fields=["employee", "work_date"],
                condition=models.Q(status="pending"),
                name="uniq_attcorr_pending",
            ),
        ]


class CheckoutReminder(BaseModel):
    """The reminder to check out that was sent for an open record (at most one per record). A
    record is a fact and is never edited, so the reminder is kept apart from it."""

    record = models.OneToOneField(
        AttendanceRecord, on_delete=models.PROTECT, related_name="checkout_reminder"
    )
    sent_at = models.DateTimeField()
