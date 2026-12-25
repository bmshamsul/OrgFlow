"""Background tasks of Performance: one reminder per step when its due date is near."""

import datetime as dt

from orgflow.modules.jobs.interface import periodic, task
from orgflow.modules.performance import reminders


@periodic(every=dt.timedelta(days=1))
@task(
    "performance.send_reminders",
    module="performance",
    feature="performance.cycles",
    max_attempts=1,
)
def send_reminders() -> int:
    """Tell whoever a review is waiting for when its step is due within two days (or late)."""
    return reminders.send_due()
