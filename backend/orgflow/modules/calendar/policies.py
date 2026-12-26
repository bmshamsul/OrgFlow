"""Who may see and change which events.

- A personal calendar belongs to one person. Nobody else sees its events unless invited to them
  (the Administrator included).
- The organization calendar is seen by everyone who is signed in. ``calendar.organization.manage``
  makes and changes its events.
- A department calendar is seen by the members of that department and its sub-departments (and by
  people whose ``calendar.department.manage`` scope reaches the department). That right makes and
  changes the events of the departments in its scope.
- An invited person sees the event, whichever calendar it is on.
"""

import uuid
from typing import Any

from django.db.models import Q

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.calendar.models import Calendar, Event, Invitation
from orgflow.modules.organization.interface import ancestor_ids

MODULE = "calendar"
EVENTS = "calendar.events"
INVITATIONS = "calendar.invitations"
CREATE = "calendar.event.create"
ORG_MANAGE = "calendar.organization.manage"
DEPT_MANAGE = "calendar.department.manage"
VIEW_DIRECTORY = "people.employee.view"
DIRECTORY_FINDER = "people.directory.view"  # the narrow right every employee holds


def directory_scope(user: Any) -> Any:
    """Whom ``user`` may find to message or invite: the employee directory, or the narrow
    finder right every employee holds."""
    return resolve(user, VIEW_DIRECTORY).union(resolve(user, DIRECTORY_FINDER))


def holds(user: Any, code: str) -> bool:
    return not resolve(user, code).empty


def department_chain(user: Any) -> list[uuid.UUID]:
    employee = getattr(user, "employee", None)
    if employee is None or employee.status != "active" or employee.department_id is None:
        return []
    return [employee.department_id, *ancestor_ids(employee.department_id)]


def visible_q(user: Any) -> Q:
    """Events the user sees: their own calendar, the organization's, their departments' (a
    department's members include those of its sub-departments) and those they are invited to."""
    q = Q(calendar__kind=Calendar.Kind.ORGANIZATION)
    q |= Q(calendar__kind=Calendar.Kind.PERSONAL, calendar__owner_id=user.pk)
    chain = department_chain(user)
    scope = resolve(user, DEPT_MANAGE)
    reach = set(chain) | set(scope.department_ids)
    if scope.all:
        q |= Q(calendar__kind=Calendar.Kind.DEPARTMENT)
    elif reach:
        q |= Q(calendar__kind=Calendar.Kind.DEPARTMENT, calendar__department_id__in=reach)
    q |= Q(pk__in=Invitation.objects.filter(invitee_id=user.pk).values("event_id"))
    return q


def may_see(user: Any, event: Event) -> bool:
    return Event.objects.filter(pk=event.pk).filter(visible_q(user)).exists()


def may_change(user: Any, event: Event) -> bool:
    if event.source_module:
        return False  # kept by its owning module (an interview), never edited here
    calendar = event.calendar
    if calendar.kind == Calendar.Kind.PERSONAL:
        return calendar.owner_id == user.pk and holds(user, CREATE)
    if calendar.kind == Calendar.Kind.ORGANIZATION:
        return holds(user, ORG_MANAGE)
    return resolve(user, DEPT_MANAGE).contains_department(calendar.department_id)


def may_invite(user: Any, event: Event) -> bool:
    return may_change(user, event)
