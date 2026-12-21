"""Invoices and payments (SAL-06..09). A draft has no number. Issuing gives it the next number,
its dates and freezes it (BR-80, BR-81): afterwards only its payments change, and a mistake is put
right by voiding it and issuing a new one. Payments are never edited or deleted; a wrong payment is
undone by a reversing entry."""

import datetime as dt
from collections.abc import Mapping
from decimal import Decimal
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction

from orgflow.common import clock
from orgflow.common.errors import NotFound, StateInvalid, ValidationFailed
from orgflow.modules.audit.interface import record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.printing import interface as printing
from orgflow.modules.sales import (
    attachments,
    base,
    config,
    documents,
    policies,
    quotations,
    selectors,
)
from orgflow.modules.sales.models import METHODS, Invoice, InvoiceLine, InvoicePayment

Status = Invoice.Status
ZERO = Decimal("0.00")
AUDIT_FIELDS = (
    "number",
    "status",
    "party_id",
    "contact_id",
    "owner_id",
    "department_id",
    "branch_id",
    "currency",
    "payment_terms_days",
    "issue_date",
    "due_date",
    "notes",
    "terms",
    "discount_type",
    "discount_value",
    "subtotal",
    "discount_total",
    "tax_total",
    "total",
    "paid_total",
)


def audit_snapshot(i: Invoice) -> dict[str, Any]:
    return {name: getattr(i, name) for name in AUDIT_FIELDS}


def get_invoice(invoice_id: Any) -> Invoice | None:
    try:
        return selectors.invoices(base.today(), lines=True).filter(pk=invoice_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _reload(invoice_id: Any) -> Invoice:
    found = get_invoice(invoice_id)
    if found is None:
        raise NotFound("Invoice not found.")
    return found


def _locked(invoice_id: Any, user: Any, *codes: str) -> Invoice:
    """The invoice, locked, when one of ``codes`` reaches it (else not found)."""
    try:
        found = Invoice.objects.select_for_update().get(pk=invoice_id)
    except (Invoice.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Invoice not found.") from None
    if not policies.reaches(user, codes, found):
        raise NotFound("Invoice not found.")
    return found


def _need(i: Invoice, *allowed: str) -> None:
    if i.status not in allowed:
        word = i.get_status_display().lower()
        article = "An" if word[0] in "aeiou" else "A"
        raise StateInvalid(f"{article} {word} invoice cannot do this.")


def balance_of(i: Invoice) -> Decimal:
    return i.total - i.paid_total


def _fill(
    i: Invoice, data: Mapping[str, Any], user: Any, *, creating: bool
) -> list[dict[str, Any]] | None:
    documents.check_unknown(data, {"payment_terms_days"})
    settings = config.get_settings()
    if creating or "party_id" in data:
        i.party = documents.resolve_party(
            data.get("party_id"), current=None if creating else i.party
        )
        if not creating and "contact_id" not in data:
            i.contact = None if i.contact and i.contact.party_id != i.party.pk else i.contact
        if creating and "payment_terms_days" not in data:
            i.payment_terms_days = i.party.payment_terms_days
        elif not creating and "payment_terms_days" not in data and "party_id" in data:
            i.payment_terms_days = i.party.payment_terms_days
    if creating or "contact_id" in data:
        i.contact = documents.resolve_contact(data.get("contact_id"), i.party)
    if creating or "owner_id" in data:
        current = None if creating else i.owner
        i.owner = documents.resolve_owner(
            user, data.get("owner_id"), policies.INVOICE_MANAGE, current=current
        )
        i.department_id, i.branch_id = documents.placement(i.owner)
    if creating or "currency" in data:
        i.currency = documents.document_currency(data.get("currency"), i.party)
    if "payment_terms_days" in data:
        i.payment_terms_days = int(
            base.decimal(
                data["payment_terms_days"], "payment_terms_days", places=0, maximum=Decimal("365")
            )
        )
    if "notes" in data:
        i.notes = base.text(data, "notes", limit=2000)
    if "terms" in data:
        i.terms = base.text(data, "terms", limit=2000)
    elif creating:
        i.terms = settings.invoice_terms
    if creating or "lines" in data:
        return documents.parse_lines(
            data.get("lines"),
            keep_items=frozenset()
            if creating
            else frozenset(x.item_id for x in i.lines.all() if x.item_id),
            keep_taxes=frozenset()
            if creating
            else frozenset(x.tax_rate_id for x in i.lines.all() if x.tax_rate_id),
        )
    return None


def _price(i: Invoice, data: Mapping[str, Any], inputs: list[dict[str, Any]] | None) -> None:
    kind, value = (
        documents.discount_fields(data, (i.discount_type, Decimal(i.discount_value)))
        if "discount_type" in data or "discount_value" in data
        else (i.discount_type, Decimal(i.discount_value))
    )
    if inputs is None:
        inputs = documents.inputs_of(list(i.lines.all()))
    totals = documents.totals_of(inputs, kind, value)
    documents.apply_totals(i, totals, kind, value)
    i.save()
    documents.replace_lines(InvoiceLine, "invoice", i, inputs, totals)


def _history(i: Invoice, to: str, user: Any, was: str = "", note: str = "") -> None:
    base.record_history(base.INVOICE, i.pk, to, was=was, by=user, note=note)


@requires_module(base.MODULE, base.INVOICES)
@transaction.atomic
def create_invoice(data: Mapping[str, Any], *, user: Any) -> Invoice:
    i = Invoice(created_by=user, status=Status.DRAFT)
    inputs = _fill(i, data, user, creating=True)
    _price(i, data, inputs)
    _history(i, Status.DRAFT, user)
    record(
        module=base.MODULE,
        action="invoice.create",
        entity_type="invoice",
        entity_id=i.pk,
        actor=base.actor_of(user),
        after=audit_snapshot(i),
    )
    return _reload(i.pk)


@requires_module(base.MODULE, base.INVOICES)
@transaction.atomic
def update_invoice(invoice_id: Any, data: Mapping[str, Any], *, user: Any) -> Invoice:
    i = _locked(invoice_id, user, policies.INVOICE_MANAGE)
    _need(i, Status.DRAFT)
    before = audit_snapshot(i)
    inputs = _fill(i, data, user, creating=False)
    _price(i, data, inputs)
    record(
        module=base.MODULE,
        action="invoice.update",
        entity_type="invoice",
        entity_id=i.pk,
        actor=base.actor_of(user),
        before=before,
        after=audit_snapshot(i),
    )
    return _reload(i.pk)


@requires_module(base.MODULE, base.INVOICES)
@transaction.atomic
def delete_draft(invoice_id: Any, *, user: Any) -> None:
    """A draft has no number, so deleting it leaves no gap."""
    i = _locked(invoice_id, user, policies.INVOICE_MANAGE)
    _need(i, Status.DRAFT)
    before, pk, source = audit_snapshot(i), i.pk, i.source_quotation
    for linked in attachments.listing(policies.INVOICE_OWNER, pk):
        attachments.detach(policies.INVOICE_OWNER, pk, linked.pk, user=user)
    i.lines.all().delete()
    i.delete()
    if source is not None:
        locked = type(source).objects.select_for_update().get(pk=source.pk)
        quotations.reopen_after_draft_deleted(locked, user)
    record(
        module=base.MODULE,
        action="invoice.delete",
        entity_type="invoice",
        entity_id=pk,
        actor=base.actor_of(user),
        before=before,
    )


@requires_module(base.MODULE, base.INVOICES)
@transaction.atomic
def copy_invoice(invoice_id: Any, *, user: Any) -> Invoice:
    """A new draft with the content of an invoice (to replace a voided one, or to repeat a sale)."""
    old = _locked(invoice_id, user, *policies.INVOICE_READ)
    if not policies.may_manage_invoice(user, old):
        raise NotFound("Invoice not found.")
    if not old.party.is_active:
        raise base.fail("", "PARTY_INACTIVE", "This customer is no longer active.")
    fresh = Invoice(
        created_by=user,
        status=Status.DRAFT,
        party=old.party,
        contact=old.contact,
        owner=old.owner,
        department_id=old.department_id,
        branch_id=old.branch_id,
        currency=old.currency,
        payment_terms_days=old.payment_terms_days,
        notes=old.notes,
        terms=old.terms,
    )
    inputs = documents.inputs_of(list(old.lines.all()))
    totals = documents.totals_of(inputs, old.discount_type, old.discount_value)
    documents.apply_totals(fresh, totals, old.discount_type, old.discount_value)
    fresh.save()
    documents.replace_lines(InvoiceLine, "invoice", fresh, inputs, totals)
    _history(fresh, Status.DRAFT, user, note=f"Copy of {old.number or 'a draft'}")
    record(
        module=base.MODULE,
        action="invoice.copy",
        entity_type="invoice",
        entity_id=fresh.pk,
        actor=base.actor_of(user),
        after=audit_snapshot(fresh),
        context={"copy_of": old.number or str(old.pk)},
    )
    return _reload(fresh.pk)


@requires_module(base.MODULE, base.INVOICES)
@transaction.atomic
def create_from_quotation(quotation_id: Any, *, user: Any) -> Invoice:
    """Convert an accepted quotation into a draft invoice (SAL-06)."""
    from orgflow.modules.sales.models import Quotation

    try:
        q = Quotation.objects.select_for_update().get(pk=quotation_id)
    except (Quotation.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Quotation not found.") from None
    if not policies.may_manage_quotation(user, q):
        raise NotFound("Quotation not found.")
    if q.status != Quotation.Status.ACCEPTED:
        raise StateInvalid("Only an accepted quotation can become an invoice.")
    if not q.party.is_active:
        raise base.fail("", "PARTY_INACTIVE", "This customer is no longer active.")
    owner = documents.resolve_owner(user, q.owner_id, policies.INVOICE_MANAGE, current=None)
    invoice = Invoice(
        created_by=user,
        status=Status.DRAFT,
        party=q.party,
        contact=q.contact,
        owner=owner,
        department_id=owner.department_id,
        branch_id=owner.branch_id,
        currency=q.currency,
        payment_terms_days=q.party.payment_terms_days,
        notes=q.notes,
        terms=config.get_settings().invoice_terms,
        source_quotation=q,
    )
    inputs = documents.inputs_of(list(q.lines.all()))
    totals = documents.totals_of(inputs, q.discount_type, q.discount_value)
    documents.apply_totals(invoice, totals, q.discount_type, q.discount_value)
    invoice.save()
    documents.replace_lines(InvoiceLine, "invoice", invoice, inputs, totals)
    _history(invoice, Status.DRAFT, user, note=f"From quotation {q.number}")
    record(
        module=base.MODULE,
        action="invoice.create",
        entity_type="invoice",
        entity_id=invoice.pk,
        actor=base.actor_of(user),
        after=audit_snapshot(invoice),
        context={"source_quotation": q.number},
    )
    quotations.mark_converted(q.pk, str(invoice.pk), user=user)
    return _reload(invoice.pk)


def _next_number(year: int) -> str:
    settings = config.get_settings()
    return base.formatted(
        settings.invoice_prefix, year, base.next_sequence("INV", year), settings.number_width
    )


@requires_module(base.MODULE, base.INVOICES)
@transaction.atomic
def issue(invoice_id: Any, *, user: Any) -> Invoice:
    i = _locked(invoice_id, user, policies.INVOICE_ISSUE)
    _need(i, Status.DRAFT)
    if i.total <= 0:
        raise base.fail("lines", "INVALID", "An invoice needs a total above zero.")
    if not i.lines.exists():
        raise base.fail("lines", "REQUIRED", "Add at least one line.")
    today = base.today()
    before = audit_snapshot(i)
    i.number = _next_number(today.year)
    i.issue_date = today
    i.due_date = today + dt.timedelta(days=i.payment_terms_days)
    i.status = Status.ISSUED
    i.issued_at, i.issued_by = clock.now(), user
    i.print_design_version = printing.current_version()
    i.save()
    _history(i, Status.ISSUED, user, was=Status.DRAFT, note=i.number)
    record(
        module=base.MODULE,
        action="invoice.issue",
        entity_type="invoice",
        entity_id=i.pk,
        actor=base.actor_of(user),
        before=before,
        after=audit_snapshot(i),
    )
    return _reload(i.pk)


@requires_module(base.MODULE, base.INVOICES)
@transaction.atomic
def void(invoice_id: Any, data: Mapping[str, Any], *, user: Any) -> Invoice:
    """The invoice keeps its number. Payments must be reversed first, so no money is left on a
    void invoice."""
    i = _locked(invoice_id, user, policies.INVOICE_VOID)
    if i.status == Status.DRAFT:
        raise StateInvalid("A draft has no number. Delete it instead.")
    _need(i, Status.ISSUED, Status.PARTLY_PAID, Status.PAID)
    reason = base.text(data, "reason", limit=500, required=True, label="A reason")
    if i.paid_total != ZERO:
        raise StateInvalid("This invoice has payments. Reverse them before voiding it.")
    was, before = i.status, audit_snapshot(i)
    i.status = Status.VOID
    i.voided_at, i.voided_by, i.void_reason = clock.now(), user, reason
    i.save()
    _history(i, Status.VOID, user, was=was, note=reason)
    record(
        module=base.MODULE,
        action="invoice.void",
        entity_type="invoice",
        entity_id=i.pk,
        actor=base.actor_of(user),
        before=before,
        after={**audit_snapshot(i), "void_reason": reason},
    )
    return _reload(i.pk)


# --- payments ---------------------------------------------------------------------------------


def _settle(i: Invoice) -> str:
    """The status an invoice with these payments has."""
    if i.paid_total >= i.total:
        return Status.PAID
    return Status.PARTLY_PAID if i.paid_total > 0 else Status.ISSUED


def _after_payment(i: Invoice, user: Any) -> None:
    was = i.status
    i.status = _settle(i)
    i.save()
    if i.status != was:
        _history(i, i.status, user, was=was)


@requires_module(base.MODULE, base.INVOICES)
@transaction.atomic
def record_payment(invoice_id: Any, data: Mapping[str, Any], *, user: Any) -> InvoicePayment:
    i = _locked(invoice_id, user, policies.PAYMENT_RECORD)
    unknown = sorted(set(data) - {"paid_on", "amount", "method", "reference", "note"})
    if unknown:
        raise base.fail(unknown[0], "UNKNOWN_FIELD", "This field does not exist.")
    if i.status in (Status.DRAFT, Status.VOID):
        raise StateInvalid(f"A {i.get_status_display().lower()} invoice takes no payments.")
    if i.status == Status.PAID:
        raise StateInvalid("This invoice is paid in full.")
    amount = base.decimal(data.get("amount"), "amount", above_zero=True)
    method = data.get("method")
    if method not in METHODS:
        raise base.fail("method", "INVALID", "Choose " + ", ".join(METHODS) + ".")
    paid_on = base.date_of(data.get("paid_on") or base.today().isoformat(), "paid_on")
    if paid_on > base.today():
        raise base.fail("paid_on", "INVALID", "The payment date cannot be in the future.")
    if i.issue_date is not None and paid_on < i.issue_date:
        raise base.fail("paid_on", "INVALID", "The payment date cannot be before the invoice date.")
    owed = balance_of(i)
    if amount > owed:
        raise ValidationFailed(
            details=[
                base.error(
                    "amount", "OVERPAYMENT", f"The amount is more than is still owed ({owed:,.2f})."
                )
            ]
        )
    made = InvoicePayment.objects.create(
        invoice=i,
        paid_on=paid_on,
        amount=amount,
        method=method,
        reference=base.text(data, "reference", limit=100),
        note=base.text(data, "note", limit=500),
        recorded_by=user,
    )
    i.paid_total += amount
    _after_payment(i, user)
    record(
        module=base.MODULE,
        action="invoice_payment.record",
        entity_type="invoice",
        entity_id=i.pk,
        actor=base.actor_of(user),
        after={
            "payment_id": made.pk,
            "amount": amount,
            "method": method,
            "paid_on": paid_on,
            "status": i.status,
            "paid_total": i.paid_total,
        },
        context={"number": i.number},
    )
    return made


@requires_module(base.MODULE, base.INVOICES)
@transaction.atomic
def reverse_payment(
    invoice_id: Any, payment_id: Any, data: Mapping[str, Any], *, user: Any
) -> InvoicePayment:
    """Undo a payment with a reversing entry (the payment itself is never changed)."""
    i = _locked(invoice_id, user, policies.PAYMENT_RECORD)
    unknown = sorted(set(data) - {"reason"})
    if unknown:
        raise base.fail(unknown[0], "UNKNOWN_FIELD", "This field does not exist.")
    try:
        # The invoice row is locked by _locked(); the runtime role has no UPDATE right on payments,
        # which SELECT ... FOR UPDATE would need.
        payment = InvoicePayment.objects.get(pk=payment_id, invoice=i)
    except (InvoicePayment.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Payment not found.") from None
    if i.status == Status.VOID:
        raise StateInvalid("A void invoice cannot change.")
    if payment.amount <= 0:
        raise StateInvalid("A reversal cannot be reversed.")
    if InvoicePayment.objects.filter(reverses=payment).exists():
        raise StateInvalid("This payment was already reversed.")
    reason = base.text(data, "reason", limit=480, required=True, label="A reason")
    made = InvoicePayment.objects.create(
        invoice=i,
        paid_on=base.today(),
        amount=-payment.amount,
        method=payment.method,
        reference=payment.reference,
        note=f"Reversal: {reason}"[:500],
        reverses=payment,
        recorded_by=user,
    )
    i.paid_total -= payment.amount
    _after_payment(i, user)
    record(
        module=base.MODULE,
        action="invoice_payment.reverse",
        entity_type="invoice",
        entity_id=i.pk,
        actor=base.actor_of(user),
        after={
            "payment_id": made.pk,
            "reverses": payment.pk,
            "amount": made.amount,
            "reason": reason,
            "status": i.status,
            "paid_total": i.paid_total,
        },
        context={"number": i.number},
    )
    return made
