"""Commands for the organization profile, settings, departments and branches. Every write audits in
the same transaction (BR-95)."""

import datetime as dt
import re
import uuid
from collections.abc import Callable, Mapping
from typing import Any
from zoneinfo import ZoneInfo, available_timezones

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, connection, transaction

from orgflow.common import clock
from orgflow.common.errors import (
    Conflict,
    DependencyViolation,
    NotFound,
    StateInvalid,
    ValidationFailed,
)
from orgflow.common.phone import PHONE_MESSAGE, normalize_phone
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.organization.models import WEEKDAYS, Branch, Department, Organization
from orgflow.modules.organization.reference import country_codes, currency_codes

MODULE = "organization"
SUPPORTED_LANGUAGES = ("en",)  # DR-12: English first; strings are externalized for later languages
PROFILE_FIELDS = ("name", "legal_name", "email", "phone", "address", "website")
SETTINGS_FIELDS = (
    "country",
    "base_currency",
    "timezone",
    "language",
    "weekly_off_days",
    "require_two_step",
    "directory_reach",
)
DIRECTORY_REACHES = ("company", "office", "department", "nobody")
DEPARTMENT_FIELDS = ("name", "code", "description", "parent_id", "head_id")
BRANCH_FIELDS = ("name", "code", "address", "city", "country", "phone", "head_id")
_TIMEZONES: frozenset[str] | None = None


def _timezones() -> frozenset[str]:
    global _TIMEZONES
    if _TIMEZONES is None:
        _TIMEZONES = frozenset(available_timezones())
    return _TIMEZONES


def _error(field: str, code: str, message: str) -> dict[str, str]:
    return {"field": field, "code": code, "message": message}


def _snapshot(obj: Any, fields: tuple[str, ...]) -> dict[str, Any]:
    return {name: getattr(obj, name) for name in fields}


def _clean_text(
    data: Mapping[str, Any], name: str, *, required: bool, max_length: int
) -> str | None:
    if name not in data:
        return None
    value = data[name]
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise ValidationFailed(details=[_error(name, "INVALID", "Must be text.")])
    value = value.strip()
    if required and not value:
        raise ValidationFailed(details=[_error(name, "REQUIRED", "This field is required.")])
    if len(value) > max_length:
        raise ValidationFailed(
            details=[_error(name, "MAX_LENGTH", f"At most {max_length} characters.")]
        )
    return value


def _reject_unknown(data: Mapping[str, Any], allowed: tuple[str, ...]) -> None:
    unknown = sorted(set(data) - set(allowed))
    if unknown:
        raise ValidationFailed(
            details=[_error(name, "UNKNOWN_FIELD", "Unknown field.") for name in unknown]
        )


# --- Organization -------------------------------------------------------------------------------


def get_organization() -> Organization:
    organization = Organization.objects.first()
    if organization is None:
        raise NotFound("The organization has not been set up.")
    return organization


def _validate_settings(data: Mapping[str, Any]) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    errors: list[dict[str, str]] = []
    if "country" in data:
        country = str(data["country"] or "").strip().upper()
        if country and country not in country_codes():
            errors.append(_error("country", "INVALID", "Choose a country from the list."))
        clean["country"] = country
    if "base_currency" in data:
        currency = str(data["base_currency"] or "").strip().upper()
        if currency and currency not in currency_codes():
            errors.append(_error("base_currency", "INVALID", "Choose a currency from the list."))
        clean["base_currency"] = currency
    if "timezone" in data:
        tz = str(data["timezone"] or "").strip()
        if tz not in _timezones():
            errors.append(_error("timezone", "INVALID", "Choose a time zone from the list."))
        clean["timezone"] = tz
    if "language" in data:
        language = str(data["language"] or "").strip().lower()
        if language not in SUPPORTED_LANGUAGES:
            errors.append(
                _error(
                    "language",
                    "UNSUPPORTED",
                    "Supported languages: " + ", ".join(SUPPORTED_LANGUAGES),
                )
            )
        clean["language"] = language
    if "require_two_step" in data:
        if not isinstance(data["require_two_step"], bool):
            errors.append(_error("require_two_step", "INVALID", "Must be true or false."))
        else:
            clean["require_two_step"] = data["require_two_step"]
    if "directory_reach" in data:
        if data["directory_reach"] not in DIRECTORY_REACHES:
            errors.append(
                _error(
                    "directory_reach",
                    "INVALID",
                    "Choose: " + ", ".join(DIRECTORY_REACHES) + ".",
                )
            )
        else:
            clean["directory_reach"] = data["directory_reach"]
    if "weekly_off_days" in data:
        days = data["weekly_off_days"]
        if not isinstance(days, (list, tuple)) or any(d not in WEEKDAYS for d in days):
            errors.append(
                _error("weekly_off_days", "INVALID", "Use weekday names, for example ['friday'].")
            )
        elif len(set(days)) >= len(WEEKDAYS):
            errors.append(
                _error("weekly_off_days", "INVALID", "At least one working day is required.")
            )
        else:
            clean["weekly_off_days"] = [d for d in WEEKDAYS if d in set(days)]
    if errors:
        raise ValidationFailed(details=errors)
    return clean


def _validate_profile(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    limits = {
        "name": 200,
        "legal_name": 200,
        "email": 254,
        "phone": 40,
        "address": 1000,
        "website": 300,
    }
    for name, limit in limits.items():
        value = _clean_text(data, name, required=(name == "name"), max_length=limit)
        if value is not None:
            clean[name] = value
    if creating and "name" not in clean:
        raise ValidationFailed(details=[_error("name", "REQUIRED", "This field is required.")])
    if "phone" in clean:
        phone = normalize_phone(clean["phone"])
        if phone is None:
            raise ValidationFailed(details=[_error("phone", "INVALID", PHONE_MESSAGE)])
        clean["phone"] = phone
    if clean.get("email") and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", clean["email"]):
        raise ValidationFailed(details=[_error("email", "INVALID", "Enter a valid email address.")])
    if clean.get("website") and not re.fullmatch(r"https?://\S+", clean["website"]):
        raise ValidationFailed(
            details=[_error("website", "INVALID", "Enter an http or https address.")]
        )
    return clean


@transaction.atomic
def create_organization(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> Organization:
    """Create the single organization row (bootstrap, DR-36). A second call raises ``Conflict``."""
    _reject_unknown(data, PROFILE_FIELDS + SETTINGS_FIELDS)
    values = {**_validate_profile(data, creating=True), **_validate_settings(data)}
    if Organization.objects.exists():
        raise Conflict("The organization already exists.")
    try:
        with transaction.atomic():
            organization = Organization.objects.create(**values)
    except IntegrityError as exc:
        raise Conflict("The organization already exists.") from exc
    record(
        module=MODULE,
        action="organization.create",
        entity_type="organization.organization",
        entity_id=organization.id,
        actor=actor,
        after=_snapshot(organization, PROFILE_FIELDS + SETTINGS_FIELDS),
    )
    return organization


@transaction.atomic
def update_organization(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> Organization:
    """Update the profile and settings (ORG-01, ORG-02). Only the given fields change."""
    _reject_unknown(data, PROFILE_FIELDS + SETTINGS_FIELDS)
    organization = Organization.objects.select_for_update().first()
    if organization is None:
        raise NotFound("The organization has not been set up.")
    values = {**_validate_profile(data, creating=False), **_validate_settings(data)}
    before = _snapshot(organization, PROFILE_FIELDS + SETTINGS_FIELDS)
    for name, value in values.items():
        setattr(organization, name, value)
    organization.save()
    record(
        module=MODULE,
        action="organization.update",
        entity_type="organization.organization",
        entity_id=organization.id,
        actor=actor,
        before=before,
        after=_snapshot(organization, PROFILE_FIELDS + SETTINGS_FIELDS),
    )
    return organization


# Other core capabilities register checks that can block a department deactivation (for example
# access targets that point at the department). Each check returns a message or None.
_DEPARTMENT_DEACTIVATION_CHECKS: list[Callable[[uuid.UUID], str | None]] = []


def register_department_deactivation_check(check: Callable[[uuid.UUID], str | None]) -> None:
    if check not in _DEPARTMENT_DEACTIVATION_CHECKS:
        _DEPARTMENT_DEACTIVATION_CHECKS.append(check)


# --- Departments --------------------------------------------------------------------------------


def _department(department_id: uuid.UUID | str, *, lock: bool = False) -> Department:
    queryset = Department.objects.select_for_update() if lock else Department.objects
    try:
        return queryset.get(pk=department_id)
    except (Department.DoesNotExist, ValueError, DjangoValidationError) as exc:
        raise NotFound("Department not found.") from exc


def ancestor_ids(department_id: uuid.UUID) -> list[uuid.UUID]:
    """IDs from the parent up to the root (cycle-safe)."""
    with connection.cursor() as cursor:
        cursor.execute(
            """
            WITH RECURSIVE up(id, parent_id, depth) AS (
                SELECT id, parent_id, 0 FROM organization_department WHERE id = %s
                UNION
                SELECT d.id, d.parent_id, up.depth + 1 FROM organization_department d
                JOIN up ON d.id = up.parent_id WHERE up.depth < 1000
            )
            SELECT id FROM up WHERE id <> %s ORDER BY depth
            """,
            [department_id, department_id],
        )
        return [row[0] for row in cursor.fetchall()]


def _validate_head(head_id: Any) -> Any:
    if head_id is None:
        return None
    # The people module owns Employee; reach it through the relation instead of importing it.
    employee_model: Any = Department._meta.get_field("head").related_model
    try:
        head = employee_model.objects.get(pk=head_id)
    except (employee_model.DoesNotExist, ValueError, DjangoValidationError) as exc:
        raise ValidationFailed(
            details=[_error("head_id", "NOT_FOUND", "Employee not found.")]
        ) from exc
    if head.status != "active":
        raise ValidationFailed(
            details=[_error("head_id", "INACTIVE", "The head must be an active employee.")]
        )
    return head.pk


def _department_values(
    data: Mapping[str, Any], *, creating: bool, current: Department | None
) -> dict[str, Any]:
    _reject_unknown(data, DEPARTMENT_FIELDS)
    values: dict[str, Any] = {}
    name = _clean_text(data, "name", required=True, max_length=150)
    if name is not None:
        values["name"] = name
    elif creating:
        raise ValidationFailed(details=[_error("name", "REQUIRED", "This field is required.")])
    for field, limit in (("code", 30), ("description", 1000)):
        value = _clean_text(data, field, required=False, max_length=limit)
        if value is not None:
            values[field] = value
    if "parent_id" in data:
        parent_id = data["parent_id"]
        if parent_id is not None:
            parent = _department(parent_id)
            if not parent.is_active:
                raise ValidationFailed(
                    details=[_error("parent_id", "INACTIVE", "The parent department is inactive.")]
                )
            if current is not None and (
                parent.pk == current.pk or current.pk in ancestor_ids(parent.pk)
            ):
                raise ValidationFailed(
                    details=[
                        _error(
                            "parent_id",
                            "CYCLE",
                            "A department cannot be moved under itself or its own sub-department.",
                        )
                    ]
                )
            parent_id = parent.pk
        values["parent_id"] = parent_id
    if "head_id" in data:
        values["head_id"] = _validate_head(data["head_id"])
    return values


def _save_department(department: Department) -> None:
    try:
        with transaction.atomic():
            department.save()
    except IntegrityError as exc:
        text = str(exc)
        if "uniq_department_sibling_name" in text:
            raise ValidationFailed(
                details=[
                    _error(
                        "name",
                        "DUPLICATE",
                        "Another active department with this parent has this name.",
                    )
                ]
            ) from exc
        if "uniq_department_code" in text:
            raise ValidationFailed(
                details=[_error("code", "DUPLICATE", "This department code is in use.")]
            ) from exc
        if "chk_department" in text:
            raise ValidationFailed(
                details=[_error("parent_id", "CYCLE", "Department cycle.")]
            ) from exc
        raise


@transaction.atomic
def create_department(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> Department:
    department = Department(**_department_values(data, creating=True, current=None))
    _save_department(department)
    record(
        module=MODULE,
        action="department.create",
        entity_type="organization.department",
        entity_id=department.pk,
        actor=actor,
        after=_snapshot(department, DEPARTMENT_FIELDS),
    )
    return department


@transaction.atomic
def update_department(
    department_id: uuid.UUID | str, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> Department:
    department = _department(department_id, lock=True)
    if not department.is_active:
        raise StateInvalid("Inactive departments cannot be changed; reactivate it first.")
    values = _department_values(data, creating=False, current=department)
    before = _snapshot(department, DEPARTMENT_FIELDS)
    for name, value in values.items():
        setattr(department, name, value)
    _save_department(department)
    record(
        module=MODULE,
        action="department.update",
        entity_type="organization.department",
        entity_id=department.pk,
        actor=actor,
        before=before,
        after=_snapshot(department, DEPARTMENT_FIELDS),
    )
    return department


@transaction.atomic
def deactivate_department(
    department_id: uuid.UUID | str, *, actor: Actor = SYSTEM_ACTOR, confirm: bool = False
) -> Department:
    """BR-33: refused while active employees or active sub-departments remain. Registered checks
    (access targets, authorization-model.md 6) block it unless ``confirm`` is true."""
    department = _department(department_id, lock=True)
    if not department.is_active:
        raise StateInvalid("The department is already inactive.")
    if Department.objects.filter(parent=department, is_active=True).exists():
        raise DependencyViolation("The department has active sub-departments.")
    if department.employees.filter(status="active").exists():
        raise DependencyViolation("The department has active employees.")
    warnings = [m for check in _DEPARTMENT_DEACTIVATION_CHECKS if (m := check(department.pk))]
    if warnings and not confirm:
        raise DependencyViolation(
            " ".join(warnings) + " Review them, or confirm the deactivation.",
            details=[
                {
                    "field": "confirm",
                    "code": "CONFIRMATION_REQUIRED",
                    "message": "; ".join(warnings),
                }
            ],
        )
    department.is_active = False
    _save_department(department)
    record(
        module=MODULE,
        action="department.deactivate",
        entity_type="organization.department",
        entity_id=department.pk,
        actor=actor,
        before={"is_active": True},
        after={"is_active": False},
    )
    return department


@transaction.atomic
def reactivate_department(
    department_id: uuid.UUID | str, *, actor: Actor = SYSTEM_ACTOR
) -> Department:
    department = _department(department_id, lock=True)
    if department.is_active:
        raise StateInvalid("The department is already active.")
    if department.parent is not None and not department.parent.is_active:
        raise StateInvalid("Reactivate the parent department first.")
    department.is_active = True
    _save_department(department)
    record(
        module=MODULE,
        action="department.reactivate",
        entity_type="organization.department",
        entity_id=department.pk,
        actor=actor,
        before={"is_active": False},
        after={"is_active": True},
    )
    return department


# --- Branches -----------------------------------------------------------------------------------


def _branch(branch_id: uuid.UUID | str, *, lock: bool = False) -> Branch:
    queryset = Branch.objects.select_for_update() if lock else Branch.objects
    try:
        return queryset.get(pk=branch_id)
    except (Branch.DoesNotExist, ValueError, DjangoValidationError) as exc:
        raise NotFound("Branch not found.") from exc


def _branch_values(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    _reject_unknown(data, BRANCH_FIELDS)
    values: dict[str, Any] = {}
    limits = {"name": 150, "code": 30, "address": 1000, "city": 100, "country": 2, "phone": 40}
    for name, limit in limits.items():
        value = _clean_text(data, name, required=(name == "name"), max_length=limit)
        if value is not None:
            values[name] = value
    if creating and "name" not in values:
        raise ValidationFailed(details=[_error("name", "REQUIRED", "This field is required.")])
    if "phone" in values:
        phone = normalize_phone(values["phone"])
        if phone is None:
            raise ValidationFailed(details=[_error("phone", "INVALID", PHONE_MESSAGE)])
        values["phone"] = phone
    if "country" in values:
        values["country"] = values["country"].upper()
        if values["country"] and values["country"] not in country_codes():
            raise ValidationFailed(
                details=[_error("country", "INVALID", "Choose a country from the list.")]
            )
    if "head_id" in data:
        values["head_id"] = _validate_head(data["head_id"])
    return values


def _save_branch(branch: Branch) -> None:
    try:
        with transaction.atomic():
            branch.save()
    except IntegrityError as exc:
        text = str(exc)
        if "uniq_branch_active_name" in text:
            raise ValidationFailed(
                details=[_error("name", "DUPLICATE", "An active branch has this name.")]
            ) from exc
        if "uniq_branch_code" in text:
            raise ValidationFailed(
                details=[_error("code", "DUPLICATE", "This branch code is in use.")]
            ) from exc
        raise


@transaction.atomic
def create_branch(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> Branch:
    branch = Branch(**_branch_values(data, creating=True))
    _save_branch(branch)
    record(
        module=MODULE,
        action="branch.create",
        entity_type="organization.branch",
        entity_id=branch.pk,
        actor=actor,
        after=_snapshot(branch, BRANCH_FIELDS),
    )
    return branch


@transaction.atomic
def update_branch(
    branch_id: uuid.UUID | str, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> Branch:
    branch = _branch(branch_id, lock=True)
    if not branch.is_active:
        raise StateInvalid("Inactive branches cannot be changed; reactivate it first.")
    values = _branch_values(data, creating=False)
    before = _snapshot(branch, BRANCH_FIELDS)
    for name, value in values.items():
        setattr(branch, name, value)
    _save_branch(branch)
    record(
        module=MODULE,
        action="branch.update",
        entity_type="organization.branch",
        entity_id=branch.pk,
        actor=actor,
        before=before,
        after=_snapshot(branch, BRANCH_FIELDS),
    )
    return branch


@transaction.atomic
def deactivate_branch(branch_id: uuid.UUID | str, *, actor: Actor = SYSTEM_ACTOR) -> Branch:
    """BR-33: refused while active employees remain."""
    branch = _branch(branch_id, lock=True)
    if not branch.is_active:
        raise StateInvalid("The branch is already inactive.")
    if branch.employees.filter(status="active").exists():
        raise DependencyViolation("The branch has active employees.")
    branch.is_active = False
    _save_branch(branch)
    record(
        module=MODULE,
        action="branch.deactivate",
        entity_type="organization.branch",
        entity_id=branch.pk,
        actor=actor,
        before={"is_active": True},
        after={"is_active": False},
    )
    return branch


@transaction.atomic
def reactivate_branch(branch_id: uuid.UUID | str, *, actor: Actor = SYSTEM_ACTOR) -> Branch:
    branch = _branch(branch_id, lock=True)
    if branch.is_active:
        raise StateInvalid("The branch is already active.")
    branch.is_active = True
    _save_branch(branch)
    record(
        module=MODULE,
        action="branch.reactivate",
        entity_type="organization.branch",
        entity_id=branch.pk,
        actor=actor,
        before={"is_active": False},
        after={"is_active": True},
    )
    return branch


def organization_today() -> dt.date:
    """Today's date in the organization's time zone (UTC when none is set)."""
    try:
        zone = ZoneInfo(get_organization().timezone)
    except Exception:
        zone = ZoneInfo("UTC")
    return clock.now().astimezone(zone).date()
