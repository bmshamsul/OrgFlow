"""Leave types, holidays, the balance ledger and applications (BR-42, BR-43). Private: other
modules use ``orgflow.modules.leave.interface``.

A balance is never stored: it is the sum of ledger entries (entitlement, carry forward, days taken
or returned, adjustments), so it can always be explained entry by entry.
"""

from django.db import models
from django.db.models.functions import Lower

from orgflow.common.models import BaseModel


class LeaveType(BaseModel):
    name = models.CharField(max_length=100)
    code = models.CharField(max_length=20)
    paid = models.BooleanField(default=True)
    annual_days = models.DecimalField(max_digits=6, decimal_places=2, default=0)
    carry_forward_max = models.DecimalField(max_digits=6, decimal_places=2, default=0)
    allows_half_day = models.BooleanField(default=False)
    allow_negative = models.BooleanField(default=False)
    requires_attachment = models.BooleanField(default=False)
    color = models.PositiveSmallIntegerField(default=0)  # index into the 8 palette colours
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("name", "id")
        constraints = [
            models.UniqueConstraint(Lower("name"), name="uniq_leavetype_name"),
            models.UniqueConstraint(Lower("code"), name="uniq_leavetype_code"),
            models.CheckConstraint(
                condition=models.Q(color__range=(0, 7)), name="chk_leavetype_color"
            ),
            models.CheckConstraint(
                condition=models.Q(annual_days__gte=0, carry_forward_max__gte=0),
                name="chk_leavetype_days",
            ),
        ]

    def __str__(self) -> str:
        return self.name


class Holiday(BaseModel):
    date = models.DateField()
    name = models.CharField(max_length=150)

    class Meta:
        ordering = ("date", "id")
        constraints = [models.UniqueConstraint(fields=["date"], name="uniq_holiday_date")]


class LeaveLedgerEntry(BaseModel):
    class Reason(models.TextChoices):
        ENTITLEMENT = "entitlement", "Yearly entitlement"
        CARRY_FORWARD = "carry_forward", "Carried forward"
        TAKEN = "taken", "Leave taken or requested"
        CANCELLED = "cancelled", "Leave cancelled or rejected"
        ADJUSTMENT = "adjustment", "Adjustment"
        PAYROLL_LATES = "payroll_lates", "Taken for lates in payroll"

    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="leave_ledger"
    )
    leave_type = models.ForeignKey(LeaveType, on_delete=models.PROTECT, related_name="ledger")
    year = models.PositiveSmallIntegerField()
    delta = models.DecimalField(max_digits=7, decimal_places=2)
    reason = models.CharField(max_length=15, choices=Reason.choices)
    ref = models.CharField(max_length=100, blank=True, default="")  # application id
    note = models.CharField(max_length=300, blank=True, default="")
    created_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ("created_at", "id")
        indexes = [
            models.Index(fields=["employee", "leave_type", "year"], name="idx_leaveledger_balance"),
            models.Index(fields=["ref"], name="idx_leaveledger_ref"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(
                    reason__in=[
                        "entitlement",
                        "carry_forward",
                        "taken",
                        "cancelled",
                        "adjustment",
                        "payroll_lates",
                    ]
                ),
                name="chk_leaveledger_reason",
            ),
            # One entitlement per employee, type and year: a concurrent first use cannot grant it
            # twice. Carry-forward entries are not unique: a later correction is a further entry.
            models.UniqueConstraint(
                fields=["employee", "leave_type", "year", "reason"],
                condition=models.Q(reason="entitlement"),
                name="uniq_leaveledger_grant",
            ),
            # One deduction per payroll run line: a repeated finalize step cannot take days twice.
            models.UniqueConstraint(
                fields=["ref"],
                condition=models.Q(reason="payroll_lates"),
                name="uniq_leaveledger_payroll_lates",
            ),
        ]


class LeaveApplication(BaseModel):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"
        CANCELLED = "cancelled", "Cancelled"

    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="leave_applications"
    )
    leave_type = models.ForeignKey(LeaveType, on_delete=models.PROTECT, related_name="applications")
    start_date = models.DateField()
    end_date = models.DateField()
    half_day = models.BooleanField(default=False)
    days = models.DecimalField(max_digits=6, decimal_places=2)
    reason = models.TextField(max_length=1000, blank=True, default="")
    attachment_file_id = models.UUIDField(null=True, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    approval_request_id = models.UUIDField(null=True, blank=True)
    # The rejected application this one replaces (BR-65).
    resubmission_of = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.PROTECT, related_name="resubmissions"
    )
    created_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    cancelled_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ("-start_date", "-created_at", "-id")
        indexes = [
            models.Index(
                fields=["employee", "start_date", "end_date"], name="idx_leaveapp_employee"
            ),
            models.Index(fields=["status", "start_date"], name="idx_leaveapp_status"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(status__in=["pending", "approved", "rejected", "cancelled"]),
                name="chk_leaveapp_status",
            ),
            models.CheckConstraint(
                condition=models.Q(end_date__gte=models.F("start_date")), name="chk_leaveapp_dates"
            ),
            models.CheckConstraint(condition=models.Q(days__gt=0), name="chk_leaveapp_days"),
        ]
