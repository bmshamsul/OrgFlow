"""Housekeeping of the queue itself."""

import datetime as dt

from orgflow.modules.jobs import services
from orgflow.modules.jobs.registry import periodic, task


@periodic(every=dt.timedelta(days=1))
@task("jobs.prune", module="jobs", max_attempts=1)
def prune() -> int:
    """Delete finished jobs: succeeded and skipped after 14 days, failed after 90."""
    return services.prune()
