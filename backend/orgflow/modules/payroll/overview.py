"""Payroll's part of the company overview: what the company paid in total, by month and by
department. Totals only (BR-56): the right is ``payroll.cost.view``, never a person's pay.

The cost of a month is the gross pay of the finalized run of that month (the run's lines, as
frozen when it was finalized). A total, or a bar, that covers fewer than ``MIN_PEOPLE`` people is
never shown, because it would be somebody's pay; a small group is folded into a larger one so the
rest cannot be subtracted from the total. No name, code or id of a person is read here."""

import calendar
import datetime as dt
from decimal import Decimal

from django.db.models import Count, Q, Sum

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.modules.interface import (
    MIN_PEOPLE,
    Card,
    Chart,
    Contribution,
    OverviewContext,
    OverviewSection,
    Series,
    money,
    since_label,
)
from orgflow.modules.payroll.models import PayrollRun, RunLine

PERMISSION = "payroll.cost.view"
PATH = "/payroll/reports"
SMALL = "Smaller groups"


def _ym(day: dt.date) -> tuple[int, int]:
    return day.year, day.month


def _after(year: int, month: int, op: str) -> Q:
    return Q(**{f"run__period__year__{op}": year}) | Q(
        run__period__year=year, **{f"run__period__month__{op}e": month}
    )


def _month_name(year: int, month: int) -> str:
    return f"{calendar.month_name[month]} {year}"


def _fold(groups: dict[str, tuple[Decimal, int]]) -> dict[str, Decimal]:
    """Groups of at least MIN_PEOPLE stay; the others are folded together, and if that is still
    too small it joins the smallest group that stays."""
    kept = {n: v for n, (v, people) in groups.items() if people >= MIN_PEOPLE}
    rest_cost = sum((v for n, (v, p) in groups.items() if p < MIN_PEOPLE), Decimal(0))
    rest_people = sum(p for n, (v, p) in groups.items() if p < MIN_PEOPLE)
    if not rest_people:
        return kept
    if rest_people >= MIN_PEOPLE:
        kept[SMALL] = rest_cost
    elif kept:
        smallest = min(kept, key=lambda n: (kept[n], n))
        kept[smallest] += rest_cost
    else:
        kept["Everyone"] = rest_cost
    return kept


def provider(ctx: OverviewContext) -> Contribution | None:
    reach = resolve(ctx.viewer, PERMISSION)
    lines = (
        RunLine.objects.filter(run__status=PayrollRun.Status.FINALIZED)
        .filter(reach.employee_q("employee__"))
        .filter(ctx.filter_q())
    )
    low = min(ctx.trend_months[0][0], ctx.previous_start)
    high = ctx.effective_end
    window = lines.filter(_after(low.year, low.month, "gt")).filter(
        Q(run__period__year__lt=high.year)
        | Q(run__period__year=high.year, run__period__month__lte=high.month)
    )
    rows = (
        window.values("run__period__year", "run__period__month", "run__currency")
        .annotate(cost=Sum("gross"), people=Count("pk"))
        .order_by()
    )
    by_month: dict[tuple[int, int, str], tuple[Decimal, int]] = {
        (r["run__period__year"], r["run__period__month"], r["run__currency"]): (
            r["cost"] or Decimal(0),
            r["people"],
        )
        for r in rows
    }

    def latest(start: dt.date, end: dt.date) -> tuple[int, int, str] | None:
        keys = [k for k in by_month if _ym(start) <= (k[0], k[1]) <= _ym(end)]
        return max(keys, default=None)

    current = latest(ctx.start, ctx.effective_end)
    if current is None:
        return None
    currency = current[2]

    def cost(key: tuple[int, int, str] | None) -> Decimal | None:
        if key is None or key not in by_month:
            return None
        total, people = by_month[key]
        return total if people >= MIN_PEOPLE else None

    value = cost(current)
    if value is None:
        return None
    before_key = latest(ctx.previous_start, ctx.previous_end)
    previous = cost(before_key) if before_key and before_key[2] == currency else None
    trend = [cost((e.year, e.month, currency)) for _, e in ctx.trend_months]
    link = ctx.link(PATH, dates=True)
    card = Card(
        "payroll_cost",
        "Payroll cost",
        value,
        unit="money",
        currency=currency,
        previous=previous,
        trend=trend,
        link=link,
    )

    groups: dict[str, tuple[Decimal, int]] = {}
    for r in (
        lines.filter(
            run__period__year=current[0], run__period__month=current[1], run__currency=currency
        )
        .values("department_name")
        .annotate(cost=Sum("gross"), people=Count("pk"))
        .order_by()
    ):
        groups[r["department_name"] or "No department"] = (r["cost"] or Decimal(0), r["people"])
    folded = _fold(groups)
    ordered = sorted(folded.items(), key=lambda kv: (kv[0] in (SMALL,), -kv[1], kv[0]))
    section = OverviewSection(
        id="money-payroll",
        key="money",
        title="Payroll cost by department",
        chart=Chart(
            "columns",
            [n for n, _ in ordered],
            [Series("Gross pay", [v for _, v in ordered])],
            unit="money",
            currency=currency,
        ),
        sentence=_sentence(ctx, value, previous, currency, current, ordered),
        link=link,
    )
    return Contribution([card], [section])


def _sentence(
    ctx: OverviewContext,
    value: Decimal,
    previous: Decimal | None,
    currency: str,
    current: tuple[int, int, str],
    ordered: list[tuple[str, Decimal]],
) -> str:
    text = f"Payroll cost was {money(value, currency)} for {_month_name(current[0], current[1])}"
    if previous is not None and previous != 0:
        pct = (value - previous) * 100 / previous
        if abs(pct) >= Decimal("0.05"):
            word = "up" if pct > 0 else "down"
            text += f", {word} {abs(pct):.1f}% from {since_label(ctx)}"
        else:
            text += f", the same as {since_label(ctx)}"
    if len(ordered) > 1 and value:
        name, top = ordered[0]
        share = top * 100 / value
        text += f"; {name} is the largest part at {share:.0f}%"
    return text + "."
