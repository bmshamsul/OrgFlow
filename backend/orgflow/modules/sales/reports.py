"""Sales reports (RPT-08, RPT-09): quotations by status, owner or month with the acceptance and
conversion rates; invoices by status, customer, owner or month; receivables with aging per
customer; sales per month and per item. Amounts are never added across currencies: every figure is
grouped by the document's currency. Each report can be exported as CSV (cells a spreadsheet could
run as a formula are neutralized)."""

import csv
import datetime as dt
import io
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, cast

from django.db.models import Count, F, Q, QuerySet, Sum
from django.db.models.functions import TruncMonth

from orgflow.common.tabular import csv_cell
from orgflow.modules.sales import selectors
from orgflow.modules.sales.models import Invoice, InvoiceLine, Quotation

ZERO = Decimal("0.00")
QUOTATION_GROUPS = ("status", "owner", "month")
INVOICE_GROUPS = ("status", "customer", "owner", "month")
SALES_GROUPS = ("month", "item")
BUCKETS = ("current", "d1_30", "d31_60", "d61_90", "d90_plus")
BUCKET_LABELS = {
    "current": "Not yet due",
    "d1_30": "1-30 days",
    "d31_60": "31-60 days",
    "d61_90": "61-90 days",
    "d90_plus": "Over 90 days",
}
ANSWERED = ("sent", "accepted", "declined", "expired", "converted")


def _name(first: str | None, last: str | None) -> str:
    return f"{first or ''} {last or ''}".strip()


def percent(part: int, whole: int) -> str:
    """``part`` of ``whole`` as a percentage with one decimal ("0.0" when there is nothing)."""
    if not whole:
        return "0.0"
    return str((Decimal(part) * 100 / Decimal(whole)).quantize(Decimal("0.1"), ROUND_HALF_UP))


def quotations(queryset: QuerySet[Quotation], group: str) -> dict[str, Any]:
    keys: dict[str, tuple[str, ...]] = {
        "status": ("status",),
        "owner": ("owner_id", "owner__first_name", "owner__last_name"),
        "month": ("period",),
    }
    rows = queryset.annotate(period=TruncMonth("issue_date")) if group == "month" else queryset
    grouped = (
        rows.values(*keys[group], "currency")
        .annotate(count=Count("id"), sum_total=Sum("total"))
        .order_by(*keys[group], "currency")
    )
    result = []
    for r in grouped:
        if group == "status":
            key = label = r["status"]
        elif group == "owner":
            key, label = str(r["owner_id"]), _name(r["owner__first_name"], r["owner__last_name"])
        else:
            key = label = f"{r['period']:%Y-%m}"
        result.append(
            {
                "key": key,
                "label": label,
                "currency": r["currency"],
                "count": r["count"],
                "total": r["sum_total"] or ZERO,
            }
        )
    by_status = dict(queryset.order_by().values_list("status").annotate(n=Count("id")))
    answered = sum(by_status.get(s, 0) for s in ANSWERED)
    accepted = by_status.get("accepted", 0) + by_status.get("converted", 0)
    converted = by_status.get("converted", 0)
    totals = [
        {"currency": r["currency"], "count": r["count"], "total": r["sum_total"] or ZERO}
        for r in queryset.order_by()
        .values("currency")
        .annotate(count=Count("id"), sum_total=Sum("total"))
        .order_by("currency")
    ]
    return {
        "group": group,
        "rows": result,
        "totals": totals,
        "summary": {
            "count": sum(by_status.values()),
            "sent": answered,
            "accepted": accepted,
            "converted": converted,
            "acceptance_rate": percent(accepted, answered),
            "conversion_rate": percent(converted, answered),
        },
    }


def invoices(queryset: QuerySet[Invoice], group: str) -> dict[str, Any]:
    """Invoices that were issued (drafts are not in a report). ``queryset`` carries
    ``effective_status``."""
    queryset = queryset.exclude(status="draft")
    keys: dict[str, tuple[str, ...]] = {
        "status": ("effective_status",),
        "customer": ("party_id", "party__name", "party__code"),
        "owner": ("owner_id", "owner__first_name", "owner__last_name"),
        "month": ("period",),
    }
    rows = queryset.annotate(period=TruncMonth("issue_date")) if group == "month" else queryset
    grouped = (
        rows.order_by()
        .values(*keys[group], "currency")
        .annotate(count=Count("id"), sum_total=Sum("total"), sum_paid=Sum("paid_total"))
        .order_by(*keys[group], "currency")
    )
    result = []
    for r in grouped:
        voided = group == "status" and r["effective_status"] == "void"
        if group == "status":
            key = label = r["effective_status"]
        elif group == "customer":
            key, label = str(r["party_id"]), r["party__name"]
        elif group == "owner":
            key, label = str(r["owner_id"]), _name(r["owner__first_name"], r["owner__last_name"])
        else:
            key = label = f"{r['period']:%Y-%m}"
        total, paid = r["sum_total"] or ZERO, r["sum_paid"] or ZERO
        result.append(
            {
                "key": key,
                "label": label,
                "currency": r["currency"],
                "count": r["count"],
                "total": total,
                "paid": paid,
                "balance": ZERO if voided else total - paid,
            }
        )
    totals = [
        {
            "currency": r["currency"],
            "count": r["count"],
            "total": r["sum_total"] or ZERO,
            "paid": r["sum_paid"] or ZERO,
            "balance": (r["sum_total"] or ZERO) - (r["sum_paid"] or ZERO),
            "overdue": r["sum_overdue"] or ZERO,
        }
        for r in queryset.exclude(status="void")
        .order_by()
        .values("currency")
        .annotate(
            count=Count("id"),
            sum_total=Sum("total"),
            sum_paid=Sum("paid_total"),
            sum_overdue=Sum(F("total") - F("paid_total"), filter=Q(effective_status="overdue")),
        )
        .order_by("currency")
    ]
    return {"group": group, "rows": result, "totals": totals}


def aging(queryset: QuerySet[Invoice], today: dt.date) -> dict[str, Any]:
    """What customers still owe, by how late it is (receivables). Only invoices with a balance:
    days overdue = today - due date."""
    open_ = queryset.filter(status__in=selectors.OPEN_INVOICE).order_by()
    owed = F("total") - F("paid_total")

    def days(n: int) -> dt.date:
        return today - dt.timedelta(days=n)

    filters = {
        "current": Q(due_date__gte=today),
        "d1_30": Q(due_date__lt=today, due_date__gte=days(30)),
        "d31_60": Q(due_date__lt=days(30), due_date__gte=days(60)),
        "d61_90": Q(due_date__lt=days(60), due_date__gte=days(90)),
        "d90_plus": Q(due_date__lt=days(90)),
    }
    sums = {name: Sum(owed, filter=q) for name, q in filters.items()}
    per_customer = [
        {
            "party": {"id": r["party_id"], "name": r["party__name"], "code": r["party__code"]},
            "currency": r["currency"],
            "invoices": r["open_invoices"],
            **{b: r[b] or ZERO for b in BUCKETS},
            "total": r["owed_sum"] or ZERO,
        }
        for r in cast(
            list[dict[str, Any]],
            open_.values("party_id", "party__name", "party__code", "currency")
            .annotate(open_invoices=Count("id"), owed_sum=Sum(owed), **sums)
            .order_by("-owed_sum", "party__name")[:1000],
        )
    ]
    totals = [
        {
            "currency": r["currency"],
            "invoices": r["open_invoices"],
            **{b: r[b] or ZERO for b in BUCKETS},
            "total": r["owed_sum"] or ZERO,
        }
        for r in cast(
            list[dict[str, Any]],
            open_.values("currency")
            .annotate(open_invoices=Count("id"), owed_sum=Sum(owed), **sums)
            .order_by("currency"),
        )
    ]
    return {
        "as_of": today,
        "buckets": [{"key": b, "label": BUCKET_LABELS[b]} for b in BUCKETS],
        "customers": per_customer,
        "totals": totals,
    }


def sales(queryset: QuerySet[Invoice], lines: QuerySet[InvoiceLine], group: str) -> dict[str, Any]:
    """Issued invoices that are not void, by month (document totals) or by item (line amounts
    before tax). ``lines`` are the lines of those invoices."""
    if group == "month":
        grouped = (
            queryset.order_by()
            .annotate(period=TruncMonth("issue_date"))
            .values("period", "currency")
            .annotate(
                count=Count("id"),
                sum_subtotal=Sum("subtotal"),
                sum_discount=Sum("discount_total"),
                sum_tax=Sum("tax_total"),
                sum_total=Sum("total"),
            )
            .order_by("period", "currency")
        )
        return {
            "group": group,
            "rows": [
                {
                    "key": f"{r['period']:%Y-%m}",
                    "label": f"{r['period']:%Y-%m}",
                    "currency": r["currency"],
                    "invoices": r["count"],
                    "subtotal": r["sum_subtotal"] or ZERO,
                    "discount": r["sum_discount"] or ZERO,
                    "tax": r["sum_tax"] or ZERO,
                    "total": r["sum_total"] or ZERO,
                }
                for r in grouped
            ],
        }
    taxable = F("net") - F("document_discount_share")
    grouped_items = (
        lines.order_by()
        .values("item_id", "item__code", "item__name", "invoice__currency")
        .annotate(
            invoice_count=Count("invoice", distinct=True),
            sum_quantity=Sum("quantity"),
            sum_amount=Sum(taxable),
            sum_total=Sum("total"),
        )
        .order_by("-sum_amount", "item__name", "invoice__currency")
    )
    return {
        "group": group,
        "rows": [
            {
                "key": str(r["item_id"] or ""),
                "label": r["item__name"] or "Other lines (no item)",
                "code": r["item__code"] or "",
                "currency": r["invoice__currency"],
                "invoices": r["invoice_count"],
                "quantity": r["sum_quantity"] or Decimal("0"),
                "amount": r["sum_amount"] or ZERO,
                "total": r["sum_total"] or ZERO,
            }
            for r in grouped_items
        ],
    }


# --- CSV --------------------------------------------------------------------------------------


def _csv(header: list[str], rows: list[list[Any]]) -> str:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(header)
    for row in rows:
        writer.writerow([csv_cell(v) for v in row])
    return out.getvalue()


def quotations_csv(data: dict[str, Any]) -> str:
    return _csv(
        ["Group", "Currency", "Quotations", "Total"],
        [[r["label"], r["currency"], r["count"], r["total"]] for r in data["rows"]],
    )


def invoices_csv(data: dict[str, Any]) -> str:
    return _csv(
        ["Group", "Currency", "Invoices", "Total", "Paid", "Balance"],
        [
            [r["label"], r["currency"], r["count"], r["total"], r["paid"], r["balance"]]
            for r in data["rows"]
        ],
    )


def aging_csv(data: dict[str, Any]) -> str:
    return _csv(
        ["Customer", "Code", "Currency", "Invoices", *[BUCKET_LABELS[b] for b in BUCKETS], "Total"],
        [
            [
                r["party"]["name"],
                r["party"]["code"],
                r["currency"],
                r["invoices"],
                *[r[b] for b in BUCKETS],
                r["total"],
            ]
            for r in data["customers"]
        ],
    )


def sales_csv(data: dict[str, Any]) -> str:
    if data["group"] == "month":
        return _csv(
            ["Month", "Currency", "Invoices", "Subtotal", "Discount", "Tax", "Total"],
            [
                [
                    r["label"],
                    r["currency"],
                    r["invoices"],
                    r["subtotal"],
                    r["discount"],
                    r["tax"],
                    r["total"],
                ]
                for r in data["rows"]
            ],
        )
    return _csv(
        ["Item", "Code", "Currency", "Invoices", "Quantity", "Amount before tax", "Total"],
        [
            [
                r["label"],
                r["code"],
                r["currency"],
                r["invoices"],
                r["quantity"],
                r["amount"],
                r["total"],
            ]
            for r in data["rows"]
        ],
    )
