"""Read queries for tasks. Visibility is applied by ``access.visible``."""

import datetime as dt
import uuid
from typing import Any

from django.db.models import Count, Q, QuerySet

from orgflow.modules.tasks import access
from orgflow.modules.tasks.models import Task, TaskList

VIEWS = ("today", "upcoming", "overdue", "assigned_by_me", "watching", "list", "all")


def tasks() -> QuerySet[Task]:
    return Task.objects.select_related(
        "assignee", "assignee__department", "assignee__branch", "creator_employee"
    ).prefetch_related("checklist", "watchers__employee")


def mine(user: Any, view: str, day: dt.date, *, list_id: Any = None) -> QuerySet[Task]:
    """The caller's own tasks by view: today, upcoming, overdue (tasks assigned to them and still
    open), assigned_by_me (made by them for someone else), watching, a personal list, or all."""
    employee: Any = getattr(user, "employee_id", None)
    queryset = tasks()
    open_ = Q(status__in=("todo", "in_progress", "blocked"))
    if view == "list":
        # A list never outlives the right to see its tasks (removed watcher, reassigned task,
        # narrowed scope): the same filter as everywhere else applies.
        return access.visible(
            queryset.filter(list_items__task_list_id=list_id, list_items__task_list__owner=user),
            user,
        ).order_by("list_items__position", "id")
    if view == "assigned_by_me":
        return (
            queryset.filter(created_by=user)
            .exclude(assignee_id=employee)
            .order_by("due_on", "-created_at")
        )
    if view == "watching":
        return queryset.filter(watchers__employee_id=employee or uuid.UUID(int=0)).distinct()
    ours = Q(assignee_id=employee) if employee else Q(pk__in=[])
    if view == "all":
        return queryset.filter(ours | Q(created_by=user)).distinct()
    queryset = queryset.filter(ours, open_)
    if view == "today":
        return queryset.filter(due_on=day)
    if view == "overdue":
        return queryset.filter(due_on__lt=day)
    return queryset.filter(Q(due_on__gt=day) | Q(due_on__isnull=True))


def visible_count(row: TaskList, user: Any) -> int:
    """How many tasks of a list the user may still see."""
    seen = access.visible(Task.objects.all(), user).values("pk")
    return row.items.filter(task_id__in=seen).count()


def lists_of(user: Any) -> QuerySet[TaskList]:
    seen = access.visible(Task.objects.all(), user).values("pk")
    return (
        TaskList.objects.filter(owner=user)
        .annotate(count=Count("items", filter=Q(items__task_id__in=seen)))
        .order_by("position", "created_at", "id")
    )
