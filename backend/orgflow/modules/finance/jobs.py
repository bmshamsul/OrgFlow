"""Background tasks of Finance: reminders (notifications only)."""

import datetime as dt

from orgflow.modules.finance import reminders
from orgflow.modules.jobs.interface import periodic, task


@periodic(every=dt.timedelta(hours=6))
@task("finance.remind_advances", module="finance", feature="finance.advances", max_attempts=1)
def remind_advances() -> int:
    """Employees whose advance is past its settlement date (a week apart, four at most)."""
    return reminders.remind_overdue_advances()


@periodic(every=dt.timedelta(hours=1))
@task("finance.budget_thresholds", module="finance", feature="finance.budgets", max_attempts=1)
def budget_thresholds() -> int:
    """Budget owners whose line reached 80% or 100% of its allocation."""
    return reminders.check_budget_thresholds()
