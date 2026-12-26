"""Who may see which training record.

A person's training records (enrolments, requests, certificates) belong to:

* the person;
* the people above them in the reporting line (the team view: everyone who reports to them,
  directly or through others);
* holders of ``training.enrolment.manage`` whose scope reaches the person (HR).
  ``training.report.view`` adds the aggregated report, never a record.

The trainer of a session also sees that session's roster, because they record its attendance.
Anyone else gets 404, never 403, for a record they may not read.
"""

from typing import Any

from django.db.models import Q

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.people.interface import reports_of
from orgflow.modules.training.config import ENROL


def employee_id_of(user: Any) -> Any:
    return getattr(user, "employee_id", None)


def team_ids(user: Any) -> list[Any]:
    """Everyone who reports to the person, directly or through others (active people)."""
    me = employee_id_of(user)
    return reports_of(me) if me is not None else []


def manages(user: Any, employee: Any) -> bool:
    """Holds the enrolment right over this employee (HR). Never over oneself."""
    if employee_id_of(user) == employee.pk:
        return False
    return resolve(user, ENROL).contains_employee(employee)


def in_reach(user: Any, employee: Any) -> bool:
    """The enrolment right reaches this employee (oneself included: reach is not permission)."""
    return resolve(user, ENROL).contains_employee(employee)


def is_above(user: Any, employee: Any) -> bool:
    me = employee_id_of(user)
    return me is not None and employee.pk in set(reports_of(me))


def may_see(user: Any, employee: Any) -> bool:
    return (
        employee_id_of(user) == employee.pk or is_above(user, employee) or manages(user, employee)
    )


def visible_q(user: Any, prefix: str = "employee__") -> Q:
    """Rows (of a model with an employee behind ``prefix``) the person may read."""
    reach = resolve(user, ENROL)
    if reach.all:
        return Q()
    q = Q(pk__in=[])
    me = employee_id_of(user)
    if me is not None:
        q |= Q(**{f"{prefix}id": me})
        team = reports_of(me)
        if team:
            q |= Q(**{f"{prefix}id__in": team})
    if not reach.empty:
        q |= reach.employee_q(prefix)
    return q


def hr_q(user: Any, prefix: str = "employee__") -> Q:
    """Only the part of ``visible_q`` that comes from the enrolment right, and never one's own."""
    reach = resolve(user, ENROL)
    me = employee_id_of(user)
    if reach.all:
        return ~Q(**{f"{prefix}id": me}) if me is not None else Q()
    if reach.empty:
        return Q(pk__in=[])
    q = reach.employee_q(prefix)
    return q & ~Q(**{f"{prefix}id": me}) if me is not None else q


def is_hr(user: Any) -> bool:
    return not resolve(user, ENROL).empty
