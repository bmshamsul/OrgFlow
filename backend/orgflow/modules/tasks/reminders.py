"""Task reminders (NTF-04): due tomorrow (once per due date) and overdue (once a day, three times
at most). Each task remembers what was sent, so repeating the job never repeats a reminder, and a
task is reminded at most once per day. The assignee is reminded; an unassigned task goes to its
creator."""

import datetime as dt
from typing import Any

from django.db import transaction
from django.db.models import Q

from orgflow.common import clock
from orgflow.common.errors import FeatureDisabled, ModuleDisabled
from orgflow.modules.accounts.interface import active_user_for_employee, active_users_by_ids
from orgflow.modules.notifications.interface import notify
from orgflow.modules.tasks.models import Task
from orgflow.modules.tasks.services import MODULE, OPEN, SUBJECT, today

MAX_OVERDUE_REMINDERS = 3
BATCH = 500


def _recipient(task: Task) -> Any:
    if task.assignee_id:
        return active_user_for_employee(task.assignee_id)
    users = active_users_by_ids([task.created_by_id])
    return users[0] if users else None


def remind() -> int:
    day = today()
    base = (
        Task.objects.filter(status__in=OPEN, due_on__isnull=False)
        .filter(due_on__lte=day + dt.timedelta(days=1))
        .exclude(reminded_on=day)
        .filter(
            Q(due_on=day + dt.timedelta(days=1)) & ~Q(due_notified_for=day + dt.timedelta(days=1))
            | Q(due_on__lt=day, overdue_reminders__lt=MAX_OVERDUE_REMINDERS)
        )
        .order_by("due_on", "id")
    )
    sent = 0
    after: tuple[Any, Any] | None = None
    while True:
        queryset = base
        if after is not None:
            queryset = queryset.filter(Q(due_on__gt=after[0]) | Q(due_on=after[0], id__gt=after[1]))
        batch = list(queryset.values_list("id", "due_on")[:BATCH])
        if not batch:
            return sent
        after = (batch[-1][1], batch[-1][0])
        for pk, _due in batch:
            sent += _remind_one(pk, day)


def _remind_one(pk: Any, day: dt.date) -> int:
    with transaction.atomic():
        task = (
            Task.objects.select_for_update(skip_locked=True, of=("self",))
            .filter(pk=pk, status__in=OPEN)
            .first()
        )
        if task is None or task.due_on is None or task.reminded_on == day:
            return 0
        overdue = task.due_on < day
        tomorrow = task.due_on == day + dt.timedelta(days=1)
        if overdue and task.overdue_reminders >= MAX_OVERDUE_REMINDERS:
            return 0
        if tomorrow and task.due_notified_for == task.due_on:
            return 0
        if not (overdue or tomorrow):
            return 0
        user = _recipient(task)
        if user is None:
            return 0
        try:
            created = notify(
                [user],
                source_module=MODULE,
                kind="tasks.overdue" if overdue else "tasks.due_tomorrow",
                title="A task is overdue" if overdue else "A task is due tomorrow",
                body=f"{task.title} (due {task.due_on:%d %b %Y})"[:300],
                link=f"/tasks/{task.pk}",
                subject_type=SUBJECT,
                subject_id=task.pk,
            )
        except (ModuleDisabled, FeatureDisabled):
            return 0  # nothing is sent while notifications are off; the next run tries again
        if not created:
            return 0
        if overdue:
            task.overdue_reminders += 1
        else:
            task.due_notified_for = task.due_on
        task.reminded_on = day
        task.updated_at = clock.now()
        task.save(update_fields=["overdue_reminders", "due_notified_for", "reminded_on"])
        return 1
