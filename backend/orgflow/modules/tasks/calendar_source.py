"""What Tasks puts on the Calendar: the viewer's own open tasks with a due date. Calendar never
imports Tasks; this is registered with the Calendar interface in ``apps.ready`` and asked only
while Tasks is enabled."""

import datetime as dt
from typing import Any

from orgflow.modules.tasks.models import Task

OPEN = ("todo", "in_progress", "blocked")


def due_tasks(user: Any, start: dt.date, end: dt.date) -> list[dict[str, Any]]:
    employee_id = getattr(user, "employee_id", None)
    if employee_id is None:
        return []
    rows = Task.objects.filter(
        assignee_id=employee_id, status__in=OPEN, due_on__range=(start, end)
    ).order_by("due_on", "due_time", "id")[:500]
    return [
        {
            "id": t.pk,
            "title": t.title,
            "due_on": t.due_on,
            "due_time": t.due_time.isoformat(timespec="minutes") if t.due_time else None,
            "link": f"/tasks/{t.pk}",
        }
        for t in rows
    ]
