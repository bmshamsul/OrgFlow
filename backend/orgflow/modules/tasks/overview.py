"""Tasks' part of the company overview: overdue tasks, by the department of the person they are
assigned to. Counts only; no task title and no assignee is read."""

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
from orgflow.modules.tasks.models import Task
from orgflow.modules.tasks.services import OPEN

PERMISSION = "tasks.report.view"
PATH = "/tasks/report"


def provider(ctx: OverviewContext) -> Contribution:
    reach = resolve(ctx.viewer, PERMISSION)
    mine = Task.objects.filter(reach.employee_q("assignee__")).filter(
        ctx.filter_q("assignee__"), status__in=OPEN
    )
    overdue = mine.filter(due_on__lt=ctx.today)
    rows = overdue.values("assignee__department__name").annotate(n=Count("pk")).order_by()
    by_department: dict[str, int] = defaultdict(int)
    for r in rows:
        by_department[r["assignee__department__name"] or "No department"] += r["n"]
    total = sum(by_department.values())
    open_total = mine.count()
    ordered = sorted(by_department.items(), key=lambda kv: (-kv[1], kv[0]))
    link = ctx.link(PATH)
    sentence = "No task is overdue."
    if total:
        sentence = f"{plural(total, 'task is', 'tasks are')} overdue out of {open_total} open"
        top = top_of(ordered)
        sentence += f"; {top} has the most." if top and len(ordered) > 1 else "."
    return Contribution(
        [Card("overdue_tasks", "Overdue tasks", total, of=open_total, good="down", link=link)],
        [
            OverviewSection(
                id="work-tasks",
                key="work",
                title="Overdue tasks by department",
                chart=Chart(
                    "bars", [n for n, _ in ordered], [Series("Overdue", [v for _, v in ordered])]
                ),
                sentence=sentence,
                link=link,
            )
        ],
    )
