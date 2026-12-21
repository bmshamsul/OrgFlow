"""Who may see, change and give a task (TSK-03, TSK-04, authorization-model.md).

* See: the creator, the assignee, a watcher, a holder of ``tasks.task.view`` whose scope reaches
  the person the task belongs to (the assignee, or the creator while nobody is assigned), and
  whoever the task's context lets see it (a project member).
* Change or delete: the creator, a holder of ``tasks.task.manage`` with that reach, and whoever the
  context lets manage it. The assignee changes the progress (status, checklist) and comments.
* Give a task to someone: yourself always; anyone else needs ``tasks.task.assign`` reaching them or
  the context's own rule. Where a person works never grants access by itself.
"""

from typing import Any

from django.db.models import Q, QuerySet

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.tasks import contexts
from orgflow.modules.tasks.models import Task

VIEW = "tasks.task.view"
MANAGE = "tasks.task.manage"
ASSIGN = "tasks.task.assign"
CREATE = "tasks.task.create"


def _employee_id(user: Any) -> Any:
    return getattr(user, "employee_id", None)


def subject_employee(task: Task) -> Any:
    """The person a task belongs to for scope purposes."""
    return task.assignee if task.assignee_id else task.creator_employee


def _reaches(user: Any, code: str, task: Task) -> bool:
    employee = subject_employee(task)
    return employee is not None and resolve(user, code).contains_employee(employee)


def _context_says(user: Any, task: Task, which: str) -> bool:
    if not task.context_type:
        return False
    handler = contexts.active(task.context_type)
    if handler is None:
        return False
    check = handler.can_view if which == "view" else handler.can_manage
    return bool(check(user, task.context_id))


def is_watcher(user: Any, task: Task) -> bool:
    mine = _employee_id(user)
    return mine is not None and any(w.employee_id == mine for w in task.watchers.all())


def is_assignee(user: Any, task: Task) -> bool:
    return _employee_id(user) is not None and task.assignee_id == _employee_id(user)


def may_view(user: Any, task: Task) -> bool:
    return (
        task.created_by_id == user.pk
        or is_assignee(user, task)
        or is_watcher(user, task)
        or _reaches(user, VIEW, task)
        or _context_says(user, task, "view")
    )


def may_edit(user: Any, task: Task) -> bool:
    return (
        task.created_by_id == user.pk
        or _reaches(user, MANAGE, task)
        or _context_says(user, task, "manage")
    )


def may_progress(user: Any, task: Task) -> bool:
    """Status, checklist ticks: the assignee as well as anyone who may edit."""
    return is_assignee(user, task) or may_edit(user, task)


def may_target(user: Any, employee: Any, *, context_type: str = "", context_id: str = "") -> bool:
    """May ``user`` give a task (or add a watcher) to ``employee``?

    A task that belongs to an active context (a project) goes only where the context allows
    (project members who are not viewers); the caller's own ``assign`` reach does not widen that.
    """
    if context_type:
        handler = contexts.active(context_type)
        if handler is not None:
            return bool(handler.can_assign(user, context_id, employee.pk))
    if employee.pk == _employee_id(user):
        return True
    return bool(resolve(user, ASSIGN).contains_employee(employee))


def visible(queryset: QuerySet[Task], user: Any) -> QuerySet[Task]:
    """The tasks ``user`` may see (a filter equal to ``may_view``)."""
    mine = _employee_id(user)
    cond = Q(created_by_id=user.pk)
    if mine is not None:
        cond |= Q(assignee_id=mine) | Q(watchers__employee_id=mine)
    reach = resolve(user, VIEW)
    if reach.all:
        return queryset
    if not reach.empty:
        cond |= reach_q(reach)
    for kind in contexts.active_types():
        handler = contexts.active(kind)
        if handler is None:
            continue
        ids = list(handler.viewable(user))
        if ids:
            cond |= Q(context_type=kind, context_id__in=ids)
    return queryset.filter(cond).distinct()


def reach_q(scope: Any) -> Q:
    """Tasks that belong to someone the scope reaches (the assignee, else the creator)."""
    found: Q = (Q(assignee__isnull=False) & scope.employee_q("assignee__")) | (
        Q(assignee__isnull=True) & scope.employee_q("creator_employee__")
    )
    return found
