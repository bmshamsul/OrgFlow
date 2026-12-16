"""Expense categories and claims, reimbursements, budgets and advances. Private: other modules use
``orgflow.modules.finance.interface``.

Money is ``Decimal`` with two places. A claim, an advance and a budget carry the organization's base
currency (one currency per installation); nothing here converts currencies.
"""

from django.db import models
from django.db.models.functions import Lower

from orgflow.common.models import BaseModel

METHODS = ("cash", "bank", "mobile")


class FinanceSettings(BaseModel):
    """One row. ``large_claim_threshold``: a claim above this amount also goes to the head of the
    requester's department (an approval level that is left out of smaller claims)."""

    key = models.CharField(max_length=20, unique=True, default="default")
    large_claim_threshold = models.DecimalField(
        max_digits=14, decimal_places=2, null=True, blank=True
    )


class NumberCounter(BaseModel):
    """The last number given for one kind of document in a year; changed only under an advisory
    lock, so numbers are gap-free."""

    kind = models.CharField(max_length=3)
    year = models.PositiveSmallIntegerField()
    last = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["kind", "year"], name="uniq_fin_counter")]


class History(BaseModel):
    """What happened to a claim or an advance, in order (the status changes people see)."""

    subject_type = models.CharField(max_length=30)
    subject_id = models.UUIDField()
    from_status = models.CharField(max_length=20, blank=True, default="")
    to_status = models.CharField(max_length=20)
    by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    note = models.CharField(max_length=500, blank=True, default="")

    class Meta:
        ordering = ("created_at", "id")
        indexes = [models.Index(fields=["subject_type", "subject_id"], name="idx_fin_history")]


# --- expenses ---------------------------------------------------------------------------------


class ExpenseCategory(BaseModel):
    name = models.CharField(max_length=100)
    code = models.CharField(max_length=20)
    is_active = models.BooleanField(default=True)
    # An item above this amount needs a receipt (0 means always); empty means never.
    requires_receipt_above = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True
    )
    # Informational: shown as a warning on a claim, never a block (DR-38 spirit).
    daily_limit = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    monthly_limit = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)

    class Meta:
        ordering = ("name", "id")
        constraints = [
            models.UniqueConstraint(Lower("name"), name="uniq_expensecategory_name"),
            models.UniqueConstraint(Lower("code"), name="uniq_expensecategory_code"),
        ]

    def __str__(self) -> str:
        return self.name


class ExpenseClaim(BaseModel):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        SUBMITTED = "submitted", "Waiting for approval"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"
        CANCELLED = "cancelled", "Cancelled"
        REIMBURSED = "reimbursed", "Reimbursed"

    # EXP-YYYY-NNNNN, given when the claim is submitted (blank for a draft).
    number = models.CharField(max_length=16, blank=True, default="")
    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="expense_claims"
    )
    title = models.CharField(max_length=200)
    notes = models.TextField(max_length=2000, blank=True, default="")
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.DRAFT)
    total = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    # Part of the total settled against an advance (nothing is paid out for it).
    netted_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    currency = models.CharField(max_length=3, blank=True, default="")
    # Where the claimant worked when the claim was submitted.
    department = models.ForeignKey(
        "organization.Department", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    branch = models.ForeignKey(
        "organization.Branch", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    approval_request_id = models.UUIDField(null=True, blank=True)
    submitted_at = models.DateTimeField(null=True, blank=True)
    approved_at = models.DateTimeField(null=True, blank=True)
    reimbursed_at = models.DateTimeField(null=True, blank=True)
    # DR-38: a claim that would take a budget over its allocation is flagged, never blocked.
    over_budget = models.BooleanField(default=False, db_default=False)
    over_budget_detail = models.JSONField(default=list, db_default=[], blank=True)
    # The rejected claim this one replaces (BR-65).
    resubmission_of = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.PROTECT, related_name="resubmissions"
    )
    created_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [
            models.Index(fields=["employee", "status"], name="idx_expenseclaim_employee"),
            models.Index(fields=["status", "submitted_at"], name="idx_expenseclaim_status"),
            models.Index(fields=["department", "status"], name="idx_expenseclaim_department"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(
                    status__in=[
                        "draft",
                        "submitted",
                        "approved",
                        "rejected",
                        "cancelled",
                        "reimbursed",
                    ]
                ),
                name="chk_expenseclaim_status",
            ),
            models.UniqueConstraint(
                fields=["number"], condition=~models.Q(number=""), name="uniq_expenseclaim_number"
            ),
            models.CheckConstraint(
                condition=models.Q(total__gte=0)
                & models.Q(netted_amount__gte=0)
                & models.Q(netted_amount__lte=models.F("total")),
                name="chk_expenseclaim_amounts",
            ),
        ]


class ExpenseItem(BaseModel):
    """One expense of a claim. A receipt is a file of purpose ``finance.receipt`` linked to the
    item (owner type ``finance.expense_item``)."""

    claim = models.ForeignKey(ExpenseClaim, on_delete=models.CASCADE, related_name="items")
    position = models.PositiveSmallIntegerField(default=0)
    date = models.DateField()
    category = models.ForeignKey(ExpenseCategory, on_delete=models.PROTECT, related_name="items")
    description = models.CharField(max_length=300)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    # The budget the claimant had in mind. Informational: what counts against a budget is decided
    # by the claim's department and the item's date.
    budget = models.ForeignKey(
        "finance.Budget", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ("position", "date", "id")
        indexes = [models.Index(fields=["category", "date"], name="idx_expenseitem_category")]
        constraints = [
            models.CheckConstraint(condition=models.Q(amount__gt=0), name="chk_expenseitem_amount")
        ]


# --- reimbursements ---------------------------------------------------------------------------


class Reimbursement(BaseModel):
    """A payment of one or more approved claims. Never edited or deleted."""

    paid_on = models.DateField()
    # ``settlement`` is written by the system when advances cover a claim in full.
    method = models.CharField(max_length=12)
    reference = models.CharField(max_length=100, blank=True, default="")
    note = models.CharField(max_length=500, blank=True, default="")
    total = models.DecimalField(max_digits=14, decimal_places=2)
    currency = models.CharField(max_length=3, blank=True, default="")
    paid_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ("-paid_on", "-created_at", "-id")
        constraints = [
            models.CheckConstraint(
                condition=models.Q(method__in=["cash", "bank", "mobile", "settlement"]),
                name="chk_reimbursement_method",
            )
        ]


class ReimbursementLine(BaseModel):
    reimbursement = models.ForeignKey(Reimbursement, on_delete=models.PROTECT, related_name="lines")
    # One payment per claim, ever: a second one fails on this constraint (no double payment).
    claim = models.ForeignKey(
        ExpenseClaim, on_delete=models.PROTECT, related_name="reimbursement_lines"
    )
    amount = models.DecimalField(max_digits=14, decimal_places=2)

    class Meta:
        ordering = ("created_at", "id")
        constraints = [
            models.UniqueConstraint(fields=["claim"], name="uniq_reimbursementline_claim"),
            models.CheckConstraint(
                condition=models.Q(amount__gte=0), name="chk_reimbursementline_amount"
            ),
        ]


# --- budgets ----------------------------------------------------------------------------------


class Budget(BaseModel):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        ACTIVE = "active", "Active"
        CLOSED = "closed", "Closed"

    name = models.CharField(max_length=150)
    department = models.ForeignKey(
        "organization.Department", on_delete=models.PROTECT, related_name="+"
    )
    # Who is told when a line reaches its thresholds (the department head when empty).
    owner = models.ForeignKey(
        "people.Employee", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    currency = models.CharField(max_length=3, blank=True, default="")
    start_date = models.DateField()
    end_date = models.DateField()
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.DRAFT)
    created_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ("-start_date", "name", "id")
        indexes = [models.Index(fields=["department", "status"], name="idx_budget_department")]
        constraints = [
            models.UniqueConstraint(Lower("name"), "department", name="uniq_budget_name"),
            models.CheckConstraint(
                condition=models.Q(end_date__gte=models.F("start_date")), name="chk_budget_period"
            ),
            models.CheckConstraint(
                condition=models.Q(status__in=["draft", "active", "closed"]),
                name="chk_budget_status",
            ),
        ]


class BudgetLine(BaseModel):
    """An allocation for one expense category, or for everything the department spends (no
    category)."""

    budget = models.ForeignKey(Budget, on_delete=models.CASCADE, related_name="lines")
    category = models.ForeignKey(
        ExpenseCategory, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    allocated = models.DecimalField(max_digits=14, decimal_places=2)

    class Meta:
        ordering = ("category__name", "id")
        constraints = [
            models.UniqueConstraint(
                fields=["budget", "category"],
                condition=models.Q(category__isnull=False),
                name="uniq_budgetline_category",
            ),
            models.UniqueConstraint(
                fields=["budget"],
                condition=models.Q(category__isnull=True),
                name="uniq_budgetline_overall",
            ),
            models.CheckConstraint(condition=models.Q(allocated__gte=0), name="chk_budgetline"),
        ]


class BudgetRevision(BaseModel):
    """A change of an allocation, with who and why. Never edited or deleted. ``previous_amount``
    is empty for a new line and ``new_amount`` for a removed one."""

    budget = models.ForeignKey(Budget, on_delete=models.PROTECT, related_name="revisions")
    category = models.ForeignKey(
        ExpenseCategory, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    previous_amount = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    new_amount = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    reason = models.CharField(max_length=300, blank=True, default="")
    by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ("created_at", "id")


class BudgetAlert(BaseModel):
    """Remembers that a line was reported at a threshold, so the owner is told once per crossing."""

    line = models.ForeignKey(BudgetLine, on_delete=models.CASCADE, related_name="alerts")
    threshold = models.PositiveSmallIntegerField()

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["line", "threshold"], name="uniq_budgetalert")
        ]


# --- advances ---------------------------------------------------------------------------------


class Advance(BaseModel):
    class Status(models.TextChoices):
        REQUESTED = "requested", "Waiting for approval"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"
        PAID = "paid", "Paid"
        PARTLY_REPAID = "partly_repaid", "Partly repaid"
        SETTLED = "settled", "Settled"
        CANCELLED = "cancelled", "Cancelled"

    number = models.CharField(max_length=16, blank=True, default="")
    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="advances"
    )
    purpose = models.CharField(max_length=300)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    currency = models.CharField(max_length=3, blank=True, default="")
    requested_on = models.DateField()
    expected_settlement_on = models.DateField()
    status = models.CharField(max_length=14, choices=Status.choices, default=Status.REQUESTED)
    department = models.ForeignKey(
        "organization.Department", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    branch = models.ForeignKey(
        "organization.Branch", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    approval_request_id = models.UUIDField(null=True, blank=True)
    approved_at = models.DateTimeField(null=True, blank=True)
    paid_on = models.DateField(null=True, blank=True)
    paid_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    method = models.CharField(max_length=12, blank=True, default="")
    reference = models.CharField(max_length=100, blank=True, default="")
    settled_at = models.DateTimeField(null=True, blank=True)
    # Overdue reminders: at most four, a week apart.
    reminders_sent = models.PositiveSmallIntegerField(default=0, db_default=0)
    last_reminded_at = models.DateTimeField(null=True, blank=True)
    resubmission_of = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.PROTECT, related_name="resubmissions"
    )
    created_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [
            models.Index(fields=["employee", "status"], name="idx_advance_employee"),
            models.Index(fields=["status", "expected_settlement_on"], name="idx_advance_status"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(
                    status__in=[
                        "requested",
                        "approved",
                        "rejected",
                        "paid",
                        "partly_repaid",
                        "settled",
                        "cancelled",
                    ]
                ),
                name="chk_advance_status",
            ),
            models.UniqueConstraint(
                fields=["number"], condition=~models.Q(number=""), name="uniq_advance_number"
            ),
            models.CheckConstraint(condition=models.Q(amount__gt=0), name="chk_advance_amount"),
        ]


class AdvanceRepayment(BaseModel):
    """Money given back, or an advance settled against an approved claim (``claim`` is set).
    Never edited or deleted."""

    advance = models.ForeignKey(Advance, on_delete=models.PROTECT, related_name="repayments")
    date = models.DateField()
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    method = models.CharField(max_length=12)
    note = models.CharField(max_length=300, blank=True, default="")
    claim = models.ForeignKey(
        ExpenseClaim, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    recorded_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ("date", "created_at", "id")
        constraints = [
            models.CheckConstraint(condition=models.Q(amount__gt=0), name="chk_repayment_amount"),
            models.CheckConstraint(
                condition=models.Q(method__in=["cash", "bank", "mobile", "claim"]),
                name="chk_repayment_method",
            ),
        ]
