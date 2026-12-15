"""Background tasks of Attendance."""

import datetime as dt

from orgflow.modules.attendance import reminders
from orgflow.modules.attendance.records import auto_close
from orgflow.modules.jobs.interface import periodic, task


@periodic(every=dt.timedelta(hours=1))
@task("attendance.auto_close", module="attendance", feature="attendance.checkin", max_attempts=1)
def close_open_checkins() -> int:
    """Close check-ins left open longer than the configured number of hours."""
    result = auto_close()
    return result if isinstance(result, int) else 0


@periodic(every=dt.timedelta(minutes=15))
@task(
    "attendance.checkout_reminders",
    module="attendance",
    feature="attendance.checkin",
    max_attempts=1,
)
def checkout_reminders() -> int:
    """Remind people who are still checked in two hours after their shift ended."""
    return reminders.remind_checkout()
