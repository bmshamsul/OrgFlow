"""Background tasks of the file store."""

import datetime as dt

from orgflow.modules.files import services
from orgflow.modules.jobs.interface import periodic, task


@periodic(every=dt.timedelta(days=1))
@task("files.purge_unlinked", module="files", max_attempts=2)
def purge_unlinked() -> int:
    """Remove uploads that were never attached to a record."""
    return services.purge_unlinked(older_than_hours=services.PURGE_AFTER_HOURS)
