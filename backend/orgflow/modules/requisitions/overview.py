"""Requisitions' part of the company overview: requests still open, by department. Counts only."""

from collections import defaultdict

from django.db.models import Count

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.modules.interface import (
    Card,
    Chart,
    Contribution,
    OverviewContext,
    OverviewSection,
    Series,
    plural,
    top_of,
)
from orgflow.modules.requisitions.models import Requisition

PERMISSION = "requisitions.report.view"
PATH = "/requisitions/report"
OPEN = (Requisition.Status.SUBMITTED, Requisition.Status.APPROVED)


def provider(ctx: OverviewContext) -> Contribution:
    reach = resolve(ctx.viewer, PERMISSION)
    open_ = Requisition.objects.filter(reach.employee_q("requester__")).filter(
        ctx.filter_q(), status__in=OPEN
    )
    rows = open_.values("department__name", "status").annotate(n=Count("pk")).order_by()
    by_department: dict[str, int] = defaultdict(int)
    waiting = 0
    for r in rows:
        by_department[r["department__name"] or "No department"] += r["n"]
        if r["status"] == Requisition.Status.SUBMITTED:
            waiting += r["n"]
    total = sum(by_department.values())
    ordered = sorted(by_department.items(), key=lambda kv: (-kv[1], kv[0]))
    link = ctx.link(PATH)
    sentence = "There are no open requisitions."
    if total:
        what = plural(total, "requisition is", "requisitions are")
        sentence = f"{what} open, {waiting} waiting for approval"
        top = top_of(ordered)
        sentence += f"; {top} has the most." if top and len(ordered) > 1 else "."
    return Contribution(
        [Card("open_requisitions", "Open requisitions", total, link=link)],
        [
            OverviewSection(
                id="work-requisitions",
                key="work",
                title="Open requisitions by department",
                chart=Chart(
                    "bars", [n for n, _ in ordered], [Series("Open", [v for _, v in ordered])]
                ),
                sentence=sentence,
                link=link,
            )
        ],
    )
