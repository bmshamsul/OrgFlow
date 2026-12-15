"""Background tasks of the approval engine."""

import datetime as dt

from orgflow.modules.approvals import reminders, services
from orgflow.modules.jobs.interface import periodic, task


@periodic(every=dt.timedelta(hours=1))
@task("approvals.reroute_unavailable", module="approvals", max_attempts=1)
def reroute_unavailable() -> int:
    """Move open steps from approvers who are on leave today up the reporting line."""
    return services.reroute_unavailable()


@periodic(every=dt.timedelta(hours=1))
@task("approvals.remind_waiting", module="approvals", max_attempts=1)
def remind_waiting() -> int:
    """Remind approvers of requests that have waited more than two working days."""
    return reminders.remind_waiting()
