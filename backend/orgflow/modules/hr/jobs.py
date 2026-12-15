"""Background tasks of HR: reminders (notifications only)."""

import datetime as dt

from orgflow.modules.hr import reminders
from orgflow.modules.jobs.interface import periodic, task


@periodic(every=dt.timedelta(hours=1))
@task("hr.onboarding_reminders", module="hr", feature="hr.onboarding", max_attempts=1)
def onboarding_reminders() -> int:
    """Onboarding tasks due today or tomorrow, and overdue ones."""
    return reminders.remind_onboarding()


@periodic(every=dt.timedelta(hours=6))
@task("hr.document_expiry_reminders", module="hr", feature="hr.documents", max_attempts=1)
def document_expiry_reminders() -> int:
    """Documents that expire within 30 days, and within 7 days."""
    return reminders.remind_document_expiry()
