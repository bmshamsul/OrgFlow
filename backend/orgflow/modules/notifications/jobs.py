"""Background tasks of Notifications: push delivery, receipt checks and cleanup (DR-07)."""

import datetime as dt
from typing import Any

from orgflow.modules.jobs.interface import periodic, task
from orgflow.modules.notifications import push


@task("notifications.push_send", module="notifications", feature="notifications.push")
def push_send(notification_ids: list[str]) -> dict[str, Any]:
    """Send push messages for new notifications (retried on network errors; a retry skips what
    was already sent)."""
    return push.send(notification_ids)


@task(
    "notifications.push_receipts",
    module="notifications",
    feature="notifications.push",
    max_attempts=5,
    backoff=dt.timedelta(minutes=2),
)
def push_receipts(delivery_ids: list[str]) -> int:
    """Check Expo receipts about 15 minutes after sending and switch off unregistered devices."""
    return push.check_receipts(delivery_ids)


@periodic(every=dt.timedelta(days=1))
@task("notifications.push_cleanup", module="notifications", max_attempts=1)
def push_cleanup() -> int:
    """Forget delivery records older than a week and devices switched off for a week."""
    return push.prune()
