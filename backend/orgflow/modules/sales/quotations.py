"""Quotations (SAL-01..05): a draft is edited freely; once sent it is fixed, and a change is a new
revision. The number is given when the quotation is made and stays used when it is cancelled
(BR-80). Accepted quotations become invoices."""

import datetime as dt
from collections.abc import Mapping
from decimal import Decimal
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction

from orgflow.common.errors import NotFound, StateInvalid
from orgflow.modules.accounts.interface import active_user_for_employee
from orgflow.modules.audit.interface import record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.notifications.interface import notify
from orgflow.modules.sales import base, config, documents, policies, selectors
from orgflow.modules.sales.models import Quotation, QuotationLine

Status = Quotation.Status
AUDIT_FIELDS = (
    "number",
    "status",
    "party_id",
    "contact_id",
    "owner_id",
    "department_id",
    "branch_id",
    "currency",
    "issue_date",
    "valid_until",
    "notes",
    "terms",
    "discount_type",
    "discount_value",
    "subtotal",
    "discount_total",
    "tax_total",
    "total",
)


def audit_snapshot(q: Quotation) -> dict[str, Any]:
    return {name: getattr(q, name) for name in AUDIT_FIELDS}


def get_quotation(quotation_id: Any) -> Quotation | None:
    try:
        return selectors.quotations(lines=True).filter(pk=quotation_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _locked(quotation_id: Any, user: Any) -> Quotation:
    """The quotation, locked, when the caller may manage it (else not found)."""
    try:
        found = Quotation.objects.select_for_update().get(pk=quotation_id)
    except (Quotation.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Quotation not found.") from None
    if not policies.may_manage_quotation(user, found):
        raise NotFound("Quotation not found.")
    return found


def _reload(quotation_id: Any) -> Quotation:
    found = get_quotation(quotation_id)
    if found is None:
        raise NotFound("Quotation not found.")
    return found


def _need(q: Quotation, *allowed: str) -> None:
    if q.status not in allowed:
        word = q.get_status_display().lower()
        article = "An" if word[0] in "aeiou" else "A"
        raise StateInvalid(f"{article} {word} quotation cannot do this.")


def _next_number(year: int) -> str:
    settings = config.get_settings()
    return base.formatted(
        settings.quotation_prefix,
        year,
        base.next_sequence("QUO", year),
        settings.number_width,
    )


def _fill(
    q: Quotation, data: Mapping[str, Any], user: Any, *, creating: bool
) -> list[dict[str, Any]] | None:
    """Apply the body to the draft; returns the new line inputs when lines were given."""
    documents.check_unknown(data, {"issue_date", "valid_until"})
    settings = config.get_settings()
    if creating or "party_id" in data:
        q.party = documents.resolve_party(
            data.get("party_id"), current=None if creating else q.party
        )
        if not creating and "contact_id" not in data:
            q.contact = None if q.contact and q.contact.party_id != q.party.pk else q.contact
    if creating or "contact_id" in data:
        q.contact = documents.resolve_contact(data.get("contact_id"), q.party)
    if creating or "owner_id" in data:
        current = None if creating else q.owner
        q.owner = documents.resolve_owner(
            user, data.get("owner_id"), policies.QUOTATION_MANAGE, current=current
        )
        q.department_id, q.branch_id = documents.placement(q.owner)
    if creating or "currency" in data:
        q.currency = documents.document_currency(data.get("currency"), q.party)
    if "notes" in data:
        q.notes = base.text(data, "notes", limit=2000)
    if "terms" in data:
        q.terms = base.text(data, "terms", limit=2000)
    elif creating:
        q.terms = settings.quotation_terms
    today = base.today()
    if creating or "issue_date" in data:
        q.issue_date = base.date_of(data.get("issue_date") or today.isoformat(), "issue_date")
    if creating or "valid_until" in data or "issue_date" in data:
        if data.get("valid_until"):
            q.valid_until = base.date_of(data["valid_until"], "valid_until")
        elif creating or not q.valid_until:
            q.valid_until = q.issue_date + dt.timedelta(days=settings.default_valid_days)
    documents.valid_until_after(q.issue_date, q.valid_until)
    inputs = None
    if creating or "lines" in data:
        keep_items = (
            frozenset()
            if creating
            else frozenset(line.item_id for line in q.lines.all() if line.item_id)
        )
        keep_taxes = (
            frozenset()
            if creating
            else frozenset(line.tax_rate_id for line in q.lines.all() if line.tax_rate_id)
        )
        inputs = documents.parse_lines(
            data.get("lines"), keep_items=keep_items, keep_taxes=keep_taxes
        )
    return inputs


def _price(
    q: Quotation, data: Mapping[str, Any], inputs: list[dict[str, Any]] | None
) -> list[dict[str, Any]]:
    kind, value = (
        documents.discount_fields(data, (q.discount_type, Decimal(q.discount_value)))
        if "discount_type" in data or "discount_value" in data
        else (q.discount_type, Decimal(q.discount_value))
    )
    if inputs is None:
        inputs = documents.inputs_of(list(q.lines.all()))
    totals = documents.totals_of(inputs, kind, value)
    documents.apply_totals(q, totals, kind, value)
    q.save()
    documents.replace_lines(QuotationLine, "quotation", q, inputs, totals)
    return inputs


@requires_module(base.MODULE, base.QUOTATIONS)
@transaction.atomic
def create_quotation(data: Mapping[str, Any], *, user: Any) -> Quotation:
    q = Quotation(created_by=user, status=Status.DRAFT)
    inputs = _fill(q, data, user, creating=True)
    q.number = _next_number(base.today().year)
    _price(q, data, inputs)
    base.record_history(base.QUOTATION, q.pk, Status.DRAFT, by=user)
    record(
        module=base.MODULE,
        action="quotation.create",
        entity_type="quotation",
        entity_id=q.pk,
        actor=base.actor_of(user),
        after=audit_snapshot(q),
    )
    return _reload(q.pk)


@requires_module(base.MODULE, base.QUOTATIONS)
@transaction.atomic
def update_quotation(quotation_id: Any, data: Mapping[str, Any], *, user: Any) -> Quotation:
    q = _locked(quotation_id, user)
    _need(q, Status.DRAFT)
    before = audit_snapshot(q)
    inputs = _fill(q, data, user, creating=False)
    _price(q, data, inputs)
    record(
        module=base.MODULE,
        action="quotation.update",
        entity_type="quotation",
        entity_id=q.pk,
        actor=base.actor_of(user),
        before=before,
        after=audit_snapshot(q),
    )
    return _reload(q.pk)


def _move(q: Quotation, to: str, user: Any, action: str, note: str = "") -> None:
    was = q.status
    q.status = to
    q.save(update_fields=["status"])
    base.record_history(base.QUOTATION, q.pk, to, was=was, by=user, note=note)
    record(
        module=base.MODULE,
        action=f"quotation.{action}",
        entity_type="quotation",
        entity_id=q.pk,
        actor=base.actor_of(user),
        before={"status": was},
        after={"status": to},
        context={"number": q.number, **({"note": note} if note else {})},
    )


def _note(data: Mapping[str, Any] | None, *, required: bool = False) -> str:
    return base.text(data or {}, "note", limit=500, required=required, label="A reason")


@requires_module(base.MODULE, base.QUOTATIONS)
@transaction.atomic
def send(quotation_id: Any, *, user: Any) -> Quotation:
    q = _locked(quotation_id, user)
    _need(q, Status.DRAFT)
    if q.valid_until < base.today():
        raise base.fail("valid_until", "INVALID", "Valid until is in the past. Change it first.")
    _move(q, Status.SENT, user, "send")
    return _reload(q.pk)


@requires_module(base.MODULE, base.QUOTATIONS)
@transaction.atomic
def accept(quotation_id: Any, data: Mapping[str, Any] | None = None, *, user: Any) -> Quotation:
    q = _locked(quotation_id, user)
    _need(q, Status.SENT)
    if q.valid_until < base.today():
        raise StateInvalid("This quotation is past its valid until date.")
    _move(q, Status.ACCEPTED, user, "accept", _note(data))
    return _reload(q.pk)


@requires_module(base.MODULE, base.QUOTATIONS)
@transaction.atomic
def decline(quotation_id: Any, data: Mapping[str, Any] | None = None, *, user: Any) -> Quotation:
    q = _locked(quotation_id, user)
    _need(q, Status.SENT)
    _move(q, Status.DECLINED, user, "decline", _note(data))
    return _reload(q.pk)


@requires_module(base.MODULE, base.QUOTATIONS)
@transaction.atomic
def cancel(quotation_id: Any, data: Mapping[str, Any] | None = None, *, user: Any) -> Quotation:
    """The number stays used (BR-80)."""
    q = _locked(quotation_id, user)
    _need(q, Status.DRAFT, Status.SENT, Status.ACCEPTED)
    _move(q, Status.CANCELLED, user, "cancel", _note(data))
    return _reload(q.pk)


@requires_module(base.MODULE, base.QUOTATIONS)
@transaction.atomic
def revise(quotation_id: Any, *, user: Any) -> Quotation:
    """A new draft with a new number and the same content, linked to the old quotation. A quotation
    still waiting for an answer is cancelled (it is replaced); a declined or expired one is left."""
    old = _locked(quotation_id, user)
    _need(old, Status.SENT, Status.DECLINED, Status.EXPIRED)
    if not old.party.is_active:
        raise base.fail("", "PARTY_INACTIVE", "This customer is no longer active.")
    settings = config.get_settings()
    today = base.today()
    fresh = Quotation(
        created_by=user,
        status=Status.DRAFT,
        party=old.party,
        contact=old.contact,
        owner=old.owner,
        department_id=old.department_id,
        branch_id=old.branch_id,
        currency=old.currency,
        notes=old.notes,
        terms=old.terms,
        issue_date=today,
        valid_until=today + dt.timedelta(days=settings.default_valid_days),
        revision_of=old,
        number=_next_number(today.year),
    )
    inputs = documents.inputs_of(list(old.lines.all()))
    totals = documents.totals_of(inputs, old.discount_type, old.discount_value)
    documents.apply_totals(fresh, totals, old.discount_type, old.discount_value)
    fresh.save()
    documents.replace_lines(QuotationLine, "quotation", fresh, inputs, totals)
    base.record_history(
        base.QUOTATION, fresh.pk, Status.DRAFT, by=user, note=f"Revision of {old.number}"
    )
    record(
        module=base.MODULE,
        action="quotation.revise",
        entity_type="quotation",
        entity_id=fresh.pk,
        actor=base.actor_of(user),
        after=audit_snapshot(fresh),
        context={"revision_of": old.number},
    )
    if old.status == Status.SENT:
        _move(old, Status.CANCELLED, user, "cancel", f"Replaced by {fresh.number}")
    return _reload(fresh.pk)


@requires_module(base.MODULE, base.QUOTATIONS)
@transaction.atomic
def mark_converted(quotation_id: Any, invoice_number_or_id: str, *, user: Any) -> None:
    """Called by the invoice service inside its own transaction."""
    q = Quotation.objects.select_for_update().get(pk=quotation_id)
    _need(q, Status.ACCEPTED)
    _move(q, Status.CONVERTED, user, "convert", f"Invoice {invoice_number_or_id}"[:500])


def reopen_after_draft_deleted(quotation: Quotation, user: Any) -> None:
    """A converted quotation whose draft invoice was deleted can be converted again."""
    if quotation.status == Status.CONVERTED:
        _move(quotation, Status.ACCEPTED, user, "reopen", "The draft invoice was deleted")


def expire_due() -> int:
    """Sent quotations whose valid-until date has passed become expired and the owner is told once
    (the status change is the memory: an expired quotation is never picked up again)."""
    today = base.today()
    count = 0
    ids = list(
        Quotation.objects.filter(status=Status.SENT, valid_until__lt=today).values_list(
            "pk", flat=True
        )
    )
    for pk in ids:
        with transaction.atomic():
            q = Quotation.objects.select_for_update(of=("self",)).select_related("owner").get(pk=pk)
            if q.status != Status.SENT or q.valid_until >= today:
                continue
            _move(q, Status.EXPIRED, None, "expire", "Past its valid until date")
            account = active_user_for_employee(q.owner_id)
            # BR-99: only a person who may read the quotation is told about it.
            if account is not None and policies.may_view_quotation(account, q):
                notify(
                    [account],
                    source_module=base.MODULE,
                    kind="sales.quotation_expired",
                    title="A quotation has expired",
                    body=f"{q.number} was valid until {q.valid_until.isoformat()}.",
                    link=f"/sales/quotations/{q.pk}",
                    subject_type="quotation",
                    subject_id=q.pk,
                )
            count += 1
    return count
