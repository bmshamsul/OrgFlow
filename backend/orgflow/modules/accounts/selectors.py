"""Read queries other modules may use through the interface."""

import uuid
from collections.abc import Iterable

from django.core.exceptions import ValidationError
from django.db.models import QuerySet

from orgflow.modules.accounts.baseline import ADMINISTRATOR_KEY
from orgflow.modules.accounts.models import LoginEvent, Role, User


def login_events() -> QuerySet[LoginEvent]:
    return LoginEvent.objects.all()


LOGIN_OUTCOMES = tuple(c for c, _ in LoginEvent.Outcome.choices)


# --- lookups for platform services (approvals, notifications) -----------------------------------


def active_user_ids(ids: Iterable[uuid.UUID]) -> set[uuid.UUID]:
    """The subset of ``ids`` that belong to active accounts."""
    return set(User.objects.filter(pk__in=list(ids), is_active=True).values_list("pk", flat=True))


def active_user_for_employee(employee_id: uuid.UUID | None) -> User | None:
    """The active account linked to an employee, or ``None``."""
    if employee_id is None:
        return None
    return User.objects.filter(employee_id=employee_id, is_active=True).first()


def an_owner() -> User | None:
    """The oldest active account that holds the built-in Owner level, or ``None`` (the demo history
    seed acts as this person)."""
    return (
        User.objects.filter(is_active=True, role_assignments__role__system_key="owner")
        .order_by("created_at")
        .first()
    )


def active_users_for_employees(employee_ids: Iterable[uuid.UUID]) -> list[User]:
    """Active accounts linked to any of the employees."""
    return list(User.objects.filter(employee_id__in=list(employee_ids), is_active=True))


def active_users_by_ids(ids: Iterable[uuid.UUID | str]) -> list[User]:
    wanted = [i for i in ids if _is_uuid(i)]
    return list(User.objects.filter(pk__in=wanted, is_active=True))


def active_users_with_role(role_id: uuid.UUID | str) -> list[User]:
    """Active accounts holding an active role (access level)."""
    return list(
        User.objects.filter(
            is_active=True,
            role_assignments__role_id=role_id,
            role_assignments__role__is_active=True,
        )
        .distinct()
        .order_by("email")
    )


def user_has_any_role(user_id: uuid.UUID | str, role_ids: Iterable[uuid.UUID | str]) -> bool:
    """Whether the user holds any of the given active roles (access levels)."""
    wanted = [i for i in role_ids if _is_uuid(i)]
    if not wanted or not _is_uuid(user_id):
        return False
    return Role.objects.filter(pk__in=wanted, is_active=True, assignments__user_id=user_id).exists()


def role_is_administrator(role_id: uuid.UUID | str) -> bool:
    """Whether the role is the built-in Administrator."""
    if not _is_uuid(role_id):
        return False
    return Role.objects.filter(pk=role_id, system_key=ADMINISTRATOR_KEY).exists()


def role_grants_permission(role_id: uuid.UUID | str, code: str) -> bool:
    """Whether an active role grants a permission (at any scope)."""
    if not _is_uuid(role_id):
        return False
    return Role.objects.filter(
        pk=role_id,
        is_active=True,
        grants__permission__code=code,
        grants__permission__is_registered=True,
    ).exists()


def active_users_holding(code: str) -> list[User]:
    """Active accounts holding a permission through any active role (any scope)."""
    return list(
        User.objects.filter(
            is_active=True,
            role_assignments__role__is_active=True,
            role_assignments__role__grants__permission__code=code,
        )
        .distinct()
        .order_by("email")
    )


def user_labels(ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, str]:
    """A display label per user: the linked employee's name, else the display name, else email."""
    labels: dict[uuid.UUID, str] = {}
    for user in User.objects.filter(pk__in=list(ids)).select_related("employee"):
        employee = user.employee
        labels[user.pk] = (
            employee.full_name if employee is not None else user.display_name or user.email
        )
    return labels


def user_exists(user_id: uuid.UUID | str, *, active: bool = True) -> bool:
    try:
        queryset = User.objects.filter(pk=user_id)
    except (ValueError, TypeError, ValidationError):
        return False
    return (queryset.filter(is_active=True) if active else queryset).exists()


def role_labels(ids: Iterable[uuid.UUID | str]) -> dict[str, str]:
    return {
        str(r.pk): r.name
        for r in Role.objects.filter(pk__in=[i for i in ids if _is_uuid(i)], is_active=True)
    }


def active_role_choices() -> list[dict[str, str]]:
    """Active access levels (id and name) a form audience may name; the Administrator is not one."""
    return [
        {"id": str(r.pk), "name": r.name}
        for r in Role.objects.filter(is_active=True)
        .exclude(system_key=ADMINISTRATOR_KEY)
        .order_by("name")
    ]


def _is_uuid(value: object) -> bool:
    try:
        uuid.UUID(str(value))
    except ValueError:
        return False
    return True
