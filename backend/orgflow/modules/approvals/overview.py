"""Approvals' part of the company overview: requests still waiting for a decision, by the area
they come from. The viewer's reach is the people their ``organization.report.view`` reaches (the
requester's place), so this is the company's queue, not the viewer's own inbox. Counts only."""

from collections import defaultdict

from django.db.models import Count

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.approvals.models import ApprovalRequest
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

PERMISSION = "organization.report.view"
WAITING = (ApprovalRequest.Status.PENDING, ApprovalRequest.Status.BLOCKED)
AREAS = {
    "leave": "Leave",
    "attendance": "Attendance",
    "requisitions": "Requisitions",
    "finance": "Finance",
    "forms": "Forms",
    "hr": "HR",
    "sales": "Sales",
}


def provider(ctx: OverviewContext) -> Contribution:
    reach = resolve(ctx.viewer, PERMISSION)
    waiting = ApprovalRequest.objects.filter(reach.employee_q("requester__")).filter(
        ctx.filter_q("requester__"), status__in=WAITING
    )
    by_area: dict[str, int] = defaultdict(int)
    for r in waiting.values("subject_module").annotate(n=Count("pk")).order_by():
        by_area[AREAS.get(r["subject_module"], r["subject_module"].title())] += r["n"]
    total = sum(by_area.values())
    ordered = sorted(by_area.items(), key=lambda kv: (-kv[1], kv[0]))
    sentence = "Nothing is waiting for approval."
    if total:
        sentence = f"{plural(total, 'request is', 'requests are')} waiting for approval"
        top = top_of(ordered)
        sentence += f", most of them in {top}." if top and len(ordered) > 1 else "."
    return Contribution(
        [Card("waiting_approvals", "Waiting for approval", total, good="down", link="/approvals")],
        [
            OverviewSection(
                id="work-approvals",
                key="work",
                title="Requests waiting for approval",
                chart=Chart(
                    "bars", [n for n, _ in ordered], [Series("Waiting", [v for _, v in ordered])]
                ),
                sentence=sentence,
                link="/approvals",
            )
        ],
    )
