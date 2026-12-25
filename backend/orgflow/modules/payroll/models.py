"""Payroll data: components, structures, salary history, periods, runs and their lines, payroll
inputs, imports and payslips. Private: other modules use ``orgflow.modules.payroll.interface``.

Money is ``Decimal(12, 2)``. A finalized run is immutable (BR-55): the services refuse changes and
a database trigger (migration 0002) refuses them too. A run stores the inputs and the structure
lines it used (``PayrollRun.snapshot``, BR-54), so later changes never alter a past payslip.
"""

from django.db import models
from django.db.models.functions import Lower

from orgflow.common.models import BaseModel


def default_vesting() -> list[dict[str, int]]:
    """Common vesting steps of the company part of a provident fund (to confirm)."""
    return [{"years": 3, "percent": 50}, {"years": 5, "percent": 75}, {"years": 10, "percent": 100}]


class SalaryComponent(BaseModel):
    class Kind(models.TextChoices):
        EARNING = "earning", "Earning"
        DEDUCTION = "deduction", "Deduction"

    class Calculation(models.TextChoices):
        FIXED = "fixed", "Fixed amount"
        PERCENT_OF_BASIC = "percent_of_basic", "Percent of basic"
        PER_DAY = "per_day", "Amount per payable day"
        PER_UNPAID_DAY = "per_unpaid_day", "Per unpaid leave day"
        PER_ABSENT_DAY = "per_absent_day", "Per absent day"
        PER_OVERTIME_HOUR = "per_overtime_hour", "Per overtime hour"

    code = models.CharField(max_length=20)
    name = models.CharField(max_length=100)
    kind = models.CharField(max_length=10, choices=Kind.choices)
    calculation = models.CharField(max_length=20, choices=Calculation.choices)
    default_amount = models.DecimalField(null=True, blank=True, max_digits=12, decimal_places=2)
    default_percent = models.DecimalField(null=True, blank=True, max_digits=6, decimal_places=2)
    # Whether the amount counts as income for income tax (statutory.py). Basic salary always does.
    taxable = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    order = models.PositiveSmallIntegerField(default=100)

    class Meta:
        ordering = ("order", "code", "id")
        constraints = [
            models.UniqueConstraint(Lower("code"), name="uniq_salarycomponent_code"),
            models.UniqueConstraint(Lower("name"), name="uniq_salarycomponent_name"),
            models.CheckConstraint(
                condition=models.Q(kind__in=["earning", "deduction"]),
                name="chk_salarycomponent_kind",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    calculation__in=[
                        "fixed",
                        "percent_of_basic",
                        "per_day",
                        "per_unpaid_day",
                        "per_absent_day",
                        "per_overtime_hour",
                    ]
                ),
                name="chk_salarycomponent_calc",
            ),
            models.CheckConstraint(
                condition=(models.Q(default_amount__isnull=True) | models.Q(default_amount__gte=0))
                & (
                    models.Q(default_percent__isnull=True)
                    | models.Q(default_percent__gte=0, default_percent__lte=1000)
                ),
                name="chk_salarycomponent_values",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.code} {self.name}"


class SalaryStructure(BaseModel):
    name = models.CharField(max_length=100)
    description = models.CharField(max_length=300, blank=True, default="")
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("name", "id")
        constraints = [models.UniqueConstraint(Lower("name"), name="uniq_salarystructure_name")]

    def __str__(self) -> str:
        return self.name


class StructureLine(BaseModel):
    """A component in a structure. ``amount`` or ``percent`` override the component's default."""

    structure = models.ForeignKey(SalaryStructure, on_delete=models.CASCADE, related_name="lines")
    component = models.ForeignKey(
        SalaryComponent, on_delete=models.PROTECT, related_name="structure_lines"
    )
    amount = models.DecimalField(null=True, blank=True, max_digits=12, decimal_places=2)
    percent = models.DecimalField(null=True, blank=True, max_digits=6, decimal_places=2)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["structure", "component"], name="uniq_structureline_component"
            ),
            models.CheckConstraint(
                condition=(models.Q(amount__isnull=True) | models.Q(amount__gte=0))
                & (models.Q(percent__isnull=True) | models.Q(percent__gte=0, percent__lte=1000)),
                name="chk_structureline_values",
            ),
        ]


class EmployeeSalary(BaseModel):
    """One period of an employee's salary. The history is non-overlapping: a new record closes the
    open one the day before it starts (BR-56: the amounts are sensitive)."""

    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="salaries"
    )
    structure = models.ForeignKey(
        SalaryStructure, on_delete=models.PROTECT, related_name="salaries"
    )
    basic = models.DecimalField(max_digits=12, decimal_places=2)
    effective_from = models.DateField()
    effective_to = models.DateField(null=True, blank=True)
    created_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ("-effective_from", "id")
        indexes = [
            models.Index(fields=["employee", "effective_from"], name="idx_empsalary_employee")
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["employee", "effective_from"], name="uniq_empsalary_start"
            ),
            models.UniqueConstraint(
                fields=["employee"],
                condition=models.Q(effective_to__isnull=True),
                name="uniq_empsalary_one_open",
            ),
            models.CheckConstraint(
                condition=models.Q(effective_to__isnull=True)
                | models.Q(effective_to__gte=models.F("effective_from")),
                name="chk_empsalary_dates",
            ),
            models.CheckConstraint(condition=models.Q(basic__gt=0), name="chk_empsalary_basic"),
        ]


class SalaryChange(BaseModel):
    """A proposed salary for one employee that a second person approves (maker-checker, access
    step 1). Until it is approved nothing reads it: no payroll run uses it. ``proposed`` holds the
    body of ``config.assign_salary`` (amounts as text), ``current`` the salary in force when it was
    asked for. The amounts are sensitive (BR-56): the audit entries never record them."""

    class Status(models.TextChoices):
        PENDING = "pending", "Waiting for approval"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"
        CANCELLED = "cancelled", "Withdrawn"

    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="salary_changes"
    )
    proposed = models.JSONField(default=dict)
    current = models.JSONField(default=dict, blank=True)
    effective_from = models.DateField()
    reason = models.CharField(max_length=300)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    requested_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    decided_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    decided_at = models.DateTimeField(null=True, blank=True)
    decision_note = models.CharField(max_length=500, blank=True, default="")

    class Meta:
        ordering = ("-created_at", "id")
        constraints = [
            models.UniqueConstraint(
                fields=["employee"],
                condition=models.Q(status="pending"),
                name="uniq_salarychange_one_pending",
            ),
            models.CheckConstraint(
                condition=models.Q(status__in=["pending", "approved", "rejected", "cancelled"]),
                name="chk_salarychange_status",
            ),
        ]
        indexes = [models.Index(fields=["status", "created_at"], name="idx_salarychange_status")]


class SalaryOverride(BaseModel):
    """An amount or percent for one employee that replaces the structure's value for a component
    (or adds the component when the structure does not list it)."""

    salary = models.ForeignKey(EmployeeSalary, on_delete=models.CASCADE, related_name="overrides")
    component = models.ForeignKey(
        SalaryComponent, on_delete=models.PROTECT, related_name="overrides"
    )
    amount = models.DecimalField(null=True, blank=True, max_digits=12, decimal_places=2)
    percent = models.DecimalField(null=True, blank=True, max_digits=6, decimal_places=2)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["salary", "component"], name="uniq_salaryoverride_component"
            ),
            models.CheckConstraint(
                condition=(models.Q(amount__isnull=True) | models.Q(amount__gte=0))
                & (models.Q(percent__isnull=True) | models.Q(percent__gte=0, percent__lte=1000)),
                name="chk_salaryoverride_values",
            ),
        ]


class PayrollSettings(BaseModel):
    """The one row of company-wide payroll settings (``key`` is always ``main``).

    Overtime (PO decision 2026-12-22): ``overtime_method`` is ``none`` (nobody is paid for
    overtime), ``basic_ratio`` (hourly rate = basic / ``overtime_hours_per_month`` x
    ``overtime_multiplier``) or ``fixed`` (``overtime_rate`` per hour).
    """

    class OvertimeMethod(models.TextChoices):
        NONE = "none", "Not paid"
        BASIC_RATIO = "basic_ratio", "From the basic salary"
        FIXED = "fixed", "Fixed amount per hour"

    key = models.CharField(max_length=10, default="main")
    overtime_method = models.CharField(
        max_length=12, choices=OvertimeMethod.choices, default=OvertimeMethod.NONE
    )
    overtime_hours_per_month = models.PositiveSmallIntegerField(default=208)
    overtime_multiplier = models.DecimalField(max_digits=4, decimal_places=2, default="2.00")
    overtime_rate = models.DecimalField(max_digits=12, decimal_places=2, default="0.00")

    # Statutory items (PO decision 2026-12-24). Every switch is off until HR turns it on, and the
    # values are common Bangladesh defaults that HR confirms.
    class ContributionMode(models.TextChoices):
        PERCENT = "percent", "Percent of basic"
        FIXED = "fixed", "Fixed amount"

    tax_enabled = models.BooleanField(default=False)
    pf_enabled = models.BooleanField(default=False)
    pf_employee_mode = models.CharField(
        max_length=8, choices=ContributionMode.choices, default=ContributionMode.PERCENT
    )
    pf_employee_value = models.DecimalField(max_digits=12, decimal_places=2, default="10.00")
    pf_company_mode = models.CharField(
        max_length=8, choices=ContributionMode.choices, default=ContributionMode.PERCENT
    )
    pf_company_value = models.DecimalField(max_digits=12, decimal_places=2, default="10.00")
    pf_eligible_months = models.PositiveSmallIntegerField(default=12)
    pf_vesting = models.JSONField(default=default_vesting, blank=True)
    gratuity_enabled = models.BooleanField(default=False)
    gratuity_months_per_year = models.DecimalField(max_digits=5, decimal_places=2, default="1.00")
    gratuity_min_years = models.PositiveSmallIntegerField(default=5)

    # Attendance effects on pay (PO decisions 2026-12-24 10:05, 10:23, 20:21). Everything is off
    # until HR turns it on. ``att_*`` fields are read by ``attendance_pay.py``.
    class DayBasis(models.TextChoices):
        BASIC = "basic", "Basic salary"
        GROSS = "gross", "Gross salary"

    class DayDivisor(models.TextChoices):
        CALENDAR = "calendar", "Days in the month"
        WORKING = "working", "Working days of the month"
        FIXED = "fixed", "A fixed number of days"

    class LateMethod(models.TextChoices):
        OFF = "off", "No pay effect"
        EVERY_N = "every_n", "Every N lates cost one day's pay"
        PER_LATE = "per_late", "A fixed amount per late"
        LEAVE_FIRST = "leave_first", "From leave first, then pay"

    class LateLeftover(models.TextChoices):
        CARRY = "carry", "Carry to next month"
        DROP = "drop", "Drop"

    att_day_basis = models.CharField(max_length=5, choices=DayBasis.choices, default="basic")
    att_day_divisor = models.CharField(max_length=8, choices=DayDivisor.choices, default="fixed")
    att_day_divisor_fixed = models.PositiveSmallIntegerField(default=30)
    att_late_method = models.CharField(max_length=12, choices=LateMethod.choices, default="off")
    # The leave type (an id in the Leave module, no foreign key) that "from leave first" draws on.
    att_late_leave_type = models.UUIDField(null=True, blank=True)
    att_late_free = models.PositiveSmallIntegerField(default=0)
    att_late_every_n = models.PositiveSmallIntegerField(default=3)
    att_late_leftover = models.CharField(
        max_length=5, choices=LateLeftover.choices, default="carry"
    )
    att_late_amount = models.DecimalField(max_digits=12, decimal_places=2, default="0.00")
    att_half_day_enabled = models.BooleanField(default=False)
    att_absence_enabled = models.BooleanField(default=False)
    att_pf_after_deductions = models.BooleanField(default=False)
    att_gratuity_reduce = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["key"], name="uniq_payrollsettings_key"),
            models.CheckConstraint(
                condition=models.Q(att_day_basis__in=["basic", "gross"])
                & models.Q(att_day_divisor__in=["calendar", "working", "fixed"])
                & models.Q(att_late_method__in=["off", "every_n", "per_late", "leave_first"])
                & models.Q(att_late_leftover__in=["carry", "drop"])
                & models.Q(att_day_divisor_fixed__gte=1)
                & models.Q(att_day_divisor_fixed__lte=31)
                & models.Q(att_late_every_n__gte=2)
                & models.Q(att_late_every_n__lte=31)
                & models.Q(att_late_amount__gte=0),
                name="chk_payrollsettings_attendance",
            ),
            models.CheckConstraint(
                condition=models.Q(pf_employee_mode__in=["percent", "fixed"])
                & models.Q(pf_company_mode__in=["percent", "fixed"])
                & models.Q(pf_employee_value__gte=0)
                & models.Q(pf_company_value__gte=0)
                & models.Q(gratuity_months_per_year__gte=0),
                name="chk_payrollsettings_statutory",
            ),
            models.CheckConstraint(
                condition=models.Q(overtime_method__in=["none", "basic_ratio", "fixed"]),
                name="chk_payrollsettings_method",
            ),
            models.CheckConstraint(
                condition=models.Q(overtime_hours_per_month__gte=100)
                & models.Q(overtime_hours_per_month__lte=300)
                & models.Q(overtime_multiplier__gte=1)
                & models.Q(overtime_multiplier__lte=5)
                & models.Q(overtime_rate__gte=0),
                name="chk_payrollsettings_values",
            ),
        ]


class OvertimePositionRule(BaseModel):
    """A different overtime rate for one job title: a fixed ``rate`` per hour or a ``multiplier``
    of the basic-salary hourly rate (exactly one of them). The title is matched without regard
    to case; there is one rule per title."""

    job_title = models.CharField(max_length=100)
    rate = models.DecimalField(null=True, blank=True, max_digits=12, decimal_places=2)
    multiplier = models.DecimalField(null=True, blank=True, max_digits=4, decimal_places=2)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("job_title", "id")
        constraints = [
            models.UniqueConstraint(Lower("job_title"), name="uniq_overtimerule_title"),
            models.CheckConstraint(
                condition=(
                    models.Q(rate__isnull=False, multiplier__isnull=True, rate__gte=0)
                    | models.Q(
                        rate__isnull=True,
                        multiplier__isnull=False,
                        multiplier__gte=1,
                        multiplier__lte=5,
                    )
                ),
                name="chk_overtimerule_value",
            ),
        ]


class TaxYear(BaseModel):
    """One income tax year (``start_date`` is the first day of a month, ``end_date`` the last day
    of one). ``slabs`` are ordered bands ``{"up_to": cumulative upper limit or null, "rate": %}``
    whose first band is the tax-free threshold. ``exemptions`` list, per salary component, the
    yearly amount and/or the percent of basic that is not taxed. Amounts are sensitive pay
    configuration: the audit entries never record them."""

    label = models.CharField(max_length=30)
    start_date = models.DateField()
    end_date = models.DateField()
    is_active = models.BooleanField(default=True)
    slabs = models.JSONField(default=list, blank=True)
    minimum_tax = models.DecimalField(max_digits=12, decimal_places=2, default="0.00")
    rebate_percent = models.DecimalField(max_digits=5, decimal_places=2, default="0.00")
    rebate_cap_percent = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    rebate_cap_amount = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    exemptions = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ("-start_date", "id")
        constraints = [
            models.UniqueConstraint(Lower("label"), name="uniq_taxyear_label"),
            models.CheckConstraint(
                condition=models.Q(end_date__gt=models.F("start_date")), name="chk_taxyear_dates"
            ),
            models.CheckConstraint(
                condition=models.Q(minimum_tax__gte=0)
                & models.Q(rebate_percent__gte=0, rebate_percent__lte=100),
                name="chk_taxyear_values",
            ),
        ]


class TaxDeclaration(BaseModel):
    """What HR knows about one employee's tax for one tax year (BR-56: sensitive)."""

    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="tax_declarations"
    )
    tax_year = models.ForeignKey(TaxYear, on_delete=models.PROTECT, related_name="declarations")
    investment = models.DecimalField(max_digits=12, decimal_places=2, default="0.00")
    other_income = models.DecimalField(max_digits=12, decimal_places=2, default="0.00")
    tax_paid_elsewhere = models.DecimalField(max_digits=12, decimal_places=2, default="0.00")
    note = models.CharField(max_length=300, blank=True, default="")
    updated_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["employee", "tax_year"], name="uniq_taxdeclaration_year"
            ),
            models.CheckConstraint(
                condition=models.Q(investment__gte=0)
                & models.Q(other_income__gte=0)
                & models.Q(tax_paid_elsewhere__gte=0),
                name="chk_taxdeclaration_values",
            ),
        ]


class BonusType(BaseModel):
    """A bonus the company can pay in a run, such as an Eid bonus."""

    class Calculation(models.TextChoices):
        PERCENT_OF_BASIC = "percent_of_basic", "Percent of basic"
        PERCENT_OF_GROSS = "percent_of_gross", "Percent of gross pay"
        FIXED = "fixed", "Fixed amount"

    name = models.CharField(max_length=100)
    calculation = models.CharField(max_length=20, choices=Calculation.choices)
    value = models.DecimalField(max_digits=12, decimal_places=2)
    eligible_after_months = models.PositiveSmallIntegerField(default=0)
    pro_rata = models.BooleanField(default=True)
    # A new bonus type is not taxable until HR says so (PO decision 2026-12-24 20:21).
    taxable = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("name", "id")
        constraints = [
            models.UniqueConstraint(Lower("name"), name="uniq_bonustype_name"),
            models.CheckConstraint(
                condition=models.Q(
                    calculation__in=["percent_of_basic", "percent_of_gross", "fixed"]
                )
                & models.Q(value__gte=0),
                name="chk_bonustype_values",
            ),
        ]


class PayrollPeriod(BaseModel):
    class Status(models.TextChoices):
        OPEN = "open", "Open"
        CALCULATED = "calculated", "Calculated"
        FINALIZED = "finalized", "Finalized"

    year = models.PositiveSmallIntegerField()
    month = models.PositiveSmallIntegerField()
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.OPEN)

    class Meta:
        ordering = ("-year", "-month")
        constraints = [
            models.UniqueConstraint(fields=["year", "month"], name="uniq_payrollperiod_month"),
            models.CheckConstraint(
                condition=models.Q(month__gte=1, month__lte=12), name="chk_payrollperiod_month"
            ),
            models.CheckConstraint(
                condition=models.Q(status__in=["open", "calculated", "finalized"]),
                name="chk_payrollperiod_status",
            ),
        ]

    @property
    def label(self) -> str:
        return f"{self.year:04d}-{self.month:02d}"


class PayrollRun(BaseModel):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        CALCULATING = "calculating", "Calculating"
        CALCULATED = "calculated", "Calculated"
        FINALIZED = "finalized", "Finalized"

    period = models.OneToOneField(PayrollPeriod, on_delete=models.PROTECT, related_name="run")
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.DRAFT)
    # Inputs, adjustments or salaries changed after the last calculation: recalculate first.
    stale = models.BooleanField(default=False)
    currency = models.CharField(max_length=3, blank=True, default="")
    employee_count = models.PositiveIntegerField(default=0)
    total_gross = models.DecimalField(max_digits=16, decimal_places=2, default=0)
    total_deductions = models.DecimalField(max_digits=16, decimal_places=2, default=0)
    total_net = models.DecimalField(max_digits=16, decimal_places=2, default=0)
    snapshot = models.JSONField(default=dict, blank=True)
    # The bonus types this run pays (chosen before calculating); empty for runs made before.
    bonus_type_ids = models.JSONField(default=list, blank=True)
    calculation_error = models.CharField(max_length=300, blank=True, default="")
    created_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    calculated_at = models.DateTimeField(null=True, blank=True)
    calculated_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    finalized_at = models.DateTimeField(null=True, blank=True)
    finalized_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    publish_requested_at = models.DateTimeField(null=True, blank=True)
    published_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(status__in=["draft", "calculating", "calculated", "finalized"]),
                name="chk_payrollrun_status",
            )
        ]


class RunLine(BaseModel):
    run = models.ForeignKey(PayrollRun, on_delete=models.CASCADE, related_name="lines")
    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="payroll_lines"
    )
    salary = models.ForeignKey(EmployeeSalary, on_delete=models.PROTECT, related_name="+")
    gross = models.DecimalField(max_digits=12, decimal_places=2)
    deductions = models.DecimalField(max_digits=12, decimal_places=2)
    net = models.DecimalField(max_digits=12, decimal_places=2)
    calendar_days = models.PositiveSmallIntegerField(default=0)
    employed_days = models.PositiveSmallIntegerField(default=0)
    working_days = models.DecimalField(default=0, max_digits=6, decimal_places=2)
    days_payable = models.DecimalField(default=0, max_digits=6, decimal_places=2)
    unpaid_days = models.DecimalField(default=0, max_digits=6, decimal_places=2)
    absent_days = models.DecimalField(default=0, max_digits=6, decimal_places=2)
    overtime_hours = models.DecimalField(default=0, max_digits=6, decimal_places=2)
    # Who the person was and where they worked in the month, copied from the snapshot so a report or
    # a payslip of a finalized month never changes after a transfer (BR-54). The ids are plain
    # values (no foreign key): the placement of that month, not the current one.
    employee_code = models.CharField(max_length=30, blank=True, default="")
    employee_name = models.CharField(max_length=250, blank=True, default="")
    job_title = models.CharField(max_length=150, blank=True, default="")
    department_id = models.UUIDField(null=True, blank=True)
    department_name = models.CharField(max_length=150, blank=True, default="")
    branch_id = models.UUIDField(null=True, blank=True)
    branch_name = models.CharField(max_length=150, blank=True, default="")
    # Where each input came from and every value a higher-precedence source replaced (BR-52).
    inputs = models.JSONField(default=dict, blank=True)
    warnings = models.JSONField(default=list, blank=True)
    # Statutory memory of the month: tax withheld and taxable income, fund contributions, and the
    # information lines of the payslip (the company's fund part).
    statutory = models.JSONField(default=dict, blank=True)

    class Meta:
        ordering = ("employee__first_name", "employee__last_name", "id")
        constraints = [
            models.UniqueConstraint(fields=["run", "employee"], name="uniq_runline_employee")
        ]


class RunLineItem(BaseModel):
    line = models.ForeignKey(RunLine, on_delete=models.CASCADE, related_name="items")
    code = models.CharField(max_length=20)
    name = models.CharField(max_length=100)
    kind = models.CharField(max_length=10, choices=SalaryComponent.Kind.choices)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    basis = models.CharField(max_length=300, blank=True, default="")
    position = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ("position", "id")


class RunAdjustment(BaseModel):
    """A bonus or one-off earning or deduction added to one employee's pay in one run. A
    correction of a finalized run is made here, in a later run (BR-55)."""

    run = models.ForeignKey(PayrollRun, on_delete=models.CASCADE, related_name="adjustments")
    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="payroll_adjustments"
    )
    kind = models.CharField(max_length=10, choices=SalaryComponent.Kind.choices)
    component = models.ForeignKey(
        SalaryComponent, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    label = models.CharField(max_length=100)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    note = models.CharField(max_length=300, blank=True, default="")
    corrects_run = models.ForeignKey(
        PayrollRun, null=True, blank=True, on_delete=models.PROTECT, related_name="corrections"
    )
    batch = models.ForeignKey(
        "payroll.ImportBatch", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ("created_at", "id")
        indexes = [models.Index(fields=["run", "employee"], name="idx_runadjust_employee")]
        constraints = [
            models.CheckConstraint(condition=models.Q(amount__gt=0), name="chk_runadjust_amount"),
            models.CheckConstraint(
                condition=models.Q(kind__in=["earning", "deduction"]), name="chk_runadjust_kind"
            ),
        ]


class AttendanceInput(BaseModel):
    """What payroll knows about one employee's month from one source (BR-51). Payroll's own table:
    the Attendance module never writes here. A field left empty means "this source has no value"."""

    class Source(models.TextChoices):
        MANUAL = "manual", "Manual entry"
        IMPORT = "import", "Import"
        ATTENDANCE = "attendance", "OrgFlow modules"

    period = models.ForeignKey(PayrollPeriod, on_delete=models.CASCADE, related_name="inputs")
    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="payroll_inputs"
    )
    source = models.CharField(max_length=12, choices=Source.choices)
    present_days = models.DecimalField(null=True, blank=True, max_digits=6, decimal_places=2)
    absent_days = models.DecimalField(null=True, blank=True, max_digits=6, decimal_places=2)
    unpaid_leave_days = models.DecimalField(null=True, blank=True, max_digits=6, decimal_places=2)
    overtime_hours = models.DecimalField(null=True, blank=True, max_digits=6, decimal_places=2)
    late_count = models.PositiveSmallIntegerField(null=True, blank=True)
    half_days = models.DecimalField(null=True, blank=True, max_digits=6, decimal_places=2)
    absent_unapproved_days = models.DecimalField(
        null=True, blank=True, max_digits=6, decimal_places=2
    )
    batch = models.ForeignKey(
        "payroll.ImportBatch", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    entered_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ("period", "employee_id", "source")
        constraints = [
            models.UniqueConstraint(
                fields=["period", "employee", "source"], name="uniq_payrollinput_source"
            ),
            models.CheckConstraint(
                condition=models.Q(source__in=["manual", "import", "attendance"]),
                name="chk_payrollinput_source",
            ),
            models.CheckConstraint(
                condition=(models.Q(present_days__isnull=True) | models.Q(present_days__gte=0))
                & (models.Q(absent_days__isnull=True) | models.Q(absent_days__gte=0))
                & (models.Q(unpaid_leave_days__isnull=True) | models.Q(unpaid_leave_days__gte=0))
                & (models.Q(overtime_hours__isnull=True) | models.Q(overtime_hours__gte=0))
                & (models.Q(half_days__isnull=True) | models.Q(half_days__gte=0))
                & (
                    models.Q(absent_unapproved_days__isnull=True)
                    | models.Q(absent_unapproved_days__gte=0)
                ),
                name="chk_payrollinput_values",
            ),
        ]


class ImportTemplate(BaseModel):
    """A saved column mapping that can be reused for the next file (PAY-20)."""

    class Kind(models.TextChoices):
        ATTENDANCE = "attendance", "Attendance inputs"
        ADJUSTMENTS = "adjustments", "Adjustments"

    name = models.CharField(max_length=100)
    kind = models.CharField(max_length=12, choices=Kind.choices)
    column_mapping = models.JSONField(default=dict)
    has_header = models.BooleanField(default=True)
    sheet_name = models.CharField(max_length=100, blank=True, default="")

    class Meta:
        ordering = ("name", "id")
        constraints = [
            models.UniqueConstraint(Lower("name"), name="uniq_importtemplate_name"),
            models.CheckConstraint(
                condition=models.Q(kind__in=["attendance", "adjustments"]),
                name="chk_importtemplate_kind",
            ),
        ]


class ImportBatch(BaseModel):
    class Status(models.TextChoices):
        UPLOADED = "uploaded", "Uploaded"
        VALIDATED = "validated", "Validated"
        COMMITTED = "committed", "Committed"
        FAILED = "failed", "Failed"

    kind = models.CharField(max_length=12, choices=ImportTemplate.Kind.choices)
    period = models.ForeignKey(
        PayrollPeriod, null=True, blank=True, on_delete=models.PROTECT, related_name="imports"
    )
    template = models.ForeignKey(
        ImportTemplate, null=True, blank=True, on_delete=models.SET_NULL, related_name="batches"
    )
    file_id = models.UUIDField()
    original_name = models.CharField(max_length=200)
    file_type = models.CharField(max_length=4)  # csv | xlsx
    sheet_name = models.CharField(max_length=100, blank=True, default="")
    has_header = models.BooleanField(default=True)
    mapping = models.JSONField(default=dict, blank=True)
    columns = models.JSONField(default=list, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.UPLOADED)
    total_rows = models.PositiveIntegerField(default=0)
    valid_rows = models.PositiveIntegerField(default=0)
    error_rows = models.PositiveIntegerField(default=0)
    imported_rows = models.PositiveIntegerField(default=0)
    # Row problems: [{"row": 7, "errors": [{"field", "code", "message"}]}] (capped).
    errors = models.JSONField(default=list, blank=True)
    preview = models.JSONField(default=list, blank=True)
    uploaded_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    committed_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    committed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at", "-id")
        constraints = [
            models.CheckConstraint(
                condition=models.Q(status__in=["uploaded", "validated", "committed", "failed"]),
                name="chk_importbatch_status",
            ),
            models.CheckConstraint(
                condition=models.Q(kind__in=["attendance", "adjustments"]),
                name="chk_importbatch_kind",
            ),
        ]


class Payslip(BaseModel):
    """The published payslip of one run line. ``file_id`` is the generated PDF (files service)."""

    run_line = models.OneToOneField(RunLine, on_delete=models.PROTECT, related_name="payslip")
    file_id = models.UUIDField(null=True, blank=True)
    published_at = models.DateTimeField(null=True, blank=True)
    notified_at = models.DateTimeField(null=True, blank=True)


# --- salary payment (delivery B, PO decision 2026-12-24) ----------------------------------------


class PaymentInstitution(BaseModel):
    """A bank or a mobile wallet provider that salaries can be paid through. Set up by payroll
    managers; nothing is built in (the seeds and the example command only suggest names)."""

    class Kind(models.TextChoices):
        BANK = "bank", "Bank"
        WALLET = "wallet", "Mobile wallet provider"

    kind = models.CharField(max_length=6, choices=Kind.choices)
    name = models.CharField(max_length=100)
    routing_number = models.CharField(max_length=20, blank=True, default="")
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("kind", "name", "id")
        constraints = [
            models.UniqueConstraint(Lower("name"), "kind", name="uniq_paymentinstitution_name"),
            models.CheckConstraint(
                condition=models.Q(kind__in=["bank", "wallet"]), name="chk_paymentinstitution_kind"
            ),
        ]


class EmployeePaymentMethod(BaseModel):
    """How one employee is paid for a period of time. History does not overlap: a new method
    closes the open one the day before it starts. Account and wallet numbers are sensitive: lists
    show the last four characters, the audit never records them (BR-56)."""

    class Kind(models.TextChoices):
        BANK = "bank", "Bank account"
        MOBILE_WALLET = "mobile_wallet", "Mobile wallet"
        CASH = "cash", "Cash"
        CHEQUE = "cheque", "Cheque"

    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="payment_methods"
    )
    kind = models.CharField(max_length=14, choices=Kind.choices)
    institution = models.ForeignKey(
        PaymentInstitution, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    branch_name = models.CharField(max_length=100, blank=True, default="")
    routing_number = models.CharField(max_length=20, blank=True, default="")
    account_name = models.CharField(max_length=150, blank=True, default="")
    account_number = models.CharField(max_length=40, blank=True, default="")
    wallet_number = models.CharField(max_length=16, blank=True, default="")
    effective_from = models.DateField()
    effective_to = models.DateField(null=True, blank=True)

    class Meta:
        ordering = ("-effective_from", "id")
        constraints = [
            models.UniqueConstraint(
                fields=["employee", "effective_from"], name="uniq_paymentmethod_start"
            ),
            models.CheckConstraint(
                condition=models.Q(effective_to__isnull=True)
                | models.Q(effective_to__gte=models.F("effective_from")),
                name="chk_paymentmethod_dates",
            ),
            models.CheckConstraint(
                condition=models.Q(kind__in=["bank", "mobile_wallet", "cash", "cheque"]),
                name="chk_paymentmethod_kind",
            ),
        ]


class PaymentMethodChange(BaseModel):
    """A proposed payment method that a second person approves (the same rule as a salary
    change). ``proposed`` holds the body of ``payment_methods.parse``; the numbers inside are
    never written to the audit log."""

    class Status(models.TextChoices):
        PENDING = "pending", "Waiting for approval"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"
        CANCELLED = "cancelled", "Withdrawn"

    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="payment_method_changes"
    )
    proposed = models.JSONField(default=dict)
    effective_from = models.DateField()
    reason = models.CharField(max_length=300)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    requested_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    decided_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    decided_at = models.DateTimeField(null=True, blank=True)
    decision_note = models.CharField(max_length=500, blank=True, default="")

    class Meta:
        ordering = ("-created_at", "id")
        constraints = [
            models.UniqueConstraint(
                fields=["employee"],
                condition=models.Q(status="pending"),
                name="uniq_paymentchange_one_pending",
            ),
            models.CheckConstraint(
                condition=models.Q(status__in=["pending", "approved", "rejected", "cancelled"]),
                name="chk_paymentchange_status",
            ),
        ]


class PaymentFileLayout(BaseModel):
    """How a salary payment file is written (name, file type, columns, formats, filter). The
    whole layout is data: nothing about any bank is built in. ``spec`` is validated by
    ``payment_layouts``."""

    class AppliesTo(models.TextChoices):
        BANK = "bank", "Bank accounts"
        MOBILE_WALLET = "mobile_wallet", "Mobile wallets"
        ANY = "any", "Any"

    name = models.CharField(max_length=100)
    applies_to = models.CharField(max_length=14, choices=AppliesTo.choices)
    spec = models.JSONField(default=dict)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("name", "id")
        constraints = [
            models.UniqueConstraint(Lower("name"), name="uniq_paymentfilelayout_name"),
            models.CheckConstraint(
                condition=models.Q(applies_to__in=["bank", "mobile_wallet", "any"]),
                name="chk_paymentfilelayout_applies",
            ),
        ]


class PaymentFileExport(BaseModel):
    """One generated payment file of a finalized run. The file is kept by the files service
    (purpose ``payroll.payment_file``) so it can be downloaded again; this row keeps the summary."""

    run = models.ForeignKey(
        PayrollRun, null=True, blank=True, on_delete=models.PROTECT, related_name="payment_files"
    )
    # A payment file of one final settlement (``run`` is empty then).
    settlement = models.ForeignKey(
        "payroll.FinalSettlement",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="payment_files",
    )
    layout = models.ForeignKey(
        PaymentFileLayout, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    layout_name = models.CharField(max_length=100)
    file_id = models.UUIDField(null=True, blank=True)
    filename = models.CharField(max_length=150)
    included_count = models.PositiveIntegerField(default=0)
    total = models.DecimalField(max_digits=16, decimal_places=2, default=0)
    currency = models.CharField(max_length=3, blank=True, default="")
    excluded = models.JSONField(default=list, blank=True)
    created_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ("-created_at", "id")


class SettlementSettings(BaseModel):
    """The one row of final settlement rules (``key`` is always ``main``). Every default is a
    suggestion that HR confirms (PO decision 2026-12-25 00:34)."""

    class PfMode(models.TextChoices):
        OFF = "off", "Not shown"
        INFORMATION = "information", "Shown only; paid through the fund"
        INCLUDED = "included", "Paid with the settlement"

    key = models.CharField(max_length=10, unique=True, default="main")
    # (b) leave encashment: the leave types paid out, at most this many days in all (0 = no cap),
    # at one day's basic or gross pay.
    leave_type_ids = models.JSONField(default=list, blank=True)
    encash_cap_days = models.PositiveSmallIntegerField(default=0)
    encash_basis = models.CharField(max_length=5, default="basic")
    encash_taxable = models.BooleanField(default=True)
    # (c) gratuity is paid for these exit types (keys of the HR exit types).
    gratuity_exit_types = models.JSONField(default=list, blank=True)
    gratuity_taxable = models.BooleanField(default=False)
    # (d) provident fund
    pf_mode = models.CharField(max_length=11, choices=PfMode.choices, default="information")
    # (e) notice: required days (one number, or a number per employment type) and the exit types
    # the employee's notice applies to.
    notice_days = models.PositiveSmallIntegerField(default=30)
    notice_days_by_type = models.JSONField(default=dict, blank=True)
    notice_exit_types = models.JSONField(default=list, blank=True)
    notice_deduct = models.BooleanField(default=True)
    # (f) outstanding advances
    advances_deduct = models.BooleanField(default=True)
    # (a) the attendance effects of the last month are taken off the pro rata salary.
    apply_attendance_effects = models.BooleanField(default=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(encash_basis__in=["basic", "gross"])
                & models.Q(pf_mode__in=["off", "information", "included"]),
                name="chk_settlementsettings_choices",
            ),
        ]


class FinalSettlement(BaseModel):
    """What a leaving employee is paid or owes. States: draft (being prepared, recalculated as
    inputs change) -> submitted (asked for approval) -> approved (inputs frozen in ``snapshot``)
    -> paid. Prepared and submitted by one person, approved by a second who holds
    ``payroll.salary.approve``; nobody works on their own settlement."""

    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        SUBMITTED = "submitted", "Waiting for approval"
        APPROVED = "approved", "Approved"
        PAID = "paid", "Paid"
        CANCELLED = "cancelled", "Cancelled"

    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="final_settlements"
    )
    exit_id = models.UUIDField()
    exit_type_key = models.CharField(max_length=40)
    exit_type_name = models.CharField(max_length=80)
    notice_given_on = models.DateField(null=True, blank=True)
    last_working_day = models.DateField()
    employment_type = models.CharField(max_length=100, blank=True, default="")
    currency = models.CharField(max_length=3, blank=True, default="")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    notice_waived = models.BooleanField(default=False)
    notice_waive_reason = models.CharField(max_length=300, blank=True, default="")
    # Manual earnings and deductions: [{id, kind, label, amount, reason, taxable}].
    manual = models.JSONField(default=list, blank=True)
    calculated = models.JSONField(default=dict, blank=True)
    snapshot = models.JSONField(default=dict, blank=True)
    gross = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    deductions = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    net = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    stale = models.BooleanField(default=False)
    prepared_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    calculated_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    submitted_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    submitted_at = models.DateTimeField(null=True, blank=True)
    decided_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    decided_at = models.DateTimeField(null=True, blank=True)
    decision_note = models.CharField(max_length=500, blank=True, default="")
    paid_on = models.DateField(null=True, blank=True)
    paid_method = models.CharField(max_length=12, blank=True, default="")
    paid_reference = models.CharField(max_length=100, blank=True, default="")
    paid_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ("-created_at", "id")
        indexes = [models.Index(fields=["status", "created_at"], name="idx_settlement_status")]
        constraints = [
            models.UniqueConstraint(
                fields=["employee"],
                condition=~models.Q(status="cancelled"),
                name="uniq_settlement_one_live",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    status__in=["draft", "submitted", "approved", "paid", "cancelled"]
                ),
                name="chk_settlement_status",
            ),
        ]
