"""Public interface of the ``tasks`` module.

Another module attaches tasks to its own records with a context type and id (``projects.project``,
the project id). Tasks never imports that module: the owner registers a ``TaskContext`` and calls
the functions below.
"""

from collections.abc import Collection
from typing import Any

from django.db import transaction
from django.db.models import Count, Q

from orgflow.modules.audit.interface import Actor, record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.tasks import bodies, selectors, services
from orgflow.modules.tasks.contexts import TaskContext, register_context
from orgflow.modules.tasks.models import Task


@requires_module(services.MODULE, services.TASKS)
def create_in_context(
    data: dict[str, Any], *, user: Any, context_type: str, context_id: str
) -> dict[str, Any]:
    """Make a task that belongs to a context record. The caller has already decided that ``user``
    may add tasks there; giving it to someone is still checked by the context's own rule."""
    task = services.create_task(
        data,
        user=user,
        context_type=context_type,
        context_id=str(context_id),
        default_to_self=False,
    )
    return bodies.body(
        selectors.tasks().get(pk=task.pk), bodies.prepare([task], user, detail=True), detail=True
    )


@requires_module(services.MODULE, services.TASKS)
def tasks_in_context(user: Any, context_type: str, context_id: str) -> list[dict[str, Any]]:
    """Every task of a context (the caller has decided that ``user`` may see them)."""
    rows = list(selectors.tasks().filter(context_type=context_type, context_id=str(context_id)))
    shown = bodies.prepare(rows, user)
    return [bodies.body(t, shown) for t in rows]


@requires_module(services.MODULE, services.TASKS)
def context_stats(
    context_type: str, context_ids: Collection[str], today: Any
) -> dict[str, dict[str, int]]:
    """Per context id: all tasks, done, cancelled, overdue (cancelled tasks do not count)."""
    rows = (
        Task.objects.filter(context_type=context_type, context_id__in=[str(i) for i in context_ids])
        .exclude(status="cancelled")
        .values("context_id")
        .annotate(
            total=Count("id"),
            done=Count("id", filter=Q(status="done")),
            overdue=Count("id", filter=Q(status__in=services.OPEN, due_on__lt=today)),
        )
    )
    found = {r["context_id"]: {k: r[k] for k in ("total", "done", "overdue")} for r in rows}
    return {str(i): found.get(str(i), {"total": 0, "done": 0, "overdue": 0}) for i in context_ids}


def seed_demo_task(**fields: Any) -> None:
    """Demo data only (development and test databases): a task written directly, without audit
    and while the module is off, so a seed can give another module's records their tasks."""
    from django.conf import settings

    if settings.ORGFLOW_ENV not in ("development", "test"):
        raise RuntimeError("seed_demo_task runs only when ORGFLOW_ENV is development or test.")
    Task.objects.create(**fields)


@requires_module(services.MODULE, services.TASKS)
def context_task_count(context_type: str, context_id: str) -> int:
    """Every task of a context, whatever its status."""
    return Task.objects.filter(context_type=context_type, context_id=str(context_id)).count()


@requires_module(services.MODULE, services.TASKS)
def context_workload(
    context_type: str, context_ids: Collection[str], today: Any
) -> list[dict[str, Any]]:
    """Open, done and overdue tasks per assignee across some contexts (unassigned under
    ``None``), in one query."""
    rows = (
        Task.objects.filter(context_type=context_type, context_id__in=[str(i) for i in context_ids])
        .exclude(status="cancelled")
        .values("assignee_id")
        .annotate(
            open=Count("id", filter=Q(status__in=services.OPEN)),
            done=Count("id", filter=Q(status="done")),
            overdue=Count("id", filter=Q(status__in=services.OPEN, due_on__lt=today)),
        )
    )
    return [dict(r) for r in rows]


@requires_module(services.MODULE, services.TASKS)
@transaction.atomic
def unassign_open_in_context(
    context_type: str, context_id: str, employee_id: Any, *, actor: Actor
) -> int:
    """A person left the context: their open tasks there become unassigned."""
    rows = list(
        Task.objects.select_for_update().filter(
            context_type=context_type,
            context_id=str(context_id),
            assignee_id=employee_id,
            status__in=services.OPEN,
        )
    )
    for task in rows:
        task.assignee = None
        task.save(update_fields=["assignee"])
        record(
            module=services.MODULE,
            action="task.assign",
            entity_type="task",
            entity_id=task.pk,
            actor=actor,
            before={"assignee": str(employee_id)},
            after={"assignee": None},
            context={"reason": "left_context"},
        )
    return len(rows)


__all__ = [
    "TaskContext",
    "context_stats",
    "context_task_count",
    "seed_demo_task",
    "context_workload",
    "create_in_context",
    "register_context",
    "tasks_in_context",
    "unassign_open_in_context",
]
