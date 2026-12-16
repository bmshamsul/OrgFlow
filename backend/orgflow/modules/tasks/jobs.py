"""Background tasks of Tasks: reminders (notifications only)."""

import datetime as dt

from orgflow.modules.jobs.interface import periodic, task
from orgflow.modules.tasks import reminders


@periodic(every=dt.timedelta(hours=1))
@task("tasks.reminders", module="tasks", feature="tasks.tasks", max_attempts=1)
def task_reminders() -> int:
    """Tasks due tomorrow, and overdue ones."""
    return reminders.remind()
