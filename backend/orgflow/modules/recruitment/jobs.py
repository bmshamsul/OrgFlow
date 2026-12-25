"""Background tasks of Recruitment: the data retention for rejected and withdrawn candidates."""

import datetime as dt

from orgflow.modules.jobs.interface import periodic, task
from orgflow.modules.recruitment import candidates


@periodic(every=dt.timedelta(days=1))
@task(
    "recruitment.remove_expired",
    module="recruitment",
    feature="recruitment.candidates",
    max_attempts=1,
)
def remove_expired() -> int:
    """Remove the personal data of candidates whose process ended long enough ago."""
    return candidates.remove_expired()
