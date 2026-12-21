"""API bodies of Sales records."""

import datetime as dt
from typing import Any

from orgflow.modules.sales import base, config, policies
from orgflow.modules.sales.models import (
    History,
    Invoice,
    InvoicePayment,
    Item,
    Party,
    PartyContact,
    PartyNote,
    Quotation,
    SalesSettings,
    TaxRate,
)

OPEN_INVOICE = ("issued", "partly_paid")


def _person(e: Any) -> dict[str, Any] | None:
    if e is None:
        return None
    return {"id": e.pk, "code": e.employee_code, "name": e.full_name}


def _ref(model: Any, *names: str) -> dict[str, Any] | None:
    if model is None:
        return None
    return {"id": model.pk, **{n: getattr(model, n) for n in names}}


def settings_body(s: SalesSettings) -> dict[str, Any]:
    out = config.settings_snapshot(s)
    out["example_quotation_number"] = base.formatted(
        s.quotation_prefix, base.today().year, 1, s.number_width
    )
    out["example_invoice_number"] = base.formatted(
        s.invoice_prefix, base.today().year, 1, s.number_width
    )
    return out


def tax_body(t: TaxRate, *, used: bool | None = None) -> dict[str, Any]:
    return {
        "id": t.pk,
        "name": t.name,
        "percent": t.percent,
        "is_active": t.is_active,
        "in_use": config.tax_in_use(t) if used is None else used,
    }


def item_body(i: Item, *, used: bool | None = None) -> dict[str, Any]:
    return {
        "id": i.pk,
        "code": i.code,
        "name": i.name,
        "description": i.description,
        "kind": i.kind,
        "unit": i.unit,
        "unit_price": i.unit_price,
        "default_tax": _ref(i.default_tax, "name", "percent"),
        "is_active": i.is_active,
        "in_use": config.item_in_use(i) if used is None else used,
    }


def contact_body(c: PartyContact) -> dict[str, Any]:
    return {
        "id": c.pk,
        "name": c.name,
        "title": c.title,
        "email": c.email,
        "phone": c.phone,
        "is_primary": c.is_primary,
    }


def party_body(p: Party, *, detail: bool = False) -> dict[str, Any]:
    primary = next((c for c in p.contacts.all() if c.is_primary), None)
    out: dict[str, Any] = {
        "id": p.pk,
        "code": p.code,
        "name": p.name,
        "legal_name": p.legal_name,
        "is_customer": p.is_customer,
        "is_vendor": p.is_vendor,
        "tax_id": p.tax_id,
        "email": p.email,
        "phone": p.phone,
        "website": p.website,
        "country": p.country,
        "default_currency": p.default_currency,
        "payment_terms_days": p.payment_terms_days,
        "is_active": p.is_active,
        "primary_contact": contact_body(primary) if primary else None,
        "created_at": p.created_at,
    }
    if detail:
        out.update(
            billing_address=p.billing_address,
            shipping_address=p.shipping_address,
            notes=p.notes,
            contacts=[contact_body(c) for c in p.contacts.all()],
        )
    return out


def note_body(n: PartyNote, names: dict[Any, str]) -> dict[str, Any]:
    return {
        "id": n.pk,
        "body": n.body,
        "author": {"id": n.author_id, "name": names.get(n.author_id, "")},
        "created_at": n.created_at,
    }


def history_body(rows: list[History], names: dict[Any, str]) -> list[dict[str, Any]]:
    return [
        {
            "from_status": h.from_status,
            "to_status": h.to_status,
            "by": {"id": h.by_id, "name": names.get(h.by_id, "")} if h.by_id else None,
            "note": h.note,
            "at": h.created_at,
        }
        for h in rows
    ]


def line_body(line: Any) -> dict[str, Any]:
    return {
        "id": line.pk,
        "position": line.position,
        "item": _ref(line.item, "code", "name") if line.item_id else None,
        "description": line.description,
        "quantity": line.quantity,
        "unit": line.unit,
        "unit_price": line.unit_price,
        "discount_type": line.discount_type,
        "discount_value": line.discount_value,
        "discount_amount": line.discount_amount,
        "tax_rate_id": line.tax_rate_id,
        "tax_name": line.tax_name,
        "tax_percent": line.tax_percent,
        "gross": line.gross,
        "net": line.net,
        "document_discount_share": line.document_discount_share,
        "tax_amount": line.tax_amount,
        "total": line.total,
    }


def _totals(d: Any) -> dict[str, Any]:
    return {
        "subtotal": d.subtotal,
        "discount_total": d.discount_total,
        "document_discount": d.document_discount,
        "discount_type": d.discount_type,
        "discount_value": d.discount_value,
        "tax_total": d.tax_total,
        "total": d.total,
    }


def quotation_body(
    q: Quotation, user: Any, *, detail: bool = False, extras: dict[str, Any] | None = None
) -> dict[str, Any]:
    mine = policies.may_manage_quotation(user, q)
    status = q.status
    out: dict[str, Any] = {
        "id": q.pk,
        "number": q.number,
        "status": status,
        "party": _ref(q.party, "code", "name"),
        "contact": _ref(q.contact, "name") if q.contact_id else None,
        "owner": _person(q.owner),
        "department": _ref(q.department, "name") if q.department_id else None,
        "branch": _ref(q.branch, "name") if q.branch_id else None,
        "currency": q.currency,
        "issue_date": q.issue_date,
        "valid_until": q.valid_until,
        "revision_of": _ref(q.revision_of, "number") if q.revision_of_id else None,
        **_totals(q),
        "created_at": q.created_at,
        "can_edit": mine and status == "draft",
        "can_send": mine and status == "draft",
        "can_accept": mine and status == "sent",
        "can_decline": mine and status == "sent",
        "can_cancel": mine and status in ("draft", "sent", "accepted"),
        "can_revise": mine and status in ("sent", "declined", "expired"),
        "can_convert": mine
        and status == "accepted"
        and policies.holds(user, policies.INVOICE_MANAGE),
    }
    if detail:
        out.update(
            notes=q.notes,
            terms=q.terms,
            lines=[line_body(x) for x in q.lines.all()],
            invoice=_invoice_ref(q),
        )
        out.update(extras or {})
    return out


def _invoice_ref(q: Quotation) -> dict[str, Any] | None:
    try:
        inv = q.invoice
    except Invoice.DoesNotExist:
        return None
    return {"id": inv.pk, "number": inv.number, "status": inv.status}


def effective_status(i: Invoice, today: dt.date) -> str:
    found = getattr(i, "effective_status", None)
    if found is not None:
        return str(found)
    if i.status in OPEN_INVOICE and i.due_date is not None and i.due_date < today:
        return "overdue"
    return i.status


def invoice_body(
    i: Invoice,
    user: Any,
    today: dt.date,
    *,
    detail: bool = False,
    extras: dict[str, Any] | None = None,
) -> dict[str, Any]:
    status = effective_status(i, today)
    mine = policies.may_manage_invoice(user, i)
    open_ = i.status in OPEN_INVOICE
    late = status == "overdue" and i.due_date is not None
    out: dict[str, Any] = {
        "id": i.pk,
        "number": i.number,
        "status": status,
        "stored_status": i.status,
        "party": _ref(i.party, "code", "name"),
        "contact": _ref(i.contact, "name") if i.contact_id else None,
        "owner": _person(i.owner),
        "department": _ref(i.department, "name") if i.department_id else None,
        "branch": _ref(i.branch, "name") if i.branch_id else None,
        "currency": i.currency,
        "payment_terms_days": i.payment_terms_days,
        "issue_date": i.issue_date,
        "due_date": i.due_date,
        "source_quotation": _ref(i.source_quotation, "number") if i.source_quotation_id else None,
        **_totals(i),
        "paid_total": i.paid_total,
        "balance": i.total - i.paid_total if i.status != "void" and i.status != "draft" else None,
        "days_overdue": (today - i.due_date).days if late and i.due_date else 0,
        "created_at": i.created_at,
        "can_edit": mine and i.status == "draft",
        "can_delete": mine and i.status == "draft",
        "can_copy": mine,
        "can_issue": i.status == "draft" and policies.reaches(user, (policies.INVOICE_ISSUE,), i),
        "can_void": open_
        and i.paid_total == 0
        and policies.reaches(user, (policies.INVOICE_VOID,), i),
        "can_record_payment": open_ and policies.reaches(user, (policies.PAYMENT_RECORD,), i),
        "can_reverse_payment": i.status in (*OPEN_INVOICE, "paid")
        and policies.reaches(user, (policies.PAYMENT_RECORD,), i),
    }
    if detail:
        out.update(
            notes=i.notes,
            terms=i.terms,
            lines=[line_body(x) for x in i.lines.all()],
            issued_at=i.issued_at,
            voided_at=i.voided_at,
            void_reason=i.void_reason,
        )
        out.update(extras or {})
    return out


def payment_body(
    p: InvoicePayment, names: dict[Any, str], *, reversed_ids: set[Any]
) -> dict[str, Any]:
    return {
        "id": p.pk,
        "paid_on": p.paid_on,
        "amount": p.amount,
        "method": p.method,
        "reference": p.reference,
        "note": p.note,
        "reverses": p.reverses_id,
        "is_reversal": p.reverses_id is not None,
        "is_reversed": p.pk in reversed_ids,
        "recorded_by": {"id": p.recorded_by_id, "name": names.get(p.recorded_by_id, "")},
        "recorded_at": p.created_at,
    }
