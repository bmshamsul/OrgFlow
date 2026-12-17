"""Who may write, change, see and read what in Announcements.

The audience of an announcement is the publisher's targeting. It is not access: where someone
works never opens another module's data. Here it only decides who is told and who may read this
one announcement, and it is evaluated live (a person who moves to another department stops seeing
what was aimed at the old one and starts seeing what is aimed at the new one).

Three rights, all scoped, none in the Administrator baseline:

- ``publish``: write announcements and publish them to people within the scope. Organization scope
  may address everyone, access levels and any person; a narrower scope may address only the
  departments and branches (and people) it reaches.
- ``manage``: change, archive and attach files to announcements whose author is in scope.
- ``report.view``: read status of announcements whose author is in scope.

The author always keeps their own announcements (publish right needed to write new ones).
"""

import datetime as dt
import uuid
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db.models import Q

from orgflow.common import clock
from orgflow.modules.accounts.interface import ScopeSet, resolve
from orgflow.modules.announcements.models import Announcement, AnnouncementTarget
from orgflow.modules.organization.interface import ancestor_ids

MODULE = "announcements"
FEATURE = "announcements.announcements"
PUBLISH = "announcements.announcement.publish"
MANAGE = "announcements.announcement.manage"
REPORT_VIEW = "announcements.report.view"
ATTACHMENT_PURPOSE = "announcements.attachment"
ATTACHMENT_OWNER = "announcements.announcement"


def holds(user: Any, code: str) -> bool:
    return not resolve(user, code).empty


# --- who the announcement belongs to ------------------------------------------------------------


def scope_q(scope: ScopeSet, prefix: str = "") -> Q:
    """Announcements whose author is reached by ``scope`` (through the placement saved with the
    announcement)."""
    if scope.all:
        return Q()
    q = Q(pk__in=[])
    if scope.employee_ids:
        q |= Q(**{f"{prefix}author_employee_id__in": scope.employee_ids})
    if scope.department_ids:
        q |= Q(**{f"{prefix}department_id__in": scope.department_ids})
    if scope.branch_ids:
        q |= Q(**{f"{prefix}branch_id__in": scope.branch_ids})
    if scope.own_user and scope.user_id is not None:
        q |= Q(**{f"{prefix}author_id": scope.user_id})
    return q


def scope_reaches(scope: ScopeSet, ann: Announcement) -> bool:
    return (
        scope.all
        or ann.author_employee_id in scope.employee_ids
        or ann.department_id in scope.department_ids
        or ann.branch_id in scope.branch_ids
        or (scope.own_user and ann.author_id == scope.user_id)
    )


def may_change(user: Any, ann: Announcement) -> bool:
    """The author (who still holds the publish right) or a manager whose scope reaches it."""
    if ann.author_id == user.pk and holds(user, PUBLISH):
        return True
    return scope_reaches(resolve(user, MANAGE), ann)


def may_publish(user: Any, ann: Announcement) -> bool:
    """Only the author publishes (their rights decide who may be addressed), and only while they
    still hold the publish right."""
    return ann.author_id == user.pk and holds(user, PUBLISH)


def may_see_as_staff(user: Any, ann: Announcement) -> bool:
    """Author, manager or report viewer: sees the announcement even outside its audience."""
    if ann.author_id == user.pk:
        return True
    return scope_reaches(resolve(user, MANAGE), ann) or scope_reaches(
        resolve(user, REPORT_VIEW), ann
    )


def may_see_report(user: Any, ann: Announcement) -> bool:
    if ann.author_id == user.pk and holds(user, PUBLISH):
        return True
    return scope_reaches(resolve(user, REPORT_VIEW), ann) or scope_reaches(
        resolve(user, MANAGE), ann
    )


def staff_q(user: Any) -> Q:
    """Announcements the user sees as author, manager or report viewer."""
    q = Q(author_id=user.pk)
    for code in (MANAGE, REPORT_VIEW):
        scope = resolve(user, code)
        if not scope.empty:
            q |= scope_q(scope)
    return q


# --- who may be addressed -----------------------------------------------------------------------


def addressable(user: Any, kind: str, target_ids: list[uuid.UUID]) -> bool:
    """Whether ``user`` may address the given targets of one kind with the publish right."""
    scope = resolve(user, PUBLISH)
    if scope.all:
        return True
    if scope.empty:
        return False
    if kind == "department":
        return all(t in scope.department_ids for t in target_ids)
    if kind == "branch":
        return all(t in scope.branch_ids for t in target_ids)
    if kind == "user":
        from orgflow.modules.accounts.interface import User

        found = list(User.objects.filter(pk__in=target_ids).select_related("employee"))
        return len(found) == len(set(target_ids)) and all(
            u.employee is not None and scope.contains_employee(u.employee) for u in found
        )
    return False  # access levels need organization scope


def may_address_everyone(user: Any) -> bool:
    return resolve(user, PUBLISH).all


# --- who is in the audience (live) --------------------------------------------------------------


def audience_q(user: Any) -> Q:
    """Announcements aimed at ``user`` as things stand now."""
    employee = getattr(user, "employee", None)
    if employee is not None and employee.status != "active":
        employee = None
    match = Q(kind="user", target_id=user.pk)
    if employee is not None and employee.department_id is not None:
        chain = [employee.department_id, *ancestor_ids(employee.department_id)]
        match |= Q(kind="department", target_id__in=chain)
    if employee is not None and employee.branch_id is not None:
        match |= Q(kind="branch", target_id=employee.branch_id)
    roles = list(
        user.role_assignments.filter(role__is_active=True).values_list("role_id", flat=True)
    )
    if roles:
        match |= Q(kind="role", target_id__in=roles)
    targeted = Q(
        audience_kind=Announcement.Audience.TARGETED,
        pk__in=AnnouncementTarget.objects.filter(match).values("announcement_id"),
    )
    return Q(audience_kind=Announcement.Audience.ORGANIZATION) | targeted


def live_q(now: dt.datetime | None = None) -> Q:
    """Published and not expired."""
    moment = now or clock.now()
    return Q(status=Announcement.Status.PUBLISHED) & (
        Q(expires_at__isnull=True) | Q(expires_at__gt=moment)
    )


def in_audience(user: Any, ann: Announcement) -> bool:
    return (
        ann.status == Announcement.Status.PUBLISHED
        and (ann.expires_at is None or ann.expires_at > clock.now())
        and Announcement.objects.filter(pk=ann.pk).filter(audience_q(user)).exists()
    )


# --- files --------------------------------------------------------------------------------------


def _load(owner_id: str) -> Announcement | None:
    try:
        return Announcement.objects.filter(pk=uuid.UUID(str(owner_id))).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def can_read_file(user: Any, owner_type: str, owner_id: str) -> bool:
    """A file follows its announcement (BR-91): the audience while it is live, staff always."""
    if owner_type != ATTACHMENT_OWNER:
        return False
    found = _load(owner_id)
    if found is None:
        return False
    return may_see_as_staff(user, found) or in_audience(user, found)


def can_attach_to(user: Any, owner_type: str, owner_id: str) -> bool:
    if owner_type != ATTACHMENT_OWNER:
        return False
    found = _load(owner_id)
    return (
        found is not None
        and found.status != Announcement.Status.ARCHIVED
        and may_change(user, found)
    )
