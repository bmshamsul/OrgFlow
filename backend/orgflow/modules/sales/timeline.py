"""The activity of a customer or vendor (SAL-13, SAL-14): quotations, invoices, payments, notes and
documents in one list, newest first. Each source is limited to what the caller may read: documents
in their own quotation and invoice scopes, notes and party documents with the party permission."""

from typing import Any

from orgflow.modules.accounts.interface import user_labels
from orgflow.modules.modules.interface import current
from orgflow.modules.sales import attachments, base, policies, selectors
from orgflow.modules.sales.models import History, InvoicePayment, Party, PartyNote

LIMIT = 100


def _event(
    at: Any, kind: str, title: str, actor: str, ref_type: str, doc: Any, number: str
) -> dict[str, Any]:
    return {
        "at": at,
        "kind": kind,
        "title": title,
        "actor": actor,
        "ref": {"type": ref_type, "id": doc.pk, "number": number},
    }


def party_timeline(party: Party, user: Any) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    today = base.today()
    state = current().state
    quotes = (
        list(selectors.visible_quotations(user).filter(party=party))
        if state.is_feature_enabled(base.QUOTATIONS)
        and any(policies.holds(user, c) for c in policies.QUOTATION_READ)
        else []
    )
    invoices = (
        list(selectors.visible_invoices(user, today).filter(party=party))
        if state.is_feature_enabled(base.INVOICES)
        and any(policies.holds(user, c) for c in policies.INVOICE_READ)
        else []
    )
    by_id: dict[Any, Any] = {q.pk: q for q in quotes} | {i.pk: i for i in invoices}
    history = list(
        History.objects.filter(
            subject_type__in=(base.QUOTATION, base.INVOICE), subject_id__in=list(by_id)
        ).order_by("-created_at")[:LIMIT]
    )
    payments = list(
        InvoicePayment.objects.filter(invoice_id__in=[i.pk for i in invoices]).order_by(
            "-created_at"
        )[:LIMIT]
    )
    notes = list(PartyNote.objects.filter(party=party)[:LIMIT])
    names = user_labels(
        {h.by_id for h in history if h.by_id}
        | {p.recorded_by_id for p in payments}
        | {n.author_id for n in notes}
    )
    for h in history:
        doc = by_id[h.subject_id]
        events.append(
            _event(
                h.created_at,
                f"{h.subject_type}.{h.to_status}",
                f"{h.subject_type.capitalize()} {doc.number or 'draft'}: "
                f"{h.to_status.replace('_', ' ')}",
                names.get(h.by_id, "") if h.by_id else "",
                h.subject_type,
                doc,
                doc.number,
            )
        )
    for p in payments:
        inv = by_id[p.invoice_id]
        undone = p.amount < 0
        events.append(
            _event(
                p.created_at,
                "payment.reversed" if undone else "payment.recorded",
                f"Payment of {abs(p.amount):,.2f} {inv.currency} "
                f"{'reversed' if undone else 'recorded'} on {inv.number}",
                names.get(p.recorded_by_id, ""),
                "invoice",
                inv,
                inv.number,
            )
        )
    if policies.may_view_party(user):
        events.extend(
            _event(
                n.created_at,
                "note",
                n.body[:200],
                names.get(n.author_id, ""),
                "party",
                party,
                party.code,
            )
            for n in notes
        )
        events.extend(
            _event(
                f.created_at,
                "document",
                f"Document added: {f.original_name}",
                "",
                "party",
                party,
                party.code,
            )
            for f in attachments.listing(policies.PARTY_OWNER, party.pk)
        )
    for owner_type, docs in (
        (policies.QUOTATION_OWNER, quotes),
        (policies.INVOICE_OWNER, invoices),
    ):
        found = attachments.listing_many(owner_type, [d.pk for d in docs])
        for d in docs:
            events.extend(
                _event(
                    f.created_at,
                    "document",
                    f"Document added to {d.number or 'a draft'}: {f.original_name}",
                    "",
                    owner_type.split(".")[1],
                    d,
                    d.number,
                )
                for f in found.get(str(d.pk), [])
            )
    events.sort(key=lambda e: e["at"], reverse=True)
    return events[:LIMIT]
