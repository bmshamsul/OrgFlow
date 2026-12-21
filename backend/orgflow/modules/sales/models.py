"""Customers and vendors, the catalogue, quotations, invoices and payments. Private: other modules
use ``orgflow.modules.sales.interface``.

Money is ``Decimal(14, 2)``. A document carries its own currency (the organization's base currency
unless another ISO currency is chosen); nothing here converts currencies. An issued invoice cannot
be changed except for its payment state (migration 0002 enforces this in the database too).
"""

from django.db import models
from django.db.models.functions import Lower

from orgflow.common.models import BaseModel

METHODS = ("cash", "bank", "cheque", "mobile", "card", "other")
DISCOUNT_TYPES = ("percent", "amount")
QUOTATION_STATUSES = (
    "draft",
    "sent",
    "accepted",
    "declined",
    "expired",
    "cancelled",
    "converted",
)
INVOICE_STATUSES = ("draft", "issued", "partly_paid", "paid", "void")


class SalesSettings(BaseModel):
    """One row: number formats, defaults and the company details printed on PDFs."""

    key = models.CharField(max_length=20, unique=True, default="default")
    quotation_prefix = models.CharField(max_length=10, default="QUO")
    invoice_prefix = models.CharField(max_length=10, default="INV")
    number_width = models.PositiveSmallIntegerField(default=5)
    default_valid_days = models.PositiveSmallIntegerField(default=30)
    default_payment_terms_days = models.PositiveSmallIntegerField(default=30)
    quotation_terms = models.TextField(max_length=2000, blank=True, default="")
    invoice_terms = models.TextField(max_length=2000, blank=True, default="")
    company_name = models.CharField(max_length=200, blank=True, default="")
    company_address = models.TextField(max_length=500, blank=True, default="")
    company_tax_id = models.CharField(max_length=60, blank=True, default="")
    company_email = models.CharField(max_length=254, blank=True, default="")
    company_phone = models.CharField(max_length=40, blank=True, default="")
    footer = models.CharField(max_length=300, blank=True, default="")


class NumberCounter(BaseModel):
    """The last number given for one kind of record in a year (year 0: records without a year).
    Changed only under an advisory lock, so numbers are sequential and never reused."""

    kind = models.CharField(max_length=3)
    year = models.PositiveSmallIntegerField()
    last = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["kind", "year"], name="uniq_sales_counter")]


class History(BaseModel):
    """What happened to a quotation or an invoice, in order (append-only)."""

    subject_type = models.CharField(max_length=20)
    subject_id = models.UUIDField()
    from_status = models.CharField(max_length=20, blank=True, default="")
    to_status = models.CharField(max_length=20)
    by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    note = models.CharField(max_length=500, blank=True, default="")

    class Meta:
        ordering = ("created_at", "id")
        indexes = [models.Index(fields=["subject_type", "subject_id"], name="idx_sales_history")]


# --- catalogue --------------------------------------------------------------------------------


class TaxRate(BaseModel):
    name = models.CharField(max_length=60)
    percent = models.DecimalField(max_digits=5, decimal_places=2)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("name", "id")
        constraints = [
            models.UniqueConstraint(Lower("name"), name="uniq_salestaxrate_name"),
            models.CheckConstraint(
                condition=models.Q(percent__gte=0, percent__lte=100),
                name="chk_salestaxrate_percent",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.name} ({self.percent}%)"


class Item(BaseModel):
    class Kind(models.TextChoices):
        PRODUCT = "product", "Product"
        SERVICE = "service", "Service"

    code = models.CharField(max_length=20)
    name = models.CharField(max_length=200)
    description = models.CharField(max_length=500, blank=True, default="")
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.SERVICE)
    unit = models.CharField(max_length=20, default="pcs")
    unit_price = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    default_tax = models.ForeignKey(
        TaxRate, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("name", "id")
        constraints = [
            models.UniqueConstraint(Lower("code"), name="uniq_salesitem_code"),
            models.CheckConstraint(
                condition=models.Q(kind__in=["product", "service"]), name="chk_salesitem_kind"
            ),
        ]


# --- parties ----------------------------------------------------------------------------------


class Party(BaseModel):
    """A customer, a vendor or both (BR-82): one record, two flags."""

    code = models.CharField(max_length=20, unique=True)
    name = models.CharField(max_length=200)
    legal_name = models.CharField(max_length=200, blank=True, default="")
    is_customer = models.BooleanField(default=True)
    is_vendor = models.BooleanField(default=False)
    tax_id = models.CharField(max_length=60, blank=True, default="")
    email = models.EmailField(max_length=254, blank=True, default="")
    phone = models.CharField(max_length=20, blank=True, default="")
    website = models.CharField(max_length=200, blank=True, default="")
    billing_address = models.TextField(max_length=500, blank=True, default="")
    shipping_address = models.TextField(max_length=500, blank=True, default="")
    country = models.CharField(max_length=2, blank=True, default="")
    default_currency = models.CharField(max_length=3, blank=True, default="")
    payment_terms_days = models.PositiveSmallIntegerField(default=30)
    notes = models.TextField(max_length=2000, blank=True, default="")
    is_active = models.BooleanField(default=True)
    created_by = models.ForeignKey(
        "accounts.User", null=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ("name", "id")
        constraints = [
            models.CheckConstraint(
                condition=models.Q(is_customer=True) | models.Q(is_vendor=True),
                name="chk_salesparty_role",
            )
        ]
        indexes = [models.Index(Lower("name"), name="idx_salesparty_name")]

    def __str__(self) -> str:
        return self.name


class PartyContact(BaseModel):
    party = models.ForeignKey(Party, on_delete=models.CASCADE, related_name="contacts")
    name = models.CharField(max_length=150)
    title = models.CharField(max_length=100, blank=True, default="")
    email = models.EmailField(max_length=254, blank=True, default="")
    phone = models.CharField(max_length=20, blank=True, default="")
    is_primary = models.BooleanField(default=False)

    class Meta:
        ordering = ("-is_primary", "name", "id")
        constraints = [
            models.UniqueConstraint(
                fields=["party"],
                condition=models.Q(is_primary=True),
                name="uniq_salescontact_primary",
            )
        ]


class PartyNote(BaseModel):
    """A note on a customer or vendor (append-only)."""

    party = models.ForeignKey(Party, on_delete=models.CASCADE, related_name="party_notes")
    body = models.TextField(max_length=2000)
    author = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ("-created_at", "-id")


# --- documents --------------------------------------------------------------------------------


class Document(BaseModel):
    """What a quotation and an invoice share."""

    party = models.ForeignKey(Party, on_delete=models.PROTECT, related_name="+")
    contact = models.ForeignKey(
        PartyContact, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    currency = models.CharField(max_length=3)
    # The salesperson; the document belongs to where they worked when it was made or last changed
    # while still a draft (scopes reach documents through these three).
    owner = models.ForeignKey("people.Employee", on_delete=models.PROTECT, related_name="+")
    department = models.ForeignKey(
        "organization.Department", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    branch = models.ForeignKey(
        "organization.Branch", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    notes = models.TextField(max_length=2000, blank=True, default="")
    terms = models.TextField(max_length=2000, blank=True, default="")
    # A discount on the whole document, after the line discounts.
    discount_type = models.CharField(max_length=7, default="amount")
    discount_value = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    subtotal = models.DecimalField(max_digits=14, decimal_places=2, default=0)  # before discounts
    discount_total = models.DecimalField(max_digits=14, decimal_places=2, default=0)  # all of them
    document_discount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    tax_total = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    total = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    created_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")

    class Meta:
        abstract = True


class Quotation(Document):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        SENT = "sent", "Sent"
        ACCEPTED = "accepted", "Accepted"
        DECLINED = "declined", "Declined"
        EXPIRED = "expired", "Expired"
        CANCELLED = "cancelled", "Cancelled"
        CONVERTED = "converted", "Converted to an invoice"

    # QUO-YYYY-NNNNN (the format is a setting), given when the quotation is made and never reused.
    number = models.CharField(max_length=40, unique=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    issue_date = models.DateField()
    valid_until = models.DateField()
    revision_of = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.PROTECT, related_name="revisions"
    )

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [
            models.Index(fields=["status", "valid_until"], name="idx_salesquote_expiry"),
            models.Index(fields=["party", "status"], name="idx_salesquote_party"),
            models.Index(fields=["owner", "status"], name="idx_salesquote_owner"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(status__in=list(QUOTATION_STATUSES)),
                name="chk_salesquote_status",
            ),
            models.CheckConstraint(
                condition=models.Q(valid_until__gte=models.F("issue_date")),
                name="chk_salesquote_validity",
            ),
        ]


class Invoice(Document):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        ISSUED = "issued", "Issued"
        PARTLY_PAID = "partly_paid", "Partly paid"
        PAID = "paid", "Paid"
        VOID = "void", "Void"

    # Given when the invoice is issued (blank for a draft); a voided invoice keeps its number.
    number = models.CharField(max_length=40, blank=True, default="")
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.DRAFT)
    payment_terms_days = models.PositiveSmallIntegerField(default=30)
    issue_date = models.DateField(null=True, blank=True)
    due_date = models.DateField(null=True, blank=True)
    source_quotation = models.OneToOneField(
        Quotation, null=True, blank=True, on_delete=models.PROTECT, related_name="invoice"
    )
    # What the payments add up to (payments and reversals together), kept in step under a row lock.
    paid_total = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    issued_at = models.DateTimeField(null=True, blank=True)
    issued_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    voided_at = models.DateTimeField(null=True, blank=True)
    voided_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    void_reason = models.CharField(max_length=500, blank=True, default="")
    # The print design the invoice was issued with: every later print uses it, so a change of the
    # design never alters an issued invoice. Blank for an invoice issued before designs existed
    # (it then uses the first design) and for a draft.
    print_design_version = models.UUIDField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [
            models.Index(fields=["status", "due_date"], name="idx_salesinv_due"),
            models.Index(fields=["party", "status"], name="idx_salesinv_party"),
            models.Index(fields=["owner", "status"], name="idx_salesinv_owner"),
            models.Index(fields=["issue_date"], name="idx_salesinv_issue"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(status__in=list(INVOICE_STATUSES)), name="chk_salesinv_status"
            ),
            models.UniqueConstraint(
                fields=["number"], condition=~models.Q(number=""), name="uniq_salesinv_number"
            ),
            models.CheckConstraint(
                condition=models.Q(status="draft") | ~models.Q(number=""),
                name="chk_salesinv_number_given",
            ),
        ]


class Line(BaseModel):
    """What a quotation line and an invoice line share. All amounts are computed by ``calc``."""

    position = models.PositiveSmallIntegerField()
    item = models.ForeignKey(
        Item, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    description = models.CharField(max_length=300)
    quantity = models.DecimalField(max_digits=12, decimal_places=3)
    unit = models.CharField(max_length=20, blank=True, default="")
    unit_price = models.DecimalField(max_digits=14, decimal_places=2)
    discount_type = models.CharField(max_length=7, default="amount")
    discount_value = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    tax_rate = models.ForeignKey(
        TaxRate, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    # What the tax rate was when the line was saved (a later change of the rate leaves it alone).
    tax_name = models.CharField(max_length=60, blank=True, default="")
    tax_percent = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    gross = models.DecimalField(max_digits=14, decimal_places=2, default=0)  # qty x unit price
    discount_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    net = models.DecimalField(max_digits=14, decimal_places=2, default=0)  # gross - line discount
    document_discount_share = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    tax_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    total = models.DecimalField(max_digits=14, decimal_places=2, default=0)

    class Meta:
        abstract = True
        ordering = ("position", "id")


class QuotationLine(Line):
    quotation = models.ForeignKey(Quotation, on_delete=models.CASCADE, related_name="lines")


class InvoiceLine(Line):
    invoice = models.ForeignKey(Invoice, on_delete=models.CASCADE, related_name="lines")


class InvoicePayment(BaseModel):
    """A payment (positive) or the reversal of one (negative). Append-only: a mistake is undone by a
    reversal entry, never by an edit or a delete."""

    invoice = models.ForeignKey(Invoice, on_delete=models.PROTECT, related_name="payments")
    paid_on = models.DateField()
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    method = models.CharField(max_length=10)
    reference = models.CharField(max_length=100, blank=True, default="")
    note = models.CharField(max_length=500, blank=True, default="")
    reverses = models.OneToOneField(
        "self", null=True, blank=True, on_delete=models.PROTECT, related_name="reversal"
    )
    recorded_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ("paid_on", "created_at", "id")
        constraints = [
            models.CheckConstraint(
                condition=(models.Q(amount__gt=0, reverses__isnull=True))
                | models.Q(amount__lt=0, reverses__isnull=False),
                name="chk_salespayment_sign",
            ),
            models.CheckConstraint(
                condition=models.Q(method__in=list(METHODS)), name="chk_salespayment_method"
            ),
        ]
