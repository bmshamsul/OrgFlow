"""Background tasks of Calendar: reminders, once per occurrence."""

import datetime as dt

from orgflow.modules.calendar import services
from orgflow.modules.jobs.interface import periodic, task


@periodic(every=dt.timedelta(minutes=5))
@task("calendar.reminders", module="calendar", feature="calendar.events", max_attempts=1)
def send_reminders() -> int:
    """Remind people of events that are about to start, and forget old reminder records."""
    sent = services.send_due_reminders()
    services.forget_old_reminders()
    return sent
