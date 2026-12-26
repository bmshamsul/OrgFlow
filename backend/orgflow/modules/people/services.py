"""Commands for employee records: create, update, transfer, manager changes, deactivation and
reactivation (BR-31, BR-32). Every write audits in the same transaction (BR-95)."""

import datetime as dt
import re
import uuid
from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, connection, transaction

from orgflow.common.errors import DependencyViolation, NotFound, StateInvalid, ValidationFailed
from orgflow.common.phone import PHONE_MESSAGE, normalize_phone
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.modules.interface import publish
from orgflow.modules.organization.interface import branch as find_branch
from orgflow.modules.organization.interface import department as find_department
from orgflow.modules.people.models import Employee, JobTitle
from orgflow.modules.people.selectors import manager_chain, next_employee_code

MODULE = "people"
ENTITY = "people.employee"
PROFILE_FIELDS = (
    "employee_code",
    "first_name",
    "last_name",
    "job_title",
    "work_email",
    "work_phone",
    "personal_email",
    "personal_phone",
    "joined_on",
)
PLACEMENT_FIELDS = ("department_id", "branch_id")
MANAGER_FIELDS = ("manager_id", "dotted_line_manager_id")
AUDITED = PROFILE_FIELDS + PLACEMENT_FIELDS + MANAGER_FIELDS + ("status", "left_on")
# Private contact details are audited as changed, never with their values.
PRIVATE_FIELDS = ("personal_email", "personal_phone")
_LIMITS = {
    "employee_code": 30,
    "first_name": 100,
    "last_name": 100,
    "job_title": 150,
    "work_email": 254,
    "work_phone": 40,
    "personal_email": 254,
    "personal_phone": 40,
}
_EMAILS = ("work_email", "personal_email")
_PHONES = ("work_phone", "personal_phone")


def _error(field: str, code: str, message: str) -> dict[str, str]:
    return {"field": field, "code": code, "message": message}


def _snapshot(employee: Employee) -> dict[str, Any]:
    return {name: getattr(employee, name) for name in AUDITED}


# What a subscriber of ``people.employee_changed`` receives about the employee (no personal
# contact details: the event is not an access path to private data).
EVENT_FIELDS = (
    "job_title",
    "department_id",
    "branch_id",
    "manager_id",
    "dotted_line_manager_id",
    "status",
    "joined_on",
    "left_on",
)


def _event_state(snapshot: Mapping[str, Any]) -> dict[str, Any]:
    return {
        name: None if snapshot[name] is None else str(snapshot[name])
        for name in EVENT_FIELDS
        if name in snapshot
    }


def _announce(
    change: str,
    employee: Employee,
    before: Mapping[str, Any] | None,
    actor: Actor,
    reason: str = "",
    keep_account: bool = False,
) -> None:
    """Tell other modules (after the transaction commits) that an employee changed. ``change`` is
    created, updated, transfer, deactivated or reactivated. ``keep_account`` (deactivation only)
    tells Accounts not to switch the sign-in account off at once; the account then keeps only
    the rights that belong to the person themself until its owner of the exit switches it off."""
    publish(
        "people.employee_changed",
        {
            "employee_id": str(employee.pk),
            "change": change,
            "reason": reason,
            "keep_account": keep_account,
            "before": _event_state(before) if before is not None else None,
            "after": _event_state(_snapshot(employee)),
            "actor_id": str(actor.user_id) if actor.user_id else None,
        },
        module=MODULE,
    )


def _get(employee_id: uuid.UUID | str, *, lock: bool = False) -> Employee:
    queryset = Employee.objects.select_for_update() if lock else Employee.objects
    try:
        return queryset.get(pk=employee_id)
    except (Employee.DoesNotExist, ValueError, DjangoValidationError) as exc:
        raise NotFound("Employee not found.") from exc


def _date(data: Mapping[str, Any], name: str) -> dt.date | None:
    value = data.get(name)
    if value in (None, ""):
        return None
    if isinstance(value, dt.date):
        return value
    try:
        return (
            dt.date.fromisoformat(str(value))
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(value))
            else None
        )
    except ValueError:
        return None


def _profile(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    values: dict[str, Any] = {}
    errors: list[dict[str, str]] = []
    for name, limit in _LIMITS.items():
        if name not in data:
            if creating and name == "first_name":
                errors.append(_error(name, "REQUIRED", "This field is required."))
            continue
        raw = data[name]
        value = "" if raw is None else raw
        if not isinstance(value, str):
            errors.append(_error(name, "INVALID", "Must be text."))
            continue
        value = value.strip()
        if name == "first_name" and not value:
            errors.append(_error(name, "REQUIRED", "This field is required."))
        elif name == "employee_code" and not value:
            if not creating:
                errors.append(_error(name, "REQUIRED", "This field is required."))
            # creating: an empty code means "assign the next one"
        elif len(value) > limit:
            errors.append(_error(name, "MAX_LENGTH", f"At most {limit} characters."))
        elif name == "employee_code" and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/-]*", value):
            errors.append(_error(name, "INVALID", "Use letters, digits and . _ / - only."))
        elif name in _EMAILS and value and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", value):
            errors.append(_error(name, "INVALID", "Enter a valid email address."))
        elif name in _PHONES and normalize_phone(value) is None:
            errors.append(_error(name, "INVALID", PHONE_MESSAGE))
        else:
            values[name] = normalize_phone(value) if name in _PHONES else value
    if "joined_on" in data:
        joined = _date(data, "joined_on")
        if data["joined_on"] not in (None, "") and joined is None:
            errors.append(_error("joined_on", "INVALID", "Use YYYY-MM-DD."))
        values["joined_on"] = joined
    if errors:
        raise ValidationFailed(details=errors)
    return values


def _placement(data: Mapping[str, Any], *, required: bool) -> dict[str, Any]:
    values: dict[str, Any] = {}
    errors: list[dict[str, str]] = []
    for field, finder, label in (
        ("department_id", find_department, "department"),
        ("branch_id", find_branch, "branch"),
    ):
        if field not in data:
            if required:
                errors.append(_error(field, "REQUIRED", f"An active {label} is required."))
            continue
        try:
            found = finder(data[field]) if data[field] is not None else None
        except (ValueError, DjangoValidationError):
            found = None
        if found is None:
            errors.append(_error(field, "NOT_FOUND", f"Active {label} not found."))
        else:
            values[field] = found.pk
    if errors:
        raise ValidationFailed(details=errors)
    return values


def _manager(
    employee: Employee | None, manager_id: Any, field: str = "manager_id"
) -> uuid.UUID | None:
    if manager_id is None:
        return None
    try:
        manager = Employee.objects.get(pk=manager_id)
    except (Employee.DoesNotExist, ValueError, DjangoValidationError) as exc:
        raise ValidationFailed(details=[_error(field, "NOT_FOUND", "Manager not found.")]) from exc
    if manager.status != Employee.Status.ACTIVE:
        raise ValidationFailed(
            details=[_error(field, "INACTIVE", "The manager must be an active employee.")]
        )
    if field == "dotted_line_manager_id":
        # A dotted line grants nothing and drives no approval, so only "not oneself" applies.
        if employee is not None and manager.pk == employee.pk:
            raise ValidationFailed(
                details=[_error(field, "INVALID", "An employee cannot report to themselves.")]
            )
        return manager.pk
    if employee is not None and (
        manager.pk == employee.pk or employee.pk in manager_chain(manager.pk)
    ):
        raise ValidationFailed(
            details=[
                _error(
                    "manager_id",
                    "CYCLE",
                    "An employee cannot report to themselves or to someone who reports to them.",
                )
            ]
        )
    return manager.pk


def _save(employee: Employee) -> None:
    try:
        with transaction.atomic():
            employee.save()
    except IntegrityError as exc:
        text = str(exc)
        if "uniq_employee_code" in text:
            raise ValidationFailed(
                details=[_error("employee_code", "DUPLICATE", "This employee code is in use.")]
            ) from exc
        if "chk_employee_manager_acyclic" in text or "chk_employee_not_own_manager" in text:
            raise ValidationFailed(
                details=[_error("manager_id", "CYCLE", "Reporting cycle.")]
            ) from exc
        if "chk_employee_not_own_dotted_manager" in text:
            raise ValidationFailed(
                details=[_error("dotted_line_manager_id", "INVALID", "Not oneself.")]
            ) from exc
        if "chk_employee_dates" in text:
            raise ValidationFailed(
                details=[
                    _error("left_on", "INVALID", "The leaving date is before the joining date.")
                ]
            ) from exc
        raise


def _remember_job_title(title: str, actor: Actor) -> None:
    """A title used for the first time becomes a choice for everyone (case-insensitive)."""
    name = title.strip()
    if not name or JobTitle.objects.filter(name__iexact=name).exists():
        return
    try:
        with transaction.atomic():
            job_title = JobTitle.objects.create(name=name)
    except IntegrityError:  # added at the same moment by someone else
        return
    record(
        module=MODULE,
        action="job_title.create",
        entity_type="people.jobtitle",
        entity_id=job_title.pk,
        actor=actor,
        after={"name": job_title.name},
    )


def _reject_unknown(data: Mapping[str, Any], allowed: tuple[str, ...]) -> None:
    unknown = sorted(set(data) - set(allowed))
    if unknown:
        raise ValidationFailed(
            details=[_error(name, "UNKNOWN_FIELD", "Unknown field.") for name in unknown]
        )


@transaction.atomic
def create_employee(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> Employee:
    """Create an active employee with an active primary department and branch (BR-31)."""
    _reject_unknown(data, PROFILE_FIELDS + PLACEMENT_FIELDS + MANAGER_FIELDS)
    values = {**_profile(data, creating=True), **_placement(data, required=True)}
    values["manager_id"] = _manager(None, data.get("manager_id"))
    values["dotted_line_manager_id"] = _manager(
        None, data.get("dotted_line_manager_id"), "dotted_line_manager_id"
    )
    if (
        values["dotted_line_manager_id"]
        and values["dotted_line_manager_id"] == values["manager_id"]
    ):
        values["dotted_line_manager_id"] = None  # the same person twice is just the line manager
    automatic = not values.get("employee_code")
    if automatic:
        # One writer at a time picks the next code, so two onboardings never get the same one.
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_xact_lock(hashtext('people_employee_code'))")
        values["employee_code"] = next_employee_code()
    employee = Employee(**values)
    _save(employee)
    _remember_job_title(employee.job_title, actor)
    record(
        module=MODULE,
        action="employee.create",
        entity_type=ENTITY,
        entity_id=employee.pk,
        actor=actor,
        after=_snapshot(employee),
        sensitive_fields=PRIVATE_FIELDS,
    )
    _announce("created", employee, None, actor)
    return employee


@transaction.atomic
def update_employee(
    employee_id: uuid.UUID | str, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> Employee:
    """Change profile fields and the reporting manager. Department and branch change only through
    :func:`transfer_employee`."""
    _reject_unknown(data, PROFILE_FIELDS + MANAGER_FIELDS)
    employee = _get(employee_id, lock=True)
    if employee.status != Employee.Status.ACTIVE:
        raise StateInvalid("Inactive employees cannot be changed; reactivate the employee first.")
    values = _profile(data, creating=False)
    for field in MANAGER_FIELDS:
        if field in data:
            values[field] = _manager(employee, data[field], field)
    line = values.get("manager_id", employee.manager_id)
    if values.get("dotted_line_manager_id", employee.dotted_line_manager_id) == line and line:
        values["dotted_line_manager_id"] = None
    before = _snapshot(employee)
    for name, value in values.items():
        setattr(employee, name, value)
    _save(employee)
    _remember_job_title(employee.job_title, actor)
    record(
        module=MODULE,
        action="employee.update",
        entity_type=ENTITY,
        entity_id=employee.pk,
        actor=actor,
        before=before,
        after=_snapshot(employee),
        sensitive_fields=PRIVATE_FIELDS,
        # A new line manager gains sight of the person's notes, training and requests, and the
        # right to decide their requests: a change of the line is a security entry (F4).
        security=before["manager_id"] != employee.manager_id,
    )
    _announce("updated", employee, before, actor)
    return employee


SELF_EDIT_FIELDS = ("personal_email", "personal_phone")


@transaction.atomic
def update_own_contact(
    employee_id: uuid.UUID | str, data: Mapping[str, Any], *, actor: Actor
) -> Employee:
    """The employee changes their own personal email and phone (nothing else)."""
    _reject_unknown(data, SELF_EDIT_FIELDS)
    employee = _get(employee_id, lock=True)
    if employee.status != Employee.Status.ACTIVE:
        raise StateInvalid("Inactive employees cannot be changed.")
    values = _profile(data, creating=False)
    before = _snapshot(employee)
    for name, value in values.items():
        setattr(employee, name, value)
    _save(employee)
    record(
        module=MODULE,
        action="employee.update_own_contact",
        entity_type=ENTITY,
        entity_id=employee.pk,
        actor=actor,
        before=before,
        after=_snapshot(employee),
        sensitive_fields=PRIVATE_FIELDS,
    )
    return employee


@transaction.atomic
def transfer_employee(
    employee_id: uuid.UUID | str,
    *,
    department_id: uuid.UUID | str | None = None,
    branch_id: uuid.UUID | str | None = None,
    actor: Actor = SYSTEM_ACTOR,
) -> Employee:
    """Change the primary department and/or branch.

    Permission ``people.employee.transfer`` from P1-F. Audited with before and after placement."""
    data: dict[str, Any] = {}
    if department_id is not None:
        data["department_id"] = department_id
    if branch_id is not None:
        data["branch_id"] = branch_id
    if not data:
        raise ValidationFailed("Give a new department, a new branch or both.")
    employee = _get(employee_id, lock=True)
    if employee.status != Employee.Status.ACTIVE:
        raise StateInvalid("Only active employees can be transferred.")
    values = _placement(data, required=False)
    if all(getattr(employee, k) == v for k, v in values.items()):
        raise ValidationFailed("The employee is already in this department and branch.")
    before = _snapshot(employee)
    for name, value in values.items():
        setattr(employee, name, value)
    _save(employee)
    record(
        module=MODULE,
        action="employee.transfer",
        entity_type=ENTITY,
        entity_id=employee.pk,
        actor=actor,
        before=before,
        after=_snapshot(employee),
        context=_access_context(employee, before),
        sensitive_fields=PRIVATE_FIELDS,
    )
    _announce("transfer", employee, before, actor)
    return employee


def _text(value: Any) -> str | None:
    return None if value is None else str(value)


def _access_context(employee: Employee, before: dict[str, Any]) -> dict[str, Any]:
    """authorization-model.md 6: a transfer changes the implicit department and branch range of the
    linked account, so the entry names that account and the ranges before and after."""
    from orgflow.modules.accounts.interface import User

    linked = User.objects.filter(employee=employee).values_list("pk", flat=True).first()
    if linked is None:
        return {}
    return {
        "linked_user_id": str(linked),
        "implicit_range": {
            "before": {
                "department_id": _text(before.get("department_id")),
                "branch_id": _text(before.get("branch_id")),
            },
            "after": {
                "department_id": _text(employee.department_id),
                "branch_id": _text(employee.branch_id),
            },
        },
    }


@transaction.atomic
def deactivate_employee(
    employee_id: uuid.UUID | str,
    *,
    left_on: dt.date | None = None,
    replacement_manager_id: uuid.UUID | str | None = None,
    actor: Actor = SYSTEM_ACTOR,
    keep_account: bool = False,
) -> Employee:
    """Deactivate an employee (BR-05: no hard delete). The linked sign-in account is switched off
    with it (Accounts reacts to the event) unless ``keep_account`` is given (an offboarding that
    switches the account off the day after). Refused while the employee has active direct
    reports, unless ``replacement_manager_id`` is given: then every active direct report is moved to
    the replacement first (each move audited)."""
    employee = _get(employee_id, lock=True)
    if employee.status != Employee.Status.ACTIVE:
        raise StateInvalid("The employee is already inactive.")
    reports = list(
        Employee.objects.select_for_update().filter(manager=employee, status=Employee.Status.ACTIVE)
    )
    if reports and replacement_manager_id is None:
        raise DependencyViolation(
            f"The employee has {len(reports)} active direct report(s); give a replacement manager.",
            details=[
                {
                    "field": "replacement_manager_id",
                    "code": "REQUIRED",
                    "message": "A replacement manager is required.",
                }
            ],
        )
    if reports:
        replacement = _manager(None, replacement_manager_id)
        if replacement == employee.pk:
            raise ValidationFailed(
                details=[
                    _error(
                        "replacement_manager_id",
                        "INVALID",
                        "The replacement cannot be the employee being deactivated.",
                    )
                ]
            )
        for report in reports:
            new_manager = _manager(report, replacement)
            before = _snapshot(report)
            report.manager_id = new_manager
            _save(report)
            record(
                module=MODULE,
                action="employee.update",
                entity_type=ENTITY,
                entity_id=report.pk,
                actor=actor,
                before=before,
                after=_snapshot(report),
                sensitive_fields=PRIVATE_FIELDS,
                context={"reason": "manager_deactivated", "previous_manager_id": employee.pk},
            )
            _announce("updated", report, before, actor, reason="manager_deactivated")
    # A dotted line to someone who leaves ends with them (it carries no approvals to hand over).
    for report in Employee.objects.select_for_update().filter(dotted_line_manager=employee):
        before = _snapshot(report)
        report.dotted_line_manager_id = None
        _save(report)
        record(
            module=MODULE,
            action="employee.update",
            entity_type=ENTITY,
            entity_id=report.pk,
            actor=actor,
            before=before,
            after=_snapshot(report),
            sensitive_fields=PRIVATE_FIELDS,
            context={"reason": "manager_deactivated", "previous_manager_id": employee.pk},
        )
        _announce("updated", report, before, actor, reason="manager_deactivated")
    before = _snapshot(employee)
    employee.status = Employee.Status.INACTIVE
    employee.left_on = left_on
    _save(employee)
    record(
        module=MODULE,
        action="employee.deactivate",
        entity_type=ENTITY,
        entity_id=employee.pk,
        actor=actor,
        before=before,
        after=_snapshot(employee),
        sensitive_fields=PRIVATE_FIELDS,
    )
    _announce("deactivated", employee, before, actor, keep_account=keep_account)
    return employee


@transaction.atomic
def reactivate_employee(employee_id: uuid.UUID | str, *, actor: Actor = SYSTEM_ACTOR) -> Employee:
    """Reactivate an employee. Their department and branch must still be active; a manager who is no
    longer active is cleared."""
    employee = _get(employee_id, lock=True)
    if employee.status == Employee.Status.ACTIVE:
        raise StateInvalid("The employee is already active.")
    _placement(
        {"department_id": employee.department_id, "branch_id": employee.branch_id}, required=True
    )
    before = _snapshot(employee)
    employee.status = Employee.Status.ACTIVE
    employee.left_on = None
    if (
        employee.manager_id is not None
        and not Employee.objects.filter(
            pk=employee.manager_id, status=Employee.Status.ACTIVE
        ).exists()
    ):
        employee.manager_id = None
    if (
        employee.dotted_line_manager_id is not None
        and not Employee.objects.filter(
            pk=employee.dotted_line_manager_id, status=Employee.Status.ACTIVE
        ).exists()
    ):
        employee.dotted_line_manager_id = None
    _save(employee)
    record(
        module=MODULE,
        action="employee.reactivate",
        entity_type=ENTITY,
        entity_id=employee.pk,
        actor=actor,
        before=before,
        after=_snapshot(employee),
        sensitive_fields=PRIVATE_FIELDS,
    )
    _announce("reactivated", employee, before, actor)
    return employee
