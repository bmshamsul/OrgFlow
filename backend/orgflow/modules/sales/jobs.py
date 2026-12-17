"""Background tasks of Sales: quotations that passed their valid-until date expire."""

import datetime as dt

from orgflow.modules.jobs.interface import periodic, task
from orgflow.modules.sales import quotations


@periodic(every=dt.timedelta(hours=6))
@task("sales.expire_quotations", module="sales", feature="sales.quotations", max_attempts=1)
def expire_quotations() -> int:
    """Sent quotations past their valid-until date become expired; the owner is told once."""
    return quotations.expire_due()
