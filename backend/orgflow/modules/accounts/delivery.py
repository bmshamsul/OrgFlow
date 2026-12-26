"""Who may learn a password (permission audit 2026-12-26, F3).

An account that belongs to a person (it is linked to an employee) or that holds a business level
is a way into that person's data. Whoever creates it, or resets its password, and sees the
password, can sign in as that person. So unless the actor is an Owner nobody sees a password for
such an account: the person gets a link by email and chooses their own. With no email set up on
the server, only an Owner may do it.

Accounts that belong to no person and hold no business level (a second administrator, a service
account) still get a one-time password, behind the protections ``roles.manageable_target`` gives.
"""

from __future__ import annotations

from typing import Any

from orgflow.common.errors import PermissionDenied, ValidationFailed
from orgflow.modules.accounts import services
from orgflow.modules.accounts.baseline import ADMINISTRATOR_KEY
from orgflow.modules.accounts.models import User, UserRole
from orgflow.modules.accounts.roles import holds_owner
from orgflow.modules.people.interface import employee as find_employee

SHOWN = "password"  # how the answer carries the password: shown once, nothing mailed
LINK = "link"


class OwnerNeededWithoutEmail(PermissionDenied):
    code = "OWNER_REQUIRED"
    default_message = (
        "This account belongs to a person. Email is not set up on this server, so only an Owner "
        "can give it a password."
    )


def _holds_business_level(target: User) -> bool:
    return (
        UserRole.objects.filter(user=target, role__is_active=True)
        .exclude(role__system_key=ADMINISTRATOR_KEY)
        .exists()
    )


def _mode(actor: User | None, needs_link: bool) -> str:
    if not needs_link or actor is None or holds_owner(actor):
        return SHOWN
    if not services.self_service_reset_available():
        raise OwnerNeededWithoutEmail()
    return LINK


def mode_for_new_account(actor: User | None, email: Any, employee_id: Any) -> str:
    """``password`` or ``link`` for an account being created. A link goes only to an address the
    employee record already holds, so the creator cannot send it to their own mailbox."""
    if employee_id in (None, ""):
        return SHOWN
    mode = _mode(actor, True)
    if mode == LINK:
        found = find_employee(employee_id)
        wanted = services.normalize_email(email)
        known = (
            {
                services.normalize_email(found.work_email),
                services.normalize_email(found.personal_email),
            }
            if found is not None
            else set()
        )
        known.discard("")
        if wanted not in known:
            raise ValidationFailed(
                details=[
                    {
                        "field": "email",
                        "code": "EMAIL_MISMATCH",
                        "message": "Use the work or personal email on the employee's record, "
                        "or ask an Owner.",
                    }
                ]
            )
    return mode


def mode_for_reset(actor: User | None, target: User) -> str:
    """``password`` or ``link`` for a password reset."""
    return _mode(actor, target.employee_id is not None or _holds_business_level(target))


def require_owner_to_link(actor: User | None, employee_id: Any) -> None:
    """Only an Owner links an account to an employee: the link gives the account that person's own
    data (payslips, requests, reviews) and their implicit ranges."""
    if employee_id in (None, "") or actor is None or holds_owner(actor):
        return
    raise PermissionDenied(
        "Only an Owner can link an existing account to an employee. "
        "Create the account from the employee's record instead."
    )
