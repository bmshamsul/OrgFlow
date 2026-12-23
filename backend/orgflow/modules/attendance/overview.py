"""Attendance's part of the company overview: who is in today and the attendance rate by month.

The figures come from the same day-by-day status the attendance report uses, so a day on leave,
a holiday or a weekly day off is never counted as absent. Counts only."""

import datetime as dt
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from django.db.models import Q

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.attendance import daystatus
from orgflow.modules.modules.interface import (
    Card,
    Chart,
    Contribution,
    OverviewContext,
    OverviewSection,
    Series,
    since_label,
)
from orgflow.modules.people.interface import Employee

PERMISSION = "attendance.report.view"
PATH = "/attendance/report"


def _rate(present: int, absent: int) -> Decimal | None:
    if present + absent == 0:
        return None
    return (Decimal(present) * 100 / (present + absent)).quantize(Decimal("0.1"), ROUND_HALF_UP)


def provider(ctx: OverviewContext) -> Contribution:
    reach = resolve(ctx.viewer, PERMISSION)
    low = min(ctx.trend_months[0][0], ctx.previous_start)
    # Everybody who was employed at some time in the window; the day-by-day status skips the days
    # before somebody joined and after they left.
    staff = list(
        Employee.objects.filter(ctx.people_q(reach)).filter(
            Q(status=Employee.Status.ACTIVE) | Q(left_on__gte=low)
        )
    )
    # One pass over the whole window (the number of queries does not depend on the number of
    # people); the ranges below are sums of the per-day counts.
    per_day: dict[dt.date, list[int]] = {}
    if staff and low <= ctx.effective_end:
        for (_, day_), entry in daystatus.compute(staff, low, ctx.effective_end).items():
            counts = per_day.setdefault(day_, [0, 0])
            if entry.counts_as_present:
                counts[0] += 1
            elif entry.status == daystatus.ABSENT:
                counts[1] += 1

    def totals(start: dt.date, end: dt.date) -> tuple[int, int]:
        days = [per_day[d] for d in per_day if start <= d <= end]
        return sum(c[0] for c in days), sum(c[1] for c in days)

    def rate(start: dt.date, end: dt.date) -> Decimal | None:
        return _rate(*totals(start, end))

    value, previous, trend = ctx.flow(rate)
    present, absent = totals(ctx.today, ctx.today)
    cards = [
        Card(
            "present_today",
            "In today",
            present,
            of=present + absent,
            link=ctx.link(PATH),
        ),
        Card(
            "attendance_rate",
            "Attendance rate",
            value,
            unit="percent",
            previous=previous,
            trend=trend,
            good="up",
            link=ctx.link(PATH, dates=True),
        ),
    ]
    section = OverviewSection(
        id="time-attendance",
        key="time",
        title="Attendance rate by month",
        chart=Chart(
            "line",
            ctx.month_labels(),
            [Series("Attendance rate", trend)],
            unit="percent",
        ),
        sentence=_sentence(ctx, value, previous),
        link=ctx.link(PATH, dates=True),
    )
    return Contribution(cards, [section])


def _sentence(ctx: OverviewContext, value: Decimal | None, previous: Decimal | None) -> str:
    if value is None:
        return "There are no working days to count yet."
    text: Any = f"Attendance was {value}% in this period"
    if previous is None:
        return f"{text}."
    diff = value - previous
    if diff == 0:
        return f"{text}, the same as {since_label(ctx)}."
    word = "up" if diff > 0 else "down"
    return f"{text}, {word} {abs(diff)} points from {since_label(ctx)}."
