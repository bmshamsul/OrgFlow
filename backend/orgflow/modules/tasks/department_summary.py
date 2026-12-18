"""Tasks' part of the department report: open and overdue tasks of the department's people."""

from orgflow.modules.modules.interface import DepartmentContext, Figure, Section
from orgflow.modules.tasks.models import Task
from orgflow.modules.tasks.services import OPEN


def provider(ctx: DepartmentContext) -> Section:
    open_tasks = Task.objects.filter(assignee_id__in=ctx.employee_ids, status__in=OPEN)
    return Section(
        module="tasks",
        key="tasks",
        title="Tasks",
        figures=(
            Figure("open", "Open tasks", open_tasks.count()),
            Figure("overdue", "Overdue", open_tasks.filter(due_on__lt=ctx.today).count()),
        ),
        note="Tasks assigned to the people of this department.",
        path="/tasks/report",
    )
