"""Background tasks of Attendance."""

import datetime as dt

from orgflow.modules.attendance import explanations, outcomes, reminders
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


@periodic(every=dt.timedelta(hours=1))
@task(
    "attendance.explanations_housekeeping",
    module="attendance",
    feature="attendance.explanations",
    max_attempts=1,
)
def explanations_housekeeping() -> int:
    """Expire explanations nobody decided before their deadline, then ask people for the ones
    the rules need (once per day and kind)."""
    expired = explanations.expire_overdue()
    return expired + explanations.send_prompts()


@periodic(every=dt.timedelta(hours=1))
@task("attendance.refresh_outcomes", module="attendance", max_attempts=1)
def refresh_outcomes() -> int:
    """Recompute what the last weeks mean for pay (records, leave, holidays and deadlines move)."""
    return outcomes.refresh_recent()
