"""Task rules (TSK-01..08; assumptions in phase-4-implementation-plan.md section 3).

* Anyone with ``tasks.task.create`` makes tasks for themselves. Giving a task to someone else needs
  ``tasks.task.assign`` reaching that person (or the context's own rule, for project tasks).
* Done sets ``completed_at``; reopening clears it. A cancelled task is closed but not completed.
* The assignee hears when a task is given to them and about new comments; the creator and
  watchers hear about comments. Reminders (due tomorrow, overdue) are in ``reminders.py``.
* Deleting a task retires its files.
"""

import datetime as dt
from collections.abc import Mapping, Sequence
from typing import Any
from zoneinfo import ZoneInfo

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction

from orgflow.common import clock
from orgflow.common.errors import (
    NotFound,
    PermissionDenied,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.files.interface import link as link_file
from orgflow.modules.files.interface import links_of, retire
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.notifications.interface import notify
from orgflow.modules.organization.interface import get_organization
from orgflow.modules.people.interface import employee as find_employee
from orgflow.modules.tasks import access
from orgflow.modules.tasks.models import (
    ChecklistItem,
    Task,
    TaskComment,
    TaskList,
    TaskListItem,
    TaskWatcher,
)

MODULE = "tasks"
SUBJECT = "tasks.task"
PURPOSE = "tasks.attachment"
TASKS = "tasks.tasks"
LISTS = "tasks.personal-lists"
STATUSES = [c for c, _ in Task.Status.choices]
PRIORITIES = [c for c, _ in Task.Priority.choices]
OPEN = ("todo", "in_progress", "blocked")
MAX_WATCHERS = 20
MAX_CHECKLIST = 50
MAX_LISTS = 30


def _error(field_name: str, code: str, message: str) -> dict[str, str]:
    return {"field": field_name, "code": code, "message": message}


def _actor(user: Any) -> Actor:
    return Actor(user_id=user.pk) if user is not None else SYSTEM_ACTOR


def today() -> dt.date:
    try:
        zone = ZoneInfo(get_organization().timezone)
    except Exception:
        zone = ZoneInfo("UTC")
    return clock.now().astimezone(zone).date()


def get_task(task_id: Any) -> Task | None:
    try:
        return (
            Task.objects.select_related(
                "assignee", "assignee__department", "assignee__branch", "creator_employee"
            )
            .prefetch_related("watchers", "checklist")
            .filter(pk=task_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _locked(task_id: Any) -> Task:
    try:
        return Task.objects.select_for_update().get(pk=task_id)
    except (Task.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Task not found.") from None


def _snapshot(task: Task) -> dict[str, Any]:
    return {
        "title": task.title,
        "status": task.status,
        "priority": task.priority,
        "due_on": task.due_on,
        "assignee": str(task.assignee_id) if task.assignee_id else None,
    }


# --- cleaning ---------------------------------------------------------------------------------


def _employee_or_error(value: Any, name: str) -> Any:
    found = find_employee(value) if value else None
    if found is None:
        raise ValidationFailed(details=[_error(name, "INVALID", "Choose an active employee.")])
    return found


def _clean(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    errors: list[dict[str, str]] = []
    if "title" in data or creating:
        title = data.get("title")
        if not isinstance(title, str) or not title.strip():
            errors.append(_error("title", "REQUIRED", "Give the task a title."))
        elif len(title.strip()) > 200:
            errors.append(_error("title", "TOO_LONG", "Use at most 200 characters."))
        else:
            clean["title"] = title.strip()
    if "description" in data:
        text = data["description"]
        if not isinstance(text, str) or len(text) > 4000:
            errors.append(_error("description", "INVALID", "Use at most 4000 characters."))
        else:
            clean["description"] = text.strip()
    if "priority" in data:
        if data["priority"] not in PRIORITIES:
            errors.append(_error("priority", "INVALID", "Choose a priority from the list."))
        else:
            clean["priority"] = data["priority"]
    if "status" in data:
        if data["status"] not in STATUSES:
            errors.append(_error("status", "INVALID", "Choose a status from the list."))
        else:
            clean["status"] = data["status"]
    if "due_on" in data:
        raw = data["due_on"]
        if raw in (None, ""):
            clean["due_on"] = None
            clean["due_time"] = None
        else:
            try:
                clean["due_on"] = dt.date.fromisoformat(str(raw))
            except ValueError:
                errors.append(_error("due_on", "INVALID", "Use the format YYYY-MM-DD."))
    if "due_time" in data and "due_time" not in clean:
        raw = data["due_time"]
        if raw in (None, ""):
            clean["due_time"] = None
        else:
            try:
                clean["due_time"] = dt.time.fromisoformat(str(raw)).replace(second=0, microsecond=0)
            except ValueError:
                errors.append(_error("due_time", "INVALID", "Use the format HH:MM."))
    if clean.get("due_time") is not None and clean.get("due_on", data.get("due_on")) in (None, ""):
        if "due_on" in data or creating:
            errors.append(_error("due_time", "INVALID", "A time needs a date."))
    if errors:
        raise ValidationFailed(details=errors)
    return clean


def _clean_checklist(raw: Any) -> list[dict[str, Any]]:
    if not isinstance(raw, list) or len(raw) > MAX_CHECKLIST:
        raise ValidationFailed(
            details=[_error("checklist", "INVALID", f"Use a list of up to {MAX_CHECKLIST} items.")]
        )
    out: list[dict[str, Any]] = []
    for item in raw:
        text = item.get("text") if isinstance(item, Mapping) else None
        done = item.get("done", False) if isinstance(item, Mapping) else False
        if not isinstance(text, str) or not text.strip() or len(text.strip()) > 200:
            raise ValidationFailed(
                details=[_error("checklist", "INVALID", "Each item needs text of up to 200.")]
            )
        if not isinstance(done, bool):
            raise ValidationFailed(
                details=[_error("checklist", "INVALID", "done must be true or false.")]
            )
        ident = item.get("id")
        out.append({"id": str(ident) if ident else None, "text": text.strip(), "done": done})
    return out


def _check_assignee(
    user: Any, assignee_id: Any, *, context_type: str = "", context_id: str = ""
) -> Any:
    if assignee_id in (None, ""):
        return None
    employee = _employee_or_error(assignee_id, "assignee_id")
    if not access.may_target(user, employee, context_type=context_type, context_id=context_id):
        raise ValidationFailed(
            details=[_error("assignee_id", "NOT_ALLOWED", "You cannot give tasks to this person.")]
        )
    return employee


def _set_watchers(
    task: Task, user: Any, ids: Any, *, context_type: str = "", context_id: str = ""
) -> None:
    """Make ``ids`` the watchers. Only people who are newly added are checked, so someone who
    already watches (or has since left) never blocks an unrelated edit."""
    if not isinstance(ids, list) or len(ids) > MAX_WATCHERS:
        raise ValidationFailed(
            details=[_error("watcher_ids", "INVALID", f"Use up to {MAX_WATCHERS} watchers.")]
        )
    existing = {str(w.employee_id): w for w in task.watchers.all()}
    keep: set[str] = set()
    added: list[Any] = []
    for raw in ids:
        if str(raw) in existing:
            keep.add(str(raw))
            continue
        employee = _employee_or_error(raw, "watcher_ids")
        if str(employee.pk) in keep or employee.pk in {e.pk for e in added}:
            continue
        if not access.may_target(user, employee, context_type=context_type, context_id=context_id):
            raise ValidationFailed(
                details=[_error("watcher_ids", "NOT_ALLOWED", "You cannot add this person.")]
            )
        added.append(employee)
    for employee_id, row in existing.items():
        if employee_id not in keep:
            row.delete()
    for employee in added:
        TaskWatcher.objects.create(task=task, employee=employee)


def _tick_checklist(task: Task, raw: Any) -> None:
    """The assignee's checklist edit: only the ticks of existing items may change."""
    items = _clean_checklist(raw)
    existing = list(task.checklist.all())
    same = [i["id"] for i in items] == [str(r.pk) for r in existing] and all(
        i["text"] == r.text for i, r in zip(items, existing, strict=True)
    )
    if not same:
        raise PermissionDenied("You can only tick or untick checklist items.")
    for item, row in zip(items, existing, strict=True):
        if row.done != item["done"]:
            row.done = item["done"]
            row.save(update_fields=["done"])


def _set_checklist(task: Task, raw: Any) -> None:
    items = _clean_checklist(raw)
    existing = {str(i.pk): i for i in task.checklist.all()}
    kept: set[str] = set()
    for position, item in enumerate(items):
        row = existing.get(item["id"] or "")
        if row is not None:
            kept.add(str(row.pk))
            if (row.text, row.done, row.position) != (item["text"], item["done"], position):
                row.text, row.done, row.position = item["text"], item["done"], position
                row.save()
        else:
            ChecklistItem.objects.create(
                task=task, text=item["text"], done=item["done"], position=position
            )
    for ident, row in existing.items():
        if ident not in kept:
            row.delete()


def _users_of(employee_ids: Sequence[Any]) -> list[Any]:
    from orgflow.modules.accounts.interface import active_users_for_employees

    return [u.pk for u in active_users_for_employees(employee_ids)]


def _link(task: Task) -> str:
    return f"/tasks/{task.pk}"


def _tell_assigned(task: Task, by: Any) -> None:
    if task.assignee_id is None or task.assignee_id == getattr(by, "employee_id", None):
        return
    users = [u for u in _users_of([task.assignee_id]) if u != getattr(by, "pk", None)]
    notify(
        users,
        source_module=MODULE,
        kind="tasks.assigned",
        title="A task was assigned to you",
        body=task.title[:300],
        link=_link(task),
        subject_type=SUBJECT,
        subject_id=task.pk,
    )


# --- create, change, delete -------------------------------------------------------------------


@requires_module(MODULE, TASKS)
@transaction.atomic
def create_task(
    data: Mapping[str, Any],
    *,
    user: Any,
    context_type: str = "",
    context_id: str = "",
    default_to_self: bool = True,
) -> Task:
    clean = _clean(data, creating=True)
    own = getattr(user, "employee_id", None)
    if "assignee_id" in data:
        assignee = _check_assignee(
            user, data["assignee_id"], context_type=context_type, context_id=context_id
        )
    else:
        assignee = find_employee(own) if own and default_to_self else None
    creator = find_employee(own) if own else None
    task = Task.objects.create(
        created_by_id=user.pk,
        creator_employee=creator,
        assignee=assignee,
        context_type=context_type,
        context_id=context_id,
        **clean,
    )
    if "watcher_ids" in data:
        _set_watchers(
            task, user, data["watcher_ids"], context_type=context_type, context_id=context_id
        )
    if "checklist" in data:
        _set_checklist(task, data["checklist"])
    record(
        module=MODULE,
        action="task.create",
        entity_type="task",
        entity_id=task.pk,
        actor=_actor(user),
        after=_snapshot(task),
        context={"context": f"{context_type}:{context_id}"} if context_type else {},
    )
    _tell_assigned(task, user)
    return task


def _closing(task: Task, status: str) -> None:
    """Keep ``completed_at`` in step with the status."""
    if status == "done" and task.status != "done":
        task.completed_at = clock.now()
    elif status != "done":
        task.completed_at = None
    task.status = status


@requires_module(MODULE, TASKS)
@transaction.atomic
def update_task(task_id: Any, data: Mapping[str, Any], *, user: Any) -> Task:
    """Change a task. The assignee may change the status and checklist; everything else needs the
    right to edit (creator, manager in scope, context manager)."""
    task = _locked(task_id)
    full = access.may_edit(user, task)
    progress_only = {"status", "checklist"}
    if not full:
        if not access.may_progress(user, task) or not set(data) <= progress_only:
            raise PermissionDenied("You cannot change this task.")
    before = _snapshot(task)
    clean = _clean(data, creating=False)
    status = clean.pop("status", None)
    date_changed = "due_on" in clean and clean["due_on"] != task.due_on
    for name, value in clean.items():
        setattr(task, name, value)
    if date_changed:
        # The reminder memory restarts only when the date really moves.
        task.due_notified_for = None
        task.overdue_reminders = 0
    assigned = False
    raw_assignee = data.get("assignee_id") if "assignee_id" in data else task.assignee_id
    unchanged = (raw_assignee in (None, "") and task.assignee_id is None) or (
        raw_assignee not in (None, "") and str(raw_assignee) == str(task.assignee_id)
    )
    if "assignee_id" in data and not unchanged:
        new = _check_assignee(
            user, data["assignee_id"], context_type=task.context_type, context_id=task.context_id
        )
        task.assignee = new
        task.due_notified_for = None
        task.overdue_reminders = 0
        assigned = True
    if status is not None:
        _closing(task, status)
    if task.due_time is not None and task.due_on is None:
        raise ValidationFailed(details=[_error("due_time", "INVALID", "A time needs a date.")])
    task.save()
    if "watcher_ids" in data:
        _set_watchers(
            task,
            user,
            data["watcher_ids"],
            context_type=task.context_type,
            context_id=task.context_id,
        )
    if "checklist" in data:
        if full:
            _set_checklist(task, data["checklist"])
        else:
            _tick_checklist(task, data["checklist"])
    after = _snapshot(task)
    record(
        module=MODULE,
        action="task.assign" if assigned else "task.update",
        entity_type="task",
        entity_id=task.pk,
        actor=_actor(user),
        before=before,
        after=after,
    )
    if status == "done" and before["status"] != "done":
        record(
            module=MODULE,
            action="task.complete",
            entity_type="task",
            entity_id=task.pk,
            actor=_actor(user),
        )
    if assigned:
        _tell_assigned(task, user)
    return task


@requires_module(MODULE, TASKS)
@transaction.atomic
def delete_task(task_id: Any, *, user: Any) -> None:
    task = _locked(task_id)
    if not access.may_edit(user, task):
        raise PermissionDenied("You cannot delete this task.")
    before, pk = _snapshot(task), task.pk
    for stored in links_of(SUBJECT, pk):
        retire(stored.pk, owner_type=SUBJECT, owner_id=pk, actor=_actor(user))
    task.delete()
    record(
        module=MODULE,
        action="task.delete",
        entity_type="task",
        entity_id=pk,
        actor=_actor(user),
        before=before,
    )


@requires_module(MODULE, TASKS)
@transaction.atomic
def add_comment(task_id: Any, body: Any, *, user: Any) -> TaskComment:
    task = _locked(task_id)
    full = get_task(task.pk)
    if full is None:
        raise NotFound("Not found.")
    if not access.may_view(user, full):
        raise NotFound("Task not found.")
    if not isinstance(body, str) or not body.strip() or len(body) > 2000:
        raise ValidationFailed(
            details=[_error("body", "INVALID", "Write a comment of up to 2000 characters.")]
        )
    made = TaskComment.objects.create(task=task, author_id=user.pk, body=body.strip())
    record(
        module=MODULE,
        action="task.comment",
        entity_type="task",
        entity_id=task.pk,
        actor=_actor(user),
        after={"comment": made.pk},
    )
    people = [e for e in (task.assignee_id, task.creator_employee_id) if e]
    people += [w.employee_id for w in full.watchers.all()]
    recipients = {u for u in _users_of(people) if u != user.pk}
    if task.created_by_id != user.pk:
        recipients.add(task.created_by_id)
    notify(
        recipients,
        source_module=MODULE,
        kind="tasks.comment",
        title="New comment on a task",
        body=task.title[:300],
        link=_link(task),
        subject_type=SUBJECT,
        subject_id=task.pk,
    )
    return made


@requires_module(MODULE, TASKS)
@transaction.atomic
def attach(task_id: Any, file_id: Any, *, user: Any) -> Task:
    task = _locked(task_id)
    full = get_task(task.pk)
    if full is None:
        raise NotFound("Not found.")
    if not access.may_progress(user, full):
        raise PermissionDenied("You cannot add files to this task.")
    if task.status in ("done", "cancelled"):
        raise StateInvalid("Reopen the task to add files.")
    link_file(
        file_id,
        user=user,
        owner_module=MODULE,
        owner_type=SUBJECT,
        owner_id=task.pk,
        purpose=PURPOSE,
    )
    record(
        module=MODULE,
        action="task.attach",
        entity_type="task",
        entity_id=task.pk,
        actor=_actor(user),
        after={"file": str(file_id)},
    )
    return task


def attachments(task_id: Any) -> list[dict[str, Any]]:
    return [
        {"id": f.pk, "name": f.original_name, "size": f.size} for f in links_of(SUBJECT, task_id)
    ]


# --- personal lists ---------------------------------------------------------------------------


def _list_of(user: Any, list_id: Any) -> TaskList:
    try:
        return TaskList.objects.select_for_update().get(pk=list_id, owner_id=user.pk)
    except (TaskList.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("List not found.") from None


def _list_name(data: Mapping[str, Any]) -> str:
    name = data.get("name")
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 100:
        raise ValidationFailed(
            details=[_error("name", "INVALID", "Name the list (up to 100 characters).")]
        )
    return name.strip()


@requires_module(MODULE, LISTS)
@transaction.atomic
def create_list(data: Mapping[str, Any], *, user: Any) -> TaskList:
    name = _list_name(data)
    mine = TaskList.objects.filter(owner_id=user.pk)
    if mine.count() >= MAX_LISTS:
        raise ValidationFailed(
            details=[_error("name", "TOO_MANY", f"Use at most {MAX_LISTS} lists.")]
        )
    position = (mine.order_by("-position").values_list("position", flat=True).first() or 0) + 1
    made = TaskList.objects.create(owner_id=user.pk, name=name, position=position)
    record(
        module=MODULE,
        action="task_list.create",
        entity_type="task_list",
        entity_id=made.pk,
        actor=_actor(user),
        after={"name": name},
    )
    return made


@requires_module(MODULE, LISTS)
@transaction.atomic
def rename_list(list_id: Any, data: Mapping[str, Any], *, user: Any) -> TaskList:
    found = _list_of(user, list_id)
    before = found.name
    found.name = _list_name(data)
    found.save()
    record(
        module=MODULE,
        action="task_list.update",
        entity_type="task_list",
        entity_id=found.pk,
        actor=_actor(user),
        before={"name": before},
        after={"name": found.name},
    )
    return found


@requires_module(MODULE, LISTS)
@transaction.atomic
def delete_list(list_id: Any, *, user: Any) -> None:
    found = _list_of(user, list_id)
    pk, name = found.pk, found.name
    found.delete()
    record(
        module=MODULE,
        action="task_list.delete",
        entity_type="task_list",
        entity_id=pk,
        actor=_actor(user),
        before={"name": name},
    )


@requires_module(MODULE, LISTS)
@transaction.atomic
def reorder_lists(list_ids: Any, *, user: Any) -> list[TaskList]:
    mine = {
        str(row.pk): row for row in TaskList.objects.select_for_update().filter(owner_id=user.pk)
    }
    if not isinstance(list_ids, list) or {str(i) for i in list_ids} != set(mine):
        raise ValidationFailed(
            details=[_error("list_ids", "INVALID", "Send every one of your lists, in order.")]
        )
    for position, ident in enumerate(list_ids):
        row = mine[str(ident)]
        if row.position != position:
            row.position = position
            row.save()
    record(
        module=MODULE,
        action="task_list.update",
        entity_type="task_list",
        entity_id=user.pk,
        actor=_actor(user),
        context={"reordered": len(mine)},
    )
    return list(TaskList.objects.filter(owner_id=user.pk))


@requires_module(MODULE, LISTS)
@transaction.atomic
def add_to_list(list_id: Any, task_id: Any, *, user: Any) -> TaskListItem:
    found = _list_of(user, list_id)
    task = get_task(task_id)
    if task is None or not access.may_view(user, task):
        raise NotFound("Task not found.")
    existing = TaskListItem.objects.filter(task_list=found, task=task).first()
    if existing is not None:
        return existing
    position = (
        found.items.order_by("-position").values_list("position", flat=True).first() or 0
    ) + 1
    made = TaskListItem.objects.create(task_list=found, task=task, position=position)
    record(
        module=MODULE,
        action="task_list.items",
        entity_type="task_list",
        entity_id=found.pk,
        actor=_actor(user),
        after={"added": str(task.pk)},
    )
    return made


@requires_module(MODULE, LISTS)
@transaction.atomic
def remove_from_list(list_id: Any, task_id: Any, *, user: Any) -> None:
    found = _list_of(user, list_id)
    removed, _ = TaskListItem.objects.filter(task_list=found, task_id=task_id).delete()
    if removed:
        record(
            module=MODULE,
            action="task_list.items",
            entity_type="task_list",
            entity_id=found.pk,
            actor=_actor(user),
            after={"removed": str(task_id)},
        )


@requires_module(MODULE, LISTS)
@transaction.atomic
def reorder_items(list_id: Any, task_ids: Any, *, user: Any) -> None:
    found = _list_of(user, list_id)
    items = {str(i.task_id): i for i in found.items.select_for_update()}
    if not isinstance(task_ids, list) or {str(i) for i in task_ids} != set(items):
        raise ValidationFailed(
            details=[_error("task_ids", "INVALID", "Send every task of the list, in order.")]
        )
    for position, ident in enumerate(task_ids):
        row = items[str(ident)]
        if row.position != position:
            row.position = position
            row.save()
    record(
        module=MODULE,
        action="task_list.items",
        entity_type="task_list",
        entity_id=found.pk,
        actor=_actor(user),
        context={"reordered": len(items)},
    )
