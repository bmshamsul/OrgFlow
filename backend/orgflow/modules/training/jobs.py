"""Background tasks of Training: the day-before session reminders and the daily certificate check.
Both are skipped (with the reason recorded) while the module or the feature is off."""

import datetime as dt

from orgflow.modules.jobs.interface import periodic, task
from orgflow.modules.training import reminders


@periodic(every=dt.timedelta(days=1))
@task(
    "training.session_reminders",
    module="training",
    feature="training.catalogue",
    max_attempts=1,
)
def session_reminders() -> int:
    """Remind the enrolled the day before their session."""
    return reminders.send_session_reminders()


@periodic(every=dt.timedelta(days=1))
@task(
    "training.certificate_check",
    module="training",
    feature="training.certificates",
    max_attempts=1,
)
def certificate_check() -> int:
    """Refresh expired certificates and warn about those that run out within 30 days."""
    return reminders.check_certificates()
