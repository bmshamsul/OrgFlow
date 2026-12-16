"""The task report (TSK-08, RPT-07 for projects uses the same counts): tasks by status, assignee,
department or priority, with the open, done and overdue counts."""

import csv
import datetime as dt
import io
from typing import Any

from django.db.models import QuerySet

from orgflow.common.tabular import csv_cell
from orgflow.modules.tasks.models import Task
from orgflow.modules.tasks.services import OPEN

GROUPS = ("status", "assignee", "department", "priority")


def summary(queryset: QuerySet[Task], day: dt.date, group: str) -> dict[str, Any]:
    grouped: dict[Any, dict[str, Any]] = {}
    key: Any
    label: str
    for task in queryset.exclude(status="cancelled").select_related(
        "assignee", "assignee__department", "creator_employee"
    ):
        if group == "status":
            key, label = task.status, Task.Status(task.status).label
        elif group == "priority":
            key, label = task.priority, Task.Priority(task.priority).label
        elif group == "assignee":
            key = task.assignee_id
            label = task.assignee.full_name if task.assignee else "Not assigned"
        else:
            owner = task.assignee or task.creator_employee
            department = owner.department if owner else None
            key = department.pk if department else None
            label = department.name if department else "No department"
        row = grouped.setdefault(
            key,
            {"key": str(key or ""), "label": label, "total": 0, "open": 0, "done": 0, "overdue": 0},
        )
        row["total"] += 1
        if task.status in OPEN:
            row["open"] += 1
            if task.due_on and task.due_on < day:
                row["overdue"] += 1
        elif task.status == "done":
            row["done"] += 1
    rows = sorted(grouped.values(), key=lambda r: r["label"])
    return {
        "group": group,
        "rows": rows,
        "totals": {k: sum(r[k] for r in rows) for k in ("total", "open", "done", "overdue")},
    }


def to_csv(report: dict[str, Any]) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow([report["group"].capitalize(), "Tasks", "Open", "Done", "Overdue"])
    for row in report["rows"]:
        writer.writerow(
            [csv_cell(row["label"]), row["total"], row["open"], row["done"], row["overdue"]]
        )
    t = report["totals"]
    writer.writerow(["Total", t["total"], t["open"], t["done"], t["overdue"]])
    return buffer.getvalue()
