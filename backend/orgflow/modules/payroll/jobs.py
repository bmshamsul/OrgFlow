"""Background tasks of Payroll: calculating a large run and generating payslips."""

import datetime as dt
from typing import Any

from orgflow.common.errors import DomainError
from orgflow.modules.accounts.interface import active_users_by_ids
from orgflow.modules.audit.interface import Actor
from orgflow.modules.jobs.interface import PermanentError, periodic, task
from orgflow.modules.payroll import payslips, runs
from orgflow.modules.payroll.models import PayrollRun


def _user(user_id: str) -> Any:
    found = active_users_by_ids([user_id]) if user_id else []
    return found[0] if found else None


@task("payroll.calculate_run", module="payroll", feature="payroll.runs", max_attempts=1)
def calculate_run(run_id: str, user_id: str = "") -> int:
    """Calculate a run that is too large for the request (more than ``runs.SYNC_LIMIT`` people)."""
    user = _user(user_id)
    try:
        run = runs.calculate_now(
            run_id, user=user, actor=Actor(user_id=user.pk) if user is not None else Actor()
        )
    except DomainError as exc:
        reason = exc.details[0]["message"] if exc.details else exc.message
        runs.fail_calculation(run_id, reason)
        raise PermanentError(reason) from None
    except Exception:
        runs.fail_calculation(run_id, "The calculation failed; try again or ask an administrator.")
        raise
    return run.employee_count


@task("payroll.publish_payslips", module="payroll", feature="payroll.payslips", max_attempts=3)
def publish_payslips(run_id: str, user_id: str) -> int:
    """Generate the payslip PDFs of a finalized run that have none yet and tell the employees."""
    user = _user(user_id)
    if user is None:
        raise PermanentError("The person who published the payslips is no longer active.")
    run = runs.get_run(run_id)
    if run is None or run.status != PayrollRun.Status.FINALIZED:
        raise PermanentError("The payroll run is not finalized.")
    return payslips.publish_pending(run, user)


@periodic(every=dt.timedelta(minutes=10))
@task("payroll.reconcile_runs", module="payroll", feature="payroll.runs", max_attempts=1)
def reconcile_runs() -> int:
    """Return runs whose calculation job ended without finishing to draft (safety net)."""
    return runs.reconcile_calculating()
