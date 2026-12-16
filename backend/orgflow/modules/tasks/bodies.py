"""How a task is shown (list rows and detail). One ``Shown`` per page holds the lookups, so a page
of tasks runs no query per row."""

import datetime as dt
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any

from orgflow.modules.accounts.interface import user_labels
from orgflow.modules.files.interface import links_of_many
from orgflow.modules.tasks import access, contexts, services
from orgflow.modules.tasks.models import Task


@dataclass
class Shown:
    user: Any
    today: dt.date
    labels: Mapping[tuple[str, str], str]
    creators: Mapping[Any, str]
    files: Mapping[str, list[Any]] = field(default_factory=dict)
    managed: dict[tuple[str, str], bool] = field(default_factory=dict)

    def context_manages(self, task: Task) -> bool:
        if not task.context_type:
            return False
        key = (task.context_type, task.context_id)
        if key not in self.managed:
            handler = contexts.active(task.context_type)
            self.managed[key] = bool(handler and handler.can_manage(self.user, task.context_id))
        return self.managed[key]


def prepare(rows: Iterable[Task], user: Any, *, detail: bool = False) -> Shown:
    rows = list(rows)
    pairs = {(t.context_type, t.context_id) for t in rows if t.context_type}
    people = {t.created_by_id for t in rows}
    if detail:
        people |= {c.author_id for t in rows for c in t.comments.all()}
    creators = user_labels(people)
    files = links_of_many(services.SUBJECT, [t.pk for t in rows]) if detail else {}
    return Shown(user, services.today(), contexts.labels(pairs), creators, files)


def _person(e: Any) -> dict[str, Any] | None:
    if e is None:
        return None
    return {"id": e.pk, "employee_code": e.employee_code, "full_name": e.full_name}


def _may_edit(task: Task, shown: Shown) -> bool:
    return (
        task.created_by_id == shown.user.pk
        or access._reaches(shown.user, access.MANAGE, task)
        or shown.context_manages(task)
    )


def body(task: Task, shown: Shown, *, detail: bool = False) -> dict[str, Any]:
    items = list(task.checklist.all())
    can_edit = _may_edit(task, shown)
    label = shown.labels.get((task.context_type, task.context_id))
    data: dict[str, Any] = {
        "id": task.pk,
        "title": task.title,
        "status": task.status,
        "priority": task.priority,
        "due_on": task.due_on,
        "due_time": task.due_time.strftime("%H:%M") if task.due_time else None,
        "is_overdue": bool(
            task.due_on and task.due_on < shown.today and task.status in services.OPEN
        ),
        "completed_at": task.completed_at,
        "assignee": _person(task.assignee),
        "created_by": {
            "id": task.created_by_id,
            "name": shown.creators.get(task.created_by_id, ""),
        },
        "context": {"type": task.context_type, "id": task.context_id, "label": label}
        if task.context_type and label is not None
        else None,
        "checklist_total": len(items),
        "checklist_done": sum(1 for i in items if i.done),
        "can_edit": can_edit,
        "can_progress": can_edit or access.is_assignee(shown.user, task),
        "created_at": task.created_at,
    }
    if detail:
        data["description"] = task.description
        data["watchers"] = [_person(w.employee) for w in task.watchers.all()]
        data["checklist"] = [{"id": i.pk, "text": i.text, "done": i.done} for i in items]
        data["comments"] = [
            {
                "id": c.pk,
                "author": {"id": c.author_id, "name": shown.creators.get(c.author_id, "")},
                "body": c.body,
                "created_at": c.created_at,
            }
            for c in task.comments.all()
        ]
        data["attachments"] = [
            {"id": f.pk, "name": f.original_name, "size": f.size}
            for f in shown.files.get(str(task.pk), [])
        ]
    return data
