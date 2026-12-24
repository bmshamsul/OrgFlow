"""Attendance configuration: settings, shifts, shift assignments and branch geofences."""

import datetime as dt
import uuid
from collections.abc import Collection, Mapping
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common.errors import Conflict, DependencyViolation, NotFound, ValidationFailed
from orgflow.modules.attendance import policy, timeutil
from orgflow.modules.attendance.models import (
    AttendanceSettings,
    BranchGeofence,
    Shift,
    ShiftAssignment,
)
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.organization.interface import WEEKDAYS, branch
from orgflow.modules.people.interface import employee as find_employee

MODULE = "attendance"
SHIFTS = "attendance.shifts"
CHECKIN = "attendance.checkin"
MAX_BULK = 200


def _bad(field: str, code: str, message: str) -> ValidationFailed:
    return ValidationFailed(details=[timeutil.error(field, code, message)])


def _int(data: Mapping[str, Any], name: str, low: int, high: int) -> int:
    value = data[name]
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise _bad(name, "INVALID", f"Use a whole number from {low} to {high}.")
    return value


# --- settings -----------------------------------------------------------------------------------


def get_settings() -> AttendanceSettings:
    """The settings row (created with its defaults the first time it is needed)."""
    found = AttendanceSettings.objects.select_related("default_shift").first()
    if found is not None:
        return found
    try:
        with transaction.atomic():
            return AttendanceSettings.objects.create()
    except IntegrityError:  # two requests created it at once
        return AttendanceSettings.objects.select_related("default_shift").get()


def settings_snapshot(s: AttendanceSettings) -> dict[str, Any]:
    return {
        "web_checkin_enabled": s.web_checkin_enabled,
        **policy.from_settings(s).as_dict(),
        "auto_close_after_hours": s.auto_close_after_hours,
        "default_shift_id": str(s.default_shift_id) if s.default_shift_id else None,
    }


_SETTING_KEYS = {
    "web_checkin_enabled",
    "auto_close_after_hours",
    "default_shift_id",
    "late_after_minutes",  # the old name of grace_minutes
    *policy.KEYS,
}


@requires_module(MODULE)
@transaction.atomic
def update_settings(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> AttendanceSettings:
    unknown = sorted(set(data) - _SETTING_KEYS)
    if unknown:
        raise _bad(unknown[0], "UNKNOWN", "This setting does not exist.")
    data = dict(data)
    if "late_after_minutes" in data:
        data.setdefault("grace_minutes", data["late_after_minutes"])
        del data["late_after_minutes"]
    get_settings()
    current = AttendanceSettings.objects.select_for_update().get()
    before = settings_snapshot(current)
    if "web_checkin_enabled" in data:
        if not isinstance(data["web_checkin_enabled"], bool):
            raise _bad("web_checkin_enabled", "INVALID", "Use true or false.")
        current.web_checkin_enabled = data["web_checkin_enabled"]
    rules = policy.clean_overrides({k: v for k, v in data.items() if k in policy.KEYS})
    if rules:
        policy.validated(policy.from_settings(current), rules)
        for name, value in rules.items():
            setattr(current, name, value)
        for overriding in Shift.objects.exclude(policy__isnull=True):
            policy.check_order(policy.resolve(overriding, current))
    if "auto_close_after_hours" in data:
        current.auto_close_after_hours = _int(data, "auto_close_after_hours", 1, 48)
    if "default_shift_id" in data:
        shift_id = data["default_shift_id"]
        if shift_id in (None, ""):
            current.default_shift = None
        else:
            shift = _find_shift(shift_id)
            if shift is None or not shift.is_active:
                raise _bad("default_shift_id", "INVALID", "Choose an active shift.")
            current.default_shift = shift
    current.save()
    record(
        module=MODULE,
        action="attendance_settings.update",
        entity_type="attendance_settings",
        entity_id=current.pk,
        actor=actor,
        before=before,
        after=settings_snapshot(current),
    )
    return current


@requires_module(MODULE, SHIFTS)
@transaction.atomic
def set_shift_policy(
    shift_id: Any, data: Mapping[str, Any] | None, *, actor: Actor = SYSTEM_ACTOR
) -> Shift:
    """Replace the rules a shift overrides (an empty mapping or ``None`` returns it to the
    company default)."""
    shift = _locked_shift(shift_id)
    overrides = policy.clean_overrides(data or {})
    policy.validated(policy.from_settings(get_settings()), overrides)
    before = dict(shift.policy or {})
    shift.policy = overrides or None
    shift.save(update_fields=["policy", "updated_at"])
    record(
        module=MODULE,
        action="attendance_shift.policy",
        entity_type="attendance_shift",
        entity_id=shift.pk,
        actor=actor,
        before=before,
        after=dict(overrides),
    )
    return shift


# --- shifts -------------------------------------------------------------------------------------


def _find_shift(shift_id: Any) -> Shift | None:
    try:
        return Shift.objects.filter(pk=shift_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _time(value: Any, field: str) -> dt.time:
    if not isinstance(value, str):
        raise _bad(field, "REQUIRED", "Give a time such as 09:00.")
    try:
        parsed = dt.time.fromisoformat(value.strip())
    except ValueError:
        raise _bad(field, "INVALID", "Use a time such as 09:00.") from None
    return parsed.replace(second=0, microsecond=0, tzinfo=None)


def _weekdays(value: Any) -> list[str] | None:
    if value is None:
        return None
    if (
        not isinstance(value, list)
        or not value
        or any(not isinstance(d, str) or d not in WEEKDAYS for d in value)
    ):
        raise _bad("weekdays", "INVALID", "Use a list of weekday names, or null.")
    return [d for d in WEEKDAYS if d in value]


def shift_snapshot(shift: Shift) -> dict[str, Any]:
    return {
        "name": shift.name,
        "start_time": shift.start_time.strftime("%H:%M"),
        "end_time": shift.end_time.strftime("%H:%M"),
        "crosses_midnight": shift.crosses_midnight,
        "break_minutes": shift.break_minutes,
        "weekdays": shift.weekdays,
        "is_active": shift.is_active,
        "policy": shift.policy,
    }


def _clean_shift(data: Mapping[str, Any], current: Shift | None) -> dict[str, Any]:
    allowed = {
        "name",
        "start_time",
        "end_time",
        "crosses_midnight",
        "break_minutes",
        "weekdays",
        "is_active",
    }
    unknown = sorted(set(data) - allowed)
    if unknown:
        raise _bad(unknown[0], "UNKNOWN", "This field does not exist.")
    clean: dict[str, Any] = {}
    creating = current is None
    if "name" in data or creating:
        name = data.get("name")
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 100:
            raise _bad("name", "INVALID", "Give a name of 1 to 100 characters.")
        clean["name"] = name.strip()
    for field in ("start_time", "end_time"):
        if field in data or creating:
            clean[field] = _time(data.get(field), field)
    if "crosses_midnight" in data:
        if not isinstance(data["crosses_midnight"], bool):
            raise _bad("crosses_midnight", "INVALID", "Use true or false.")
        clean["crosses_midnight"] = data["crosses_midnight"]
    if "break_minutes" in data:
        clean["break_minutes"] = _int(data, "break_minutes", 0, 480)
    if "weekdays" in data:
        clean["weekdays"] = _weekdays(data["weekdays"])
    if "is_active" in data:
        if not isinstance(data["is_active"], bool):
            raise _bad("is_active", "INVALID", "Use true or false.")
        clean["is_active"] = data["is_active"]
    start = clean.get("start_time", current.start_time if current else None)
    end = clean.get("end_time", current.end_time if current else None)
    crosses = clean.get("crosses_midnight", current.crosses_midnight if current else False)
    if start is not None and end is not None:
        if crosses and end >= start:
            raise _bad("end_time", "INVALID", "A shift past midnight ends before it starts.")
        if not crosses and end <= start:
            raise _bad(
                "end_time", "INVALID", "The shift must end after it starts (or cross midnight)."
            )
    return clean


@requires_module(MODULE, SHIFTS)
@transaction.atomic
def create_shift(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> Shift:
    clean = _clean_shift(data, None)
    try:
        with transaction.atomic():
            shift = Shift.objects.create(**clean)
    except IntegrityError:
        raise Conflict("A shift with this name already exists.") from None
    record(
        module=MODULE,
        action="attendance_shift.create",
        entity_type="attendance_shift",
        entity_id=shift.pk,
        actor=actor,
        after=shift_snapshot(shift),
    )
    return shift


def _locked_shift(shift_id: Any) -> Shift:
    try:
        return Shift.objects.select_for_update().get(pk=shift_id)
    except (Shift.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Shift not found.") from None


@requires_module(MODULE, SHIFTS)
@transaction.atomic
def update_shift(shift_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> Shift:
    shift = _locked_shift(shift_id)
    clean = _clean_shift(data, shift)
    if (
        clean.get("is_active") is False
        and AttendanceSettings.objects.filter(default_shift=shift).exists()
    ):
        raise DependencyViolation("This is the default shift. Choose another default first.")
    before = shift_snapshot(shift)
    for name, value in clean.items():
        setattr(shift, name, value)
    try:
        with transaction.atomic():
            shift.save()
    except IntegrityError:
        raise Conflict("A shift with this name already exists.") from None
    record(
        module=MODULE,
        action="attendance_shift.update",
        entity_type="attendance_shift",
        entity_id=shift.pk,
        actor=actor,
        before=before,
        after=shift_snapshot(shift),
    )
    return shift


@requires_module(MODULE, SHIFTS)
@transaction.atomic
def delete_shift(shift_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    """Only a shift that was never assigned or used as the default can be deleted (BR-05)."""
    shift = _locked_shift(shift_id)
    if (
        shift.assignments.exists()
        or AttendanceSettings.objects.filter(default_shift=shift).exists()
    ):
        raise DependencyViolation("This shift is in use. Make it inactive instead.")
    before = shift_snapshot(shift)
    pk = shift.pk
    shift.delete()
    record(
        module=MODULE,
        action="attendance_shift.delete",
        entity_type="attendance_shift",
        entity_id=pk,
        actor=actor,
        before=before,
    )


# --- shift assignments --------------------------------------------------------------------------


def assignment_snapshot(a: ShiftAssignment) -> dict[str, Any]:
    return {
        "employee": str(a.employee_id),
        "shift": str(a.shift_id),
        "valid_from": a.valid_from.isoformat(),
        "valid_to": a.valid_to.isoformat() if a.valid_to else None,
    }


@requires_module(MODULE, SHIFTS)
@transaction.atomic
def assign_shift(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> list[ShiftAssignment]:
    """Give one or more employees a shift from a date. An assignment that is open on that date
    ends the day before; one that starts later or on the same day is a conflict."""
    unknown = sorted(
        set(data) - {"employee_id", "employee_ids", "shift_id", "valid_from", "valid_to"}
    )
    if unknown:
        raise _bad(unknown[0], "UNKNOWN", "This field does not exist.")
    ids = data.get("employee_ids")
    if ids is None and data.get("employee_id"):
        ids = [data["employee_id"]]
    if not isinstance(ids, list) or not ids or len(ids) > MAX_BULK:
        raise _bad("employee_ids", "INVALID", f"Give 1 to {MAX_BULK} employees.")
    shift = _find_shift(data.get("shift_id"))
    if shift is None or not shift.is_active:
        raise _bad("shift_id", "INVALID", "Choose an active shift.")
    valid_from = timeutil.parse_date(data.get("valid_from"), "valid_from")
    valid_to = timeutil.parse_date(data["valid_to"], "valid_to") if data.get("valid_to") else None
    if valid_to is not None and valid_to < valid_from:
        raise _bad("valid_to", "INVALID", "The end date is before the start date.")
    employees = []
    for raw in dict.fromkeys(str(i) for i in ids):
        employee = find_employee(raw)
        if employee is None:
            raise _bad("employee_ids", "INVALID", "One of the employees does not exist.")
        employees.append(employee)
    created: list[ShiftAssignment] = []
    for employee in employees:
        rows = list(ShiftAssignment.objects.select_for_update().filter(employee_id=employee.pk))
        for existing in rows:
            ends = existing.valid_to
            overlaps = existing.valid_from <= (valid_to or dt.date.max) and (
                ends is None or ends >= valid_from
            )
            if not overlaps:
                continue
            if existing.valid_from >= valid_from:
                raise Conflict(
                    f"{employee.full_name} already has a shift from "
                    f"{existing.valid_from.isoformat()}. End or remove it first."
                )
            before = assignment_snapshot(existing)
            existing.valid_to = valid_from - dt.timedelta(days=1)
            existing.save(update_fields=["valid_to"])
            record(
                module=MODULE,
                action="attendance_shift_assignment.update",
                entity_type="attendance_shift_assignment",
                entity_id=existing.pk,
                actor=actor,
                before=before,
                after=assignment_snapshot(existing),
            )
        assignment = ShiftAssignment.objects.create(
            employee=employee, shift=shift, valid_from=valid_from, valid_to=valid_to
        )
        record(
            module=MODULE,
            action="attendance_shift_assignment.create",
            entity_type="attendance_shift_assignment",
            entity_id=assignment.pk,
            actor=actor,
            after=assignment_snapshot(assignment),
        )
        created.append(assignment)
    return created


def _locked_assignment(assignment_id: Any) -> ShiftAssignment:
    try:
        return ShiftAssignment.objects.select_for_update().get(pk=assignment_id)
    except (ShiftAssignment.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Shift assignment not found.") from None


@requires_module(MODULE, SHIFTS)
@transaction.atomic
def end_assignment(
    assignment_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> ShiftAssignment:
    assignment = _locked_assignment(assignment_id)
    if set(data) - {"valid_to"} or "valid_to" not in data:
        raise _bad("valid_to", "REQUIRED", "Give the last day of the shift, or null.")
    value = data["valid_to"]
    new_end = None if value in (None, "") else timeutil.parse_date(value, "valid_to")
    if new_end is not None and new_end < assignment.valid_from:
        raise _bad("valid_to", "INVALID", "The end date is before the start date.")
    for other in (
        ShiftAssignment.objects.select_for_update()
        .filter(employee_id=assignment.employee_id)
        .exclude(pk=assignment.pk)
    ):
        if other.valid_from > assignment.valid_from and (
            new_end is None or new_end >= other.valid_from
        ):
            raise Conflict("This would overlap the next shift of this employee.")
    before = assignment_snapshot(assignment)
    assignment.valid_to = new_end
    assignment.save(update_fields=["valid_to"])
    record(
        module=MODULE,
        action="attendance_shift_assignment.update",
        entity_type="attendance_shift_assignment",
        entity_id=assignment.pk,
        actor=actor,
        before=before,
        after=assignment_snapshot(assignment),
    )
    return assignment


@requires_module(MODULE, SHIFTS)
@transaction.atomic
def remove_assignment(assignment_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    """Remove an assignment that has not started yet; one in effect is ended instead."""
    assignment = _locked_assignment(assignment_id)
    if assignment.valid_from <= timeutil.today():
        raise DependencyViolation("This shift has started. End it instead.")
    before = assignment_snapshot(assignment)
    pk = assignment.pk
    assignment.delete()
    record(
        module=MODULE,
        action="attendance_shift_assignment.delete",
        entity_type="attendance_shift_assignment",
        entity_id=pk,
        actor=actor,
        before=before,
    )


@dataclass
class ShiftIndex:
    """Which shift applies to whom on which day, loaded once for a set of employees and dates."""

    default: Shift | None
    by_employee: dict[uuid.UUID, list[ShiftAssignment]]

    @classmethod
    def load(
        cls, employee_ids: Collection[uuid.UUID], start: dt.date, end: dt.date
    ) -> "ShiftIndex":
        default = get_settings().default_shift
        by_employee: dict[uuid.UUID, list[ShiftAssignment]] = {}
        rows = (
            ShiftAssignment.objects.filter(employee_id__in=list(employee_ids), valid_from__lte=end)
            .exclude(valid_to__lt=start)
            .select_related("shift")
            .order_by("valid_from")
        )
        for row in rows:
            by_employee.setdefault(row.employee_id, []).append(row)
        return cls(default, by_employee)

    def shift(self, employee_id: uuid.UUID, day: dt.date) -> Shift | None:
        for row in self.by_employee.get(employee_id, ()):
            if row.valid_from <= day and (row.valid_to is None or row.valid_to >= day):
                return row.shift
        return self.default


def shift_for(employee_id: uuid.UUID, day: dt.date) -> Shift | None:
    return ShiftIndex.load([employee_id], day, day).shift(employee_id, day)


def is_working_weekday(shift: Shift | None, day: dt.date, off: frozenset[int]) -> bool:
    """Whether ``day`` is a working day by weekday: the shift's own days, else the organization's
    (holidays are decided separately)."""
    if shift is not None and shift.weekdays is not None:
        return WEEKDAYS[day.weekday()] in shift.weekdays
    return day.weekday() not in off


# --- geofences ----------------------------------------------------------------------------------


def geofence_snapshot(g: BranchGeofence) -> dict[str, Any]:
    return {
        "branch": str(g.branch_id),
        "latitude": str(g.latitude),
        "longitude": str(g.longitude),
        "radius_m": g.radius_m,
    }


def _coordinate(value: Any, field: str, limit: int) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (int, float, str, Decimal)):
        raise _bad(field, "INVALID", "Give a number.")
    try:
        number = Decimal(str(value)).quantize(Decimal("0.000001"))
    except InvalidOperation:
        raise _bad(field, "INVALID", "Give a number.") from None
    if not -limit <= number <= limit:
        raise _bad(field, "INVALID", f"Use a value from -{limit} to {limit}.")
    return number


@requires_module(MODULE, CHECKIN)
@transaction.atomic
def set_geofence(
    branch_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> BranchGeofence:
    unknown = sorted(set(data) - {"latitude", "longitude", "radius_m"})
    if unknown:
        raise _bad(unknown[0], "UNKNOWN", "This field does not exist.")
    found = branch(branch_id, include_inactive=True) if branch_id else None
    if found is None:
        raise NotFound("Branch not found.")
    latitude = _coordinate(data.get("latitude"), "latitude", 90)
    longitude = _coordinate(data.get("longitude"), "longitude", 180)
    radius = data.get("radius_m")
    if isinstance(radius, bool) or not isinstance(radius, int) or not 10 <= radius <= 50000:
        raise _bad("radius_m", "INVALID", "Use a radius from 10 to 50000 metres.")
    existing = BranchGeofence.objects.select_for_update().filter(branch_id=found.pk).first()
    before = geofence_snapshot(existing) if existing else None
    if existing is None:
        fence = BranchGeofence.objects.create(
            branch_id=found.pk, latitude=latitude, longitude=longitude, radius_m=radius
        )
    else:
        fence = existing
        fence.latitude, fence.longitude, fence.radius_m = latitude, longitude, radius
        fence.save()
    record(
        module=MODULE,
        action="attendance_geofence.set",
        entity_type="attendance_geofence",
        entity_id=fence.pk,
        actor=actor,
        before=before,
        after=geofence_snapshot(fence),
    )
    return fence


@requires_module(MODULE, CHECKIN)
@transaction.atomic
def remove_geofence(branch_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    try:
        fence = BranchGeofence.objects.select_for_update().filter(branch_id=branch_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        fence = None
    if fence is None:
        raise NotFound("This branch has no check-in area.")
    before = geofence_snapshot(fence)
    pk = fence.pk
    fence.delete()
    record(
        module=MODULE,
        action="attendance_geofence.remove",
        entity_type="attendance_geofence",
        entity_id=pk,
        actor=actor,
        before=before,
    )
