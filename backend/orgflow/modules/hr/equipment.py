"""Equipment issued to employees (PO decision 2026-12-21): what was given to whom, with the serial
number or asset tag, and when it came back. A serial or tag is issued to one person at a time.

An onboarding task of kind ``equipment`` finishes by itself when equipment is recorded
(onboarding.py); every change here settles those tasks.
"""

import datetime as dt
from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Case, IntegerField, QuerySet, Value, When

from orgflow.common.errors import NotFound, ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.hr.config import MODULE, PROFILES, error
from orgflow.modules.hr.models import EQUIPMENT_CONDITIONS, EQUIPMENT_KINDS, EmployeeEquipment
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.people.interface import Employee

WRITE_FIELDS = ("kind", "make_model", "serial_or_tag", "issued_on", "condition", "note")
UPDATE_FIELDS = (*WRITE_FIELDS, "returned_on", "return_note")
IN_USE = "This serial number or tag is already issued to someone and not returned yet."


def snapshot(e: EmployeeEquipment) -> dict[str, Any]:
    return {
        "kind": e.kind,
        "make_model": e.make_model,
        "serial_or_tag": e.serial_or_tag,
        "issued_on": e.issued_on,
        "condition": e.condition,
        "returned_on": e.returned_on,
    }


def equipment_of(employee_id: Any) -> QuerySet[EmployeeEquipment]:
    """Issued items first, then returned ones, newest first."""
    return EmployeeEquipment.objects.filter(employee_id=employee_id).order_by(
        Case(
            When(returned_on__isnull=True, then=Value(0)),
            default=Value(1),
            output_field=IntegerField(),
        ),
        "-issued_on",
        "-created_at",
        "id",
    )


def get_equipment(
    employee_id: Any, equipment_id: Any, *, lock: bool = False
) -> EmployeeEquipment | None:
    queryset = EmployeeEquipment.objects.filter(employee_id=employee_id)
    try:
        return (queryset.select_for_update() if lock else queryset).filter(pk=equipment_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _text(data: Mapping[str, Any], name: str, maximum: int, *, required: bool) -> str | None:
    if name not in data:
        return None
    value = data[name]
    if value is None and not required:
        return ""
    if (
        not isinstance(value, str)
        or len(value.strip()) > maximum
        or (required and not value.strip())
    ):
        message = "Fill this in." if required else f"Use at most {maximum} characters."
        raise ValidationFailed(details=[error(name, "INVALID", message)])
    return value.strip()


def _date(data: Mapping[str, Any], name: str, *, nullable: bool) -> dt.date | None:
    raw = data[name]
    if raw in (None, "") and nullable:
        return None
    try:
        return dt.date.fromisoformat(str(raw))
    except ValueError:
        raise ValidationFailed(details=[error(name, "INVALID", "Use YYYY-MM-DD.")]) from None


def _clean(
    data: Mapping[str, Any], current: EmployeeEquipment | None, *, creating: bool
) -> dict[str, Any]:
    allowed = WRITE_FIELDS if creating else UPDATE_FIELDS
    unknown = sorted(set(data) - set(allowed))
    if unknown:
        raise ValidationFailed(
            details=[error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )
    missing = [
        n
        for n in ("kind", "make_model", "serial_or_tag", "issued_on")
        if creating and n not in data
    ]
    if missing:
        raise ValidationFailed(details=[error(n, "REQUIRED", "Fill this in.") for n in missing])
    clean: dict[str, Any] = {}
    if "kind" in data:
        if data["kind"] not in EQUIPMENT_KINDS:
            raise ValidationFailed(details=[error("kind", "INVALID", "Choose a kind.")])
        clean["kind"] = data["kind"]
    if "condition" in data:
        if data["condition"] not in EQUIPMENT_CONDITIONS:
            raise ValidationFailed(details=[error("condition", "INVALID", "Choose a condition.")])
        clean["condition"] = data["condition"]
    for name, maximum, required in (
        ("make_model", 150, True),
        ("serial_or_tag", 100, True),
        ("note", 500, False),
        ("return_note", 500, False),
    ):
        text = _text(data, name, maximum, required=required)
        if text is not None:
            clean[name] = text
    if "issued_on" in data:
        clean["issued_on"] = _date(data, "issued_on", nullable=False)
    if "returned_on" in data:
        clean["returned_on"] = _date(data, "returned_on", nullable=True)
    issued = clean.get("issued_on", current.issued_on if current else None)
    returned = clean.get("returned_on", current.returned_on if current else None)
    if issued and returned and returned < issued:
        raise ValidationFailed(
            details=[error("returned_on", "INVALID", "The return date is before the issue date.")]
        )
    return clean


def _serial_in_use(serial: str, *, exclude: Any = None) -> bool:
    found = EmployeeEquipment.objects.filter(serial_or_tag__iexact=serial, returned_on__isnull=True)
    return (found.exclude(pk=exclude) if exclude else found).exists()


def _settle(employee_id: Any, actor: Actor) -> None:
    from orgflow.modules.hr import onboarding

    onboarding.sync_automatic_tasks(employee_id, actor=actor)


@requires_module(MODULE, PROFILES)
@transaction.atomic
def add_equipment(
    employee_id: Any, data: Mapping[str, Any], *, user: Any = None, actor: Actor = SYSTEM_ACTOR
) -> EmployeeEquipment:
    try:
        employee = Employee.objects.get(pk=employee_id, status=Employee.Status.ACTIVE)
    except (Employee.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Employee not found.") from None
    clean = _clean(data, None, creating=True)
    if clean.get("returned_on") is not None:
        raise ValidationFailed(details=[error("returned_on", "INVALID", "Not returned yet.")])
    if _serial_in_use(clean["serial_or_tag"]):
        raise ValidationFailed(details=[error("serial_or_tag", "IN_USE", IN_USE)])
    try:
        with transaction.atomic():
            item = EmployeeEquipment.objects.create(
                employee=employee,
                created_by=user if getattr(user, "pk", None) else None,
                **clean,
            )
    except IntegrityError:  # a concurrent record with the same serial won
        raise ValidationFailed(details=[error("serial_or_tag", "IN_USE", IN_USE)]) from None
    record(
        module=MODULE,
        action="hr_equipment.create",
        entity_type="hr.equipment",
        entity_id=item.pk,
        actor=actor,
        after={**snapshot(item), "employee": str(employee.pk)},
    )
    _settle(employee.pk, actor)
    return item


@requires_module(MODULE, PROFILES)
@transaction.atomic
def update_equipment(
    employee_id: Any,
    equipment_id: Any,
    data: Mapping[str, Any],
    *,
    actor: Actor = SYSTEM_ACTOR,
) -> EmployeeEquipment:
    """Edit a record, or return it (``returned_on`` and ``return_note``)."""
    item = get_equipment(employee_id, equipment_id, lock=True)
    if item is None:
        raise NotFound("Equipment not found.")
    clean = _clean(data, item, creating=False)
    before = snapshot(item)
    serial = clean.get("serial_or_tag", item.serial_or_tag)
    still_out = clean.get("returned_on", item.returned_on) is None
    if still_out and _serial_in_use(serial, exclude=item.pk):
        raise ValidationFailed(details=[error("serial_or_tag", "IN_USE", IN_USE)])
    for name, value in clean.items():
        setattr(item, name, value)
    try:
        with transaction.atomic():
            item.save()
    except IntegrityError:
        raise ValidationFailed(details=[error("serial_or_tag", "IN_USE", IN_USE)]) from None
    returned_now = before["returned_on"] is None and item.returned_on is not None
    record(
        module=MODULE,
        action="hr_equipment.return" if returned_now else "hr_equipment.update",
        entity_type="hr.equipment",
        entity_id=item.pk,
        actor=actor,
        before=before,
        after=snapshot(item),
        context={"employee": str(item.employee_id)},
    )
    _settle(item.employee_id, actor)
    return item


def body(e: EmployeeEquipment) -> dict[str, Any]:
    return {
        "id": e.pk,
        "employee_id": e.employee_id,
        "kind": e.kind,
        "make_model": e.make_model,
        "serial_or_tag": e.serial_or_tag,
        "issued_on": e.issued_on,
        "condition": e.condition,
        "note": e.note,
        "returned_on": e.returned_on,
        "return_note": e.return_note,
        "status": "returned" if e.returned_on else "issued",
        "created_at": e.created_at,
    }
