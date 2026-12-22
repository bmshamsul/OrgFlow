"""Leave's part of the company overview: who is away today and the leave days taken, by type.
Counts and days only; a person is never named."""

import datetime as dt
from collections import defaultdict
from decimal import Decimal

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.leave import reports
from orgflow.modules.leave.models import LeaveApplication
from orgflow.modules.modules.interface import (
    Card,
    Chart,
    Contribution,
    OverviewContext,
    OverviewSection,
    Series,
    since_label,
    top_of,
)

PERMISSION = "leave.report.view"
PATH = "/leave/report"


def provider(ctx: OverviewContext) -> Contribution:
    reach = resolve(ctx.viewer, PERMISSION)
    applications = LeaveApplication.objects.filter(ctx.people_q(reach, "employee__"))

    def days(start: dt.date, end: dt.date) -> Decimal:
        return Decimal(reports.summary(applications, start, end, "approved")["total_days"])

    value, previous, trend = ctx.flow(days)
    away = (
        applications.filter(
            status=LeaveApplication.Status.APPROVED,
            start_date__lte=ctx.today,
            end_date__gte=ctx.today,
            employee__status="active",
        )
        .values("employee_id")
        .distinct()
        .count()
    )
    by_type = reports.summary(applications, ctx.start, ctx.effective_end, "approved")["rows"]
    per_type: dict[str, Decimal] = defaultdict(Decimal)
    for row in by_type:
        per_type[row["leave_type"]["name"]] += row["days"]
    ordered = sorted(per_type.items(), key=lambda kv: (-kv[1], kv[0]))
    cards = [
        Card("on_leave_today", "On leave today", away, link=ctx.link(PATH)),
        Card(
            "leave_days",
            "Leave days taken",
            value,
            previous=previous,
            trend=trend,
            link=ctx.link(PATH, dates=True),
        ),
    ]
    section = OverviewSection(
        id="time-leave",
        key="time",
        title="Leave days by type",
        chart=Chart(
            "bars", [name for name, _ in ordered], [Series("Days", [d for _, d in ordered])]
        ),
        sentence=_sentence(ctx, value, previous, ordered),
        link=ctx.link(PATH, dates=True),
    )
    return Contribution(cards, [section])


def _days(value: Decimal) -> str:
    number = (
        f"{value:f}".rstrip("0").rstrip(".")
        if value != value.to_integral_value()
        else str(int(value))
    )
    return f"{number} {'day' if value == 1 else 'days'}"


def _sentence(
    ctx: OverviewContext,
    value: Decimal,
    previous: Decimal | None,
    ordered: list[tuple[str, Decimal]],
) -> str:
    if not value:
        return "Nobody took approved leave in this period."
    text = f"People took {_days(value)} of leave"
    top = top_of(ordered)
    if top and len(ordered) > 1:
        text += f", mostly {top}"
    if previous is None:
        return f"{text}."
    diff = value - previous
    if diff == 0:
        return f"{text}, the same as {since_label(ctx)}."
    word = "more" if diff > 0 else "fewer"
    return f"{text}, {_days(abs(diff))} {word} than {since_label(ctx)}."
