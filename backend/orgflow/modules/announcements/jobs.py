"""Background tasks of Announcements: scheduled announcements are published when due."""

import datetime as dt

from orgflow.modules.announcements import services
from orgflow.modules.jobs.interface import periodic, task


@periodic(every=dt.timedelta(minutes=5))
@task(
    "announcements.publish_due",
    module="announcements",
    feature="announcements.announcements",
    max_attempts=1,
)
def publish_due() -> int:
    """Publish scheduled announcements whose time has come and tell their audience."""
    return services.publish_due()
