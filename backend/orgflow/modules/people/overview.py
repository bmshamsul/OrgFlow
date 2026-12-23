"""People's part of the company overview: headcount, joiners, leavers and turnover, with the
split by office and department. Counts only; a person is never named.

Headcount on a day counts the people who had joined (a person without a joining date counts as
employed before the records began) and had not yet left. A person who is inactive with no leaving
date cannot be placed in time and is left out of the past."""

import datetime as dt
from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from django.db.models import Count, Q
from django.db.models.functions import TruncMonth

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.modules.interface import (
    Card,
    Chart,
    Contribution,
    OverviewContext,
    OverviewSection,
    Series,
    plural,
    since_label,
    top_of,
    trend_phrase,
)
from orgflow.modules.people.models import Employee

PERMISSION = "people.report.view"
PATH = "/reports/employees"
OTHER = "Other"
TOP_DEPARTMENTS = 5


def employed_q(day: dt.date) -> Q:
    placed = ~Q(status=Employee.Status.INACTIVE, left_on__isnull=True)
    return (
        placed
        & (Q(joined_on__isnull=True) | Q(joined_on__lte=day))
        & (Q(left_on__isnull=True) | Q(left_on__gt=day))
    )


def _rate(leavers: int, opening: int, closing: int) -> Decimal | None:
    average = Decimal(opening + closing) / 2
    if average == 0:
        return None
    return (Decimal(leavers) * 100 / average).quantize(Decimal("0.1"), ROUND_HALF_UP)


def _monthly(rows: Any) -> dict[dt.date, int]:
    return {r["m"]: r["n"] for r in rows.values("m").annotate(n=Count("pk")).order_by()}


def _by_place(base: Any, day: dt.date) -> dict[tuple[str, str], int]:
    rows = (
        base.filter(employed_q(day))
        .values("branch__name", "department__name")
        .annotate(n=Count("pk"))
        .order_by()
    )
    return {
        (r["branch__name"] or "No office", r["department__name"] or "No department"): r["n"]
        for r in rows
    }


def _by_department(places: dict[tuple[str, str], int]) -> dict[str, int]:
    out: dict[str, int] = defaultdict(int)
    for (_, department), n in places.items():
        out[department] += n
    return out


def provider(ctx: OverviewContext) -> Contribution:
    reach = resolve(ctx.viewer, PERMISSION)
    base = Employee.objects.filter(ctx.people_q(reach))
    months = ctx.trend_months

    stock_days = ctx.stock_dates
    head = base.aggregate(
        **{f"d{i}": Count("pk", filter=employed_q(d)) for i, d in enumerate(stock_days)}
    )
    at = {d: head[f"d{i}"] for i, d in enumerate(stock_days)}

    first = months[0][0]
    joined = _monthly(
        base.filter(joined_on__gte=first, joined_on__lte=ctx.effective_end).annotate(
            m=TruncMonth("joined_on")
        )
    )
    left = _monthly(
        base.filter(left_on__gte=first, left_on__lte=ctx.effective_end).annotate(
            m=TruncMonth("left_on")
        )
    )
    j_trend = [joined.get(s.replace(day=1), 0) for s, _ in months]
    l_trend = [left.get(s.replace(day=1), 0) for s, _ in months]
    totals = base.aggregate(
        j=Count("pk", filter=Q(joined_on__gte=ctx.start, joined_on__lte=ctx.effective_end)),
        jp=Count(
            "pk", filter=Q(joined_on__gte=ctx.previous_start, joined_on__lte=ctx.previous_end)
        ),
        l=Count("pk", filter=Q(left_on__gte=ctx.start, left_on__lte=ctx.effective_end)),
        lp=Count("pk", filter=Q(left_on__gte=ctx.previous_start, left_on__lte=ctx.previous_end)),
    )
    now, before, hc_trend = ctx.stock(at)
    opening = at[ctx.start - dt.timedelta(days=1)]
    prev_opening = at[ctx.previous_start - dt.timedelta(days=1)]
    turnover = _rate(totals["l"], opening, now)
    turnover_prev = _rate(totals["lp"], prev_opening, before)
    month_end_before = [first - dt.timedelta(days=1)] + [e for _, e in months[:-1]]
    turnover_trend = [
        _rate(l_trend[i], at[month_end_before[i]], at[months[i][1]]) for i in range(len(months))
    ]

    cards = [
        Card(
            "headcount",
            "People",
            now,
            previous=before,
            trend=hc_trend,
            link=ctx.link(PATH, dates=True),
        ),
        Card(
            "joiners",
            "Joined",
            totals["j"],
            previous=totals["jp"],
            trend=j_trend,
            link=ctx.link(PATH, dates=True),
        ),
        Card(
            "leavers",
            "Left",
            totals["l"],
            previous=totals["lp"],
            trend=l_trend,
            good="down",
            link=ctx.link(PATH, dates=True),
        ),
        Card(
            "turnover",
            "Turnover",
            turnover,
            unit="percent",
            previous=turnover_prev,
            trend=turnover_trend,
            good="down",
            link=ctx.link(PATH, dates=True),
        ),
    ]

    places = _by_place(base, ctx.effective_end)
    previous_places = _by_place(base, ctx.previous_end)
    section = OverviewSection(
        id="people-headcount",
        key="people",
        title="People by office and department",
        chart=_chart(places),
        sentence=_sentence(ctx, now, before, places, previous_places),
        link=ctx.link(PATH, dates=True),
    )
    return Contribution(cards, [section])


def _chart(places: dict[tuple[str, str], int]) -> Chart:
    by_department = _by_department(places)
    top = [
        d
        for d, _ in sorted(by_department.items(), key=lambda kv: (-kv[1], kv[0]))[:TOP_DEPARTMENTS]
    ]
    offices: dict[str, int] = defaultdict(int)
    for (office, _), n in places.items():
        offices[office] += n
    categories = [o for o, _ in sorted(offices.items(), key=lambda kv: (-kv[1], kv[0]))]
    series = []
    for name in top:
        series.append(Series(name, [places.get((o, name), 0) for o in categories]))
    if len(by_department) > len(top):
        series.append(
            Series(
                OTHER,
                [
                    sum(
                        n for (office, dept), n in places.items() if office == o and dept not in top
                    )
                    for o in categories
                ],
            )
        )
    return Chart("stacked_bars", categories, series)


def _sentence(
    ctx: OverviewContext,
    now: int,
    before: int,
    places: dict[tuple[str, str], int],
    previous_places: dict[tuple[str, str], int],
) -> str:
    if not now and not before:
        return "There are no people in this view."
    head = trend_phrase("Headcount", now, before, since=since_label(ctx))
    diff = now - before
    if diff == 0:
        return f"{head}, with {plural(now, 'person', 'people')}."
    current, prior = _by_department(places), _by_department(previous_places)
    moves = {d: current.get(d, 0) - prior.get(d, 0) for d in set(current) | set(prior)}
    where = top_of(
        ((d, v) for d, v in moves.items() if (v > 0) == (diff > 0) and v != 0),
        positive=diff > 0,
    )
    return f"{head}, mostly in {where}." if where else f"{head}."
