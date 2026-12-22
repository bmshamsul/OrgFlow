"""Sales' part of the company overview: invoiced and collected money by month, the biggest
customers and the quotations still open. Business totals; money of different currencies is never
added, so the figures are in one currency (the organization's, else the most used).

Rows reach the viewer through ``sales.report.view`` (the salesperson, department or branch of the
document), like the sales reports."""

import datetime as dt
from decimal import Decimal
from typing import Any

from django.db.models import Count, Q, Sum
from django.db.models.functions import TruncMonth

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.modules.interface import (
    Card,
    Chart,
    Contribution,
    OverviewContext,
    OverviewSection,
    Series,
    current,
    money,
    plural,
    since_label,
)
from orgflow.modules.organization.interface import get_organization
from orgflow.modules.sales import base, policies
from orgflow.modules.sales.models import Invoice, InvoicePayment, Quotation

PERMISSION = policies.REPORT_VIEW
PATH = "/sales/reports"
ZERO = Decimal("0.00")
BILLED = (Invoice.Status.ISSUED, Invoice.Status.PARTLY_PAID, Invoice.Status.PAID)
OPEN = (Quotation.Status.DRAFT, Quotation.Status.SENT, Quotation.Status.ACCEPTED)
TOP_CUSTOMERS = 5


def _on(feature: str) -> bool:
    return current().state.is_feature_enabled(feature)


def _currency(invoices: Any) -> str:
    """The currency of the figures: the organization's when it was used, else the most used."""
    found = {
        r["currency"]: r["n"]
        for r in invoices.values("currency").annotate(n=Count("pk")).order_by()
    }
    try:
        own = get_organization().base_currency
    except Exception:
        own = ""
    if not found or own in found:
        return str(own or next(iter(found), ""))
    return str(max(found, key=lambda c: (found[c], c)))


def _monthly(rows: Any) -> dict[dt.date, Decimal]:
    return {r["m"]: r["total"] or ZERO for r in rows}


def provider(ctx: OverviewContext) -> Contribution | None:
    reach = resolve(ctx.viewer, PERMISSION)
    scope = policies.scope_q(reach)
    cards: list[Card] = []
    sections: list[OverviewSection] = []
    if _on(base.INVOICES):
        c, s = _invoices(ctx, scope)
        cards += c
        sections += s
    if _on(base.QUOTATIONS):
        c, s = _quotations(ctx, scope)
        cards += c
        sections += s
    return Contribution(cards, sections) if cards or sections else None


def _invoices(ctx: OverviewContext, scope: Q) -> tuple[list[Card], list[OverviewSection]]:
    low = min(ctx.trend_months[0][0], ctx.previous_start)
    invoices = Invoice.objects.filter(scope).filter(ctx.filter_q()).filter(status__in=BILLED)
    window = invoices.filter(issue_date__gte=low, issue_date__lte=ctx.effective_end)
    currency = _currency(window)
    mine = window.filter(currency=currency)
    payments = InvoicePayment.objects.filter(
        invoice__in=invoices.filter(currency=currency),
        paid_on__gte=low,
        paid_on__lte=ctx.effective_end,
    )
    billed = _monthly(
        mine.annotate(m=TruncMonth("issue_date"))
        .values("m")
        .annotate(total=Sum("total"))
        .order_by()
    )
    paid = _monthly(
        payments.annotate(m=TruncMonth("paid_on"))
        .values("m")
        .annotate(total=Sum("amount"))
        .order_by()
    )

    def over(rows: Any, field: str, start: dt.date, end: dt.date, amount: str) -> Decimal:
        return (
            rows.filter(**{f"{field}__gte": start, f"{field}__lte": end}).aggregate(t=Sum(amount))[
                "t"
            ]
            or ZERO
        )

    months = ctx.trend_months
    billed_trend = [billed.get(s.replace(day=1), ZERO) for s, _ in months]
    paid_trend = [paid.get(s.replace(day=1), ZERO) for s, _ in months]
    value = over(mine, "issue_date", ctx.start, ctx.effective_end, "total")
    previous = over(mine, "issue_date", ctx.previous_start, ctx.previous_end, "total")
    got = over(payments, "paid_on", ctx.start, ctx.effective_end, "amount")
    got_before = over(payments, "paid_on", ctx.previous_start, ctx.previous_end, "amount")
    link = ctx.link(PATH, dates=True)
    cards = [
        Card(
            "invoiced",
            "Invoiced",
            value,
            unit="money",
            currency=currency,
            previous=previous,
            trend=billed_trend,
            good="up",
            link=link,
        ),
        Card(
            "collected",
            "Collected",
            got,
            unit="money",
            currency=currency,
            previous=got_before,
            trend=paid_trend,
            good="up",
            link=link,
        ),
    ]

    customers = (
        mine.filter(issue_date__gte=ctx.start, issue_date__lte=ctx.effective_end)
        .values("party__name")
        .annotate(total=Sum("total"))
        .order_by("-total", "party__name")[:TOP_CUSTOMERS]
    )
    top = [(r["party__name"], r["total"]) for r in customers]
    sections = [
        OverviewSection(
            id="sales-money",
            key="sales",
            title="Invoiced and collected by month",
            chart=Chart(
                "paired_bars",
                ctx.month_labels(),
                [Series("Invoiced", billed_trend), Series("Collected", paid_trend)],
                unit="money",
                currency=currency,
            ),
            sentence=_money_sentence(ctx, value, previous, got, currency),
            link=link,
        ),
        OverviewSection(
            id="sales-customers",
            key="sales",
            title="Top customers by invoiced amount",
            chart=Chart(
                "bars",
                [n for n, _ in top],
                [Series("Invoiced", [t for _, t in top])],
                unit="money",
                currency=currency,
            ),
            sentence=_customer_sentence(top, value, currency),
            link=link,
        ),
    ]
    return cards, sections


def _money_sentence(
    ctx: OverviewContext, value: Decimal, previous: Decimal, got: Decimal, currency: str
) -> str:
    if not value and not got:
        return "Nothing was invoiced or collected in this period."
    text = f"Invoiced {money(value, currency)} and collected {money(got, currency)}"
    if previous:
        pct = (value - previous) * 100 / previous
        if abs(pct) >= Decimal("0.05"):
            word = "up" if pct > 0 else "down"
            return f"{text}; invoicing is {word} {abs(pct):.1f}% from {since_label(ctx)}."
        return f"{text}; invoicing is the same as {since_label(ctx)}."
    return f"{text}."


def _customer_sentence(top: list[tuple[str, Decimal]], value: Decimal, currency: str) -> str:
    if not top or not value:
        return "No invoices were issued in this period."
    name, total = top[0]
    share = total * 100 / value
    return (
        f"{name} is the biggest customer with {money(total, currency)}, "
        f"{share:.0f}% of what was invoiced."
    )


def _quotations(ctx: OverviewContext, scope: Q) -> tuple[list[Card], list[OverviewSection]]:
    open_ = Quotation.objects.filter(scope).filter(ctx.filter_q()).filter(status__in=OPEN)
    counts = {
        r["status"]: r["n"] for r in open_.values("status").annotate(n=Count("pk")).order_by()
    }
    labels = {s.value: s.label for s in OPEN}
    order = [s.value for s in OPEN]
    total = sum(counts.values())
    section = OverviewSection(
        id="sales-quotations",
        key="sales",
        title="Open quotations by status",
        chart=Chart(
            "bars",
            [labels[k] for k in order],
            [Series("Quotations", [counts.get(k, 0) for k in order])],
        ),
        sentence=_quotation_sentence(counts, total),
        link=ctx.link("/sales/quotations"),
    )
    card = Card("open_quotations", "Open quotations", total, link=ctx.link("/sales/quotations"))
    return [card], [section]


def _quotation_sentence(counts: dict[str, int], total: int) -> str:
    if not total:
        return "There are no open quotations."
    sent = counts.get(Quotation.Status.SENT.value, 0)
    text = f"{plural(total, 'quotation is', 'quotations are')} open"
    if sent:
        text += f", {sent} of them waiting for the customer's answer"
    return text + "."
