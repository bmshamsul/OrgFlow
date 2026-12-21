"""Leave rules (BR-42, BR-43; working assumptions DR-44).

* The leave year is the calendar year. Yearly entitlement is granted lazily the first time an
  employee's balance is needed, together with the carry-forward from the year before.
* A balance is the sum of the ledger. Applying reserves the days at once (a ``taken`` entry), so a
  pending application counts as used; rejecting or cancelling returns them (a ``cancelled`` entry).
* Days are counted on the server: every day from start to end except the organization's weekly off
  days and holidays; a half day is 0.5 on a single working day.
* Every change for one employee runs under a PostgreSQL advisory lock, so two requests cannot both
  spend the last days.
* The carry-forward into a year follows the balance of the year before: it is added when the year
  is first used and corrected (by a further ledger entry) whenever the earlier year's balance
  changes afterwards. The ledger is append-only.
* Approved leave that has already started is shortened, not cancelled: it ends the day before the
  cancellation (the start date when it started today) and only the days after that are returned.
"""

import datetime as dt
import uuid
from collections.abc import Collection, Mapping
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, connection, transaction
from django.db.models import Sum

from orgflow.common import clock
from orgflow.common.errors import (
    Conflict,
    DependencyViolation,
    FeatureDisabled,
    ModuleDisabled,
    NotFound,
    PermissionDenied,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.files.interface import link as link_file
from orgflow.modules.leave.models import (
    Holiday,
    LeaveApplication,
    LeaveLedgerEntry,
    LeaveType,
)
from orgflow.modules.modules.interface import publish, requires_module
from orgflow.modules.notifications.interface import notify
from orgflow.modules.organization.interface import WEEKDAYS, get_organization
from orgflow.modules.people.interface import employee as find_employee
from orgflow.modules.people.interface import manager_chain

MODULE = "leave"
SUBJECT = "leave.application"
PURPOSE = "leave.attachment"
APPLICATIONS = "leave.applications"
BALANCES = "leave.balances"
TYPES = "leave.types"
MAX_DAYS_SPAN = 366
MIN_YEAR = 2000
MAX_YEAR = 2100
ZERO = Decimal("0.00")
HALF = Decimal("0.5")
ONE = Decimal("1")
Q2 = Decimal("0.01")


def _error(field_name: str, code: str, message: str) -> dict[str, str]:
    return {"field": field_name, "code": code, "message": message}


def q2(value: Decimal | int | str) -> Decimal:
    return Decimal(value).quantize(Q2)


# --- clock, calendar and locks ------------------------------------------------------------------


def employees_on_leave(employee_ids: Collection[Any], on: dt.date) -> set[Any]:
    """Employees among ``employee_ids`` with approved leave covering ``on``. Half days do not
    count: the person is at work part of the day."""
    return set(
        LeaveApplication.objects.filter(
            employee_id__in=list(employee_ids),
            status=LeaveApplication.Status.APPROVED,
            half_day=False,
            start_date__lte=on,
            end_date__gte=on,
        ).values_list("employee_id", flat=True)
    )


def holidays_between(start: dt.date, end: dt.date) -> set[dt.date]:
    """The holiday dates from ``start`` to ``end`` (asked by Attendance through a provider)."""
    return set(Holiday.objects.filter(date__range=(start, end)).values_list("date", flat=True))


def today() -> dt.date:
    """Today's date in the organization's time zone."""
    try:
        tz = ZoneInfo(get_organization().timezone)
    except Exception:  # unknown zone or no organization yet
        tz = ZoneInfo("UTC")
    return clock.now().astimezone(tz).date()


def lock_employee(employee_id: Any) -> None:
    """Serialize leave changes for one employee until the transaction ends."""
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", [f"leave:{employee_id}"]
        )


def weekly_off_indexes() -> frozenset[int]:
    off = get_organization().weekly_off_days or []
    return frozenset(WEEKDAYS.index(d) for d in off if d in WEEKDAYS)


def holiday_dates(start: dt.date, end: dt.date) -> frozenset[dt.date]:
    return frozenset(
        Holiday.objects.filter(date__range=(start, end)).values_list("date", flat=True)
    )


def day_counts(
    start: dt.date,
    end: dt.date,
    *,
    half_day: bool,
    off: frozenset[int],
    holidays: frozenset[dt.date],
) -> dict[int, Decimal]:
    """Counted days per calendar year between ``start`` and ``end`` (inclusive)."""
    counts: dict[int, Decimal] = {}
    day = start
    while day <= end:
        if day.weekday() not in off and day not in holidays:
            amount = HALF if half_day else ONE
            counts[day.year] = counts.get(day.year, ZERO) + amount
        day += dt.timedelta(days=1)
    return {year: q2(total) for year, total in counts.items()}


def format_range(start: dt.date, end: dt.date) -> str:
    if start == end:
        return f"{start.day} {start:%b %Y}"
    if start.year == end.year and start.month == end.month:
        return f"{start.day}–{end.day} {end:%b %Y}"
    return f"{start.day} {start:%b %Y} – {end.day} {end:%b %Y}"


# --- leave types and holidays -------------------------------------------------------------------

TYPE_FIELDS = (
    "name",
    "code",
    "paid",
    "annual_days",
    "carry_forward_max",
    "allows_half_day",
    "allow_negative",
    "requires_attachment",
    "color",
    "is_active",
)
_BOOLEANS = ("paid", "allows_half_day", "allow_negative", "requires_attachment", "is_active")


def _type_snapshot(t: LeaveType) -> dict[str, Any]:
    return {name: getattr(t, name) for name in TYPE_FIELDS}


def _clean_type(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    errors: list[dict[str, str]] = []
    for name, limit in (("name", 100), ("code", 20)):
        if name in data or creating:
            value = data.get(name)
            if not isinstance(value, str) or not value.strip():
                errors.append(_error(name, "REQUIRED", "This field is required."))
            elif len(value.strip()) > limit:
                errors.append(_error(name, "TOO_LONG", f"Use at most {limit} characters."))
            else:
                clean[name] = value.strip().upper() if name == "code" else value.strip()
    for name in ("annual_days", "carry_forward_max"):
        if name in data:
            try:
                number = Decimal(str(data[name]))
            except Exception:
                errors.append(_error(name, "INVALID", "Must be a number."))
                continue
            if not number.is_finite() or not ZERO <= number <= Decimal("366"):
                errors.append(_error(name, "INVALID", "Use a number from 0 to 366."))
            elif number != number.quantize(Q2):
                errors.append(_error(name, "INVALID", "Use at most two decimals."))
            else:
                clean[name] = q2(number)
    for name in _BOOLEANS:
        if name in data:
            if not isinstance(data[name], bool):
                errors.append(_error(name, "INVALID", "Must be true or false."))
            else:
                clean[name] = data[name]
    if "color" in data:
        color = data["color"]
        if isinstance(color, bool) or not isinstance(color, int) or not 0 <= color <= 7:
            errors.append(_error("color", "INVALID", "Choose a colour from 0 to 7."))
        else:
            clean["color"] = color
    if errors:
        raise ValidationFailed(details=errors)
    return clean


def _type_for_update(type_id: Any) -> LeaveType:
    try:
        return LeaveType.objects.select_for_update().get(pk=type_id)
    except (LeaveType.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Leave type not found.") from None


@requires_module(MODULE, TYPES)
@transaction.atomic
def create_type(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> LeaveType:
    clean = _clean_type(data, creating=True)
    try:
        with transaction.atomic():
            leave_type = LeaveType.objects.create(**clean)
    except IntegrityError:
        raise Conflict("A leave type with this name or code already exists.") from None
    record(
        module=MODULE,
        action="leave_type.create",
        entity_type="leave_type",
        entity_id=leave_type.pk,
        actor=actor,
        after=_type_snapshot(leave_type),
    )
    return leave_type


@requires_module(MODULE, TYPES)
@transaction.atomic
def update_type(type_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> LeaveType:
    leave_type = _type_for_update(type_id)
    clean = _clean_type(data, creating=False)
    before = _type_snapshot(leave_type)
    for name, value in clean.items():
        setattr(leave_type, name, value)
    try:
        with transaction.atomic():
            leave_type.save()
    except IntegrityError:
        raise Conflict("A leave type with this name or code already exists.") from None
    record(
        module=MODULE,
        action="leave_type.update",
        entity_type="leave_type",
        entity_id=leave_type.pk,
        actor=actor,
        before=before,
        after=_type_snapshot(leave_type),
    )
    return leave_type


@requires_module(MODULE, TYPES)
@transaction.atomic
def delete_type(type_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    """Only a type that was never used can be deleted; otherwise make it inactive (BR-05)."""
    leave_type = _type_for_update(type_id)
    if leave_type.applications.exists() or leave_type.ledger.exists():
        raise DependencyViolation("This leave type has been used. Make it inactive instead.")
    before = _type_snapshot(leave_type)
    pk = leave_type.pk
    leave_type.delete()
    record(
        module=MODULE,
        action="leave_type.delete",
        entity_type="leave_type",
        entity_id=pk,
        actor=actor,
        before=before,
    )


def _clean_holiday(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    errors = []
    if "date" in data or creating:
        try:
            clean["date"] = dt.date.fromisoformat(str(data.get("date")))
        except ValueError:
            errors.append(_error("date", "INVALID", "Use YYYY-MM-DD."))
    if "name" in data or creating:
        name = data.get("name")
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 150:
            errors.append(
                _error("name", "INVALID", "Give the holiday a name (up to 150 characters).")
            )
        else:
            clean["name"] = name.strip()
    if errors:
        raise ValidationFailed(details=errors)
    return clean


@requires_module(MODULE, TYPES)
@transaction.atomic
def create_holiday(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> Holiday:
    clean = _clean_holiday(data, creating=True)
    try:
        with transaction.atomic():
            holiday = Holiday.objects.create(**clean)
    except IntegrityError:
        raise Conflict("There is already a holiday on this date.") from None
    record(
        module=MODULE,
        action="holiday.create",
        entity_type="holiday",
        entity_id=holiday.pk,
        actor=actor,
        after={"date": holiday.date, "name": holiday.name},
    )
    return holiday


def _holiday(holiday_id: Any) -> Holiday:
    try:
        return Holiday.objects.select_for_update().get(pk=holiday_id)
    except (Holiday.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Holiday not found.") from None


@requires_module(MODULE, TYPES)
@transaction.atomic
def update_holiday(
    holiday_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> Holiday:
    holiday = _holiday(holiday_id)
    clean = _clean_holiday(data, creating=False)
    before = {"date": holiday.date, "name": holiday.name}
    for name, value in clean.items():
        setattr(holiday, name, value)
    try:
        with transaction.atomic():
            holiday.save()
    except IntegrityError:
        raise Conflict("There is already a holiday on this date.") from None
    record(
        module=MODULE,
        action="holiday.update",
        entity_type="holiday",
        entity_id=holiday.pk,
        actor=actor,
        before=before,
        after={"date": holiday.date, "name": holiday.name},
    )
    return holiday


@requires_module(MODULE, TYPES)
@transaction.atomic
def delete_holiday(holiday_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    holiday = _holiday(holiday_id)
    before = {"date": holiday.date, "name": holiday.name}
    pk = holiday.pk
    holiday.delete()
    record(
        module=MODULE,
        action="holiday.delete",
        entity_type="holiday",
        entity_id=pk,
        actor=actor,
        before=before,
    )


# --- the ledger ---------------------------------------------------------------------------------


def balance(employee_id: Any, leave_type_id: Any, year: int) -> Decimal:
    total = LeaveLedgerEntry.objects.filter(
        employee_id=employee_id, leave_type_id=leave_type_id, year=year
    ).aggregate(total=Sum("delta"))["total"]
    return q2(total or ZERO)


def _add_entry(
    employee_id: Any,
    leave_type_id: Any,
    year: int,
    delta: Decimal,
    reason: str,
    *,
    ref: Any = "",
    note: str = "",
    by: Any = None,
) -> LeaveLedgerEntry:
    entry = LeaveLedgerEntry.objects.create(
        employee_id=employee_id,
        leave_type_id=leave_type_id,
        year=year,
        delta=delta,
        reason=reason,
        ref=str(ref),
        note=note[:300],
        created_by_id=getattr(by, "pk", by),
    )
    _resync_next_year(employee_id, leave_type_id, year)
    return entry


def _resync_next_year(employee_id: Any, leave_type_id: Any, year: int) -> None:
    """The balance of ``year`` changed: when the next year was already opened, its carry-forward
    follows (and so on for the years after it)."""
    if not LeaveLedgerEntry.objects.filter(
        employee_id=employee_id,
        leave_type_id=leave_type_id,
        year=year + 1,
        reason=LeaveLedgerEntry.Reason.ENTITLEMENT,
    ).exists():
        return
    leave_type = LeaveType.objects.filter(pk=leave_type_id).first()
    if leave_type is not None:
        _sync_carry_forward(employee_id, leave_type, year + 1)


def _sync_carry_forward(employee_id: Any, leave_type: LeaveType, year: int) -> None:
    """Make the carry-forward into ``year`` equal what the year before allows (up to the type's
    limit, never negative). Adds one corrective ledger entry when it differs."""
    if leave_type.carry_forward_max <= 0:
        return
    previous = LeaveLedgerEntry.objects.filter(
        employee_id=employee_id, leave_type=leave_type, year=year - 1
    )
    wanted = ZERO
    if previous.exists():
        wanted = q2(
            min(
                leave_type.carry_forward_max,
                max(balance(employee_id, leave_type.pk, year - 1), ZERO),
            )
        )
    current_total = (
        LeaveLedgerEntry.objects.filter(
            employee_id=employee_id,
            leave_type=leave_type,
            year=year,
            reason=LeaveLedgerEntry.Reason.CARRY_FORWARD,
        ).aggregate(total=Sum("delta"))["total"]
        or ZERO
    )
    delta = q2(wanted - current_total)
    if delta == 0:
        return
    _add_entry(
        employee_id,
        leave_type.pk,
        year,
        delta,
        LeaveLedgerEntry.Reason.CARRY_FORWARD,
        note=f"Carried forward from {year - 1}"
        if current_total == 0
        else f"Carry-forward from {year - 1} corrected",
    )
    record(
        module=MODULE,
        action="leave_balance.carry_forward",
        entity_type="leave_balance",
        entity_id=f"{employee_id}:{leave_type.pk}:{year}",
        actor=SYSTEM_ACTOR,
        before={"carried": q2(current_total)},
        after={"carried": wanted},
        context={"from_year": year - 1},
    )


def ensure_entitlement(employee_id: Any, leave_type: LeaveType, year: int) -> None:
    """Grant the yearly entitlement, and the carry-forward from the year before, once. Call under
    ``lock_employee``. The year before is brought up to date first when it has history of its own
    but no entitlement yet, so the carried days are never computed from a half-built year."""
    if leave_type.annual_days == 0 and leave_type.carry_forward_max == 0:
        return
    if LeaveLedgerEntry.objects.filter(
        employee_id=employee_id,
        leave_type=leave_type,
        year=year,
        reason=LeaveLedgerEntry.Reason.ENTITLEMENT,
    ).exists():
        return
    if (
        leave_type.carry_forward_max > 0
        and year > 2000
        and LeaveLedgerEntry.objects.filter(
            employee_id=employee_id, leave_type=leave_type, year=year - 1
        ).exists()
    ):
        ensure_entitlement(employee_id, leave_type, year - 1)
    _add_entry(
        employee_id,
        leave_type.pk,
        year,
        q2(leave_type.annual_days),
        LeaveLedgerEntry.Reason.ENTITLEMENT,
        note=f"Yearly entitlement {year}",
    )
    record(
        module=MODULE,
        action="leave_balance.entitlement",
        entity_type="leave_balance",
        entity_id=f"{employee_id}:{leave_type.pk}:{year}",
        actor=SYSTEM_ACTOR,
        after={"entitlement": q2(leave_type.annual_days)},
        context={"year": year, "leave_type": leave_type.name},
    )
    _sync_carry_forward(employee_id, leave_type, year)


@dataclass
class Balance:
    leave_type: LeaveType
    year: int
    entitlement: Decimal = ZERO
    carried: Decimal = ZERO
    used: Decimal = ZERO  # taken or requested, net of returns
    adjusted: Decimal = ZERO
    available: Decimal = ZERO


def balances_for(employee_id: Any, year: int, *, include_inactive: bool = False) -> list[Balance]:
    """One row per leave type for an employee and year (grants lazily). Callers pass an active
    employee."""
    with transaction.atomic():
        lock_employee(employee_id)
        types = (
            LeaveType.objects.all()
            if include_inactive
            else LeaveType.objects.filter(is_active=True)
        )
        rows = []
        for leave_type in types:
            ensure_entitlement(employee_id, leave_type, year)
            sums: dict[str, Decimal] = {}
            for reason, total in (
                LeaveLedgerEntry.objects.filter(
                    employee_id=employee_id, leave_type=leave_type, year=year
                )
                .values_list("reason")
                .annotate(total=Sum("delta"))
            ):
                sums[reason] = total
            row = Balance(
                leave_type=leave_type,
                year=year,
                entitlement=q2(sums.get("entitlement", ZERO)),
                carried=q2(sums.get("carry_forward", ZERO)),
                used=q2(-(sums.get("taken", ZERO) + sums.get("cancelled", ZERO))),
                adjusted=q2(sums.get("adjustment", ZERO)),
            )
            row.available = q2(sum(sums.values(), ZERO))
            rows.append(row)
    return rows


def ledger_entries(employee_id: Any, year: int, leave_type_id: Any = None) -> Any:
    queryset = LeaveLedgerEntry.objects.filter(employee_id=employee_id, year=year)
    if leave_type_id:
        queryset = queryset.filter(leave_type_id=leave_type_id)
    return queryset.select_related("leave_type", "created_by").order_by("-created_at", "-id")


@requires_module(MODULE, BALANCES)
@transaction.atomic
def adjust_balance(
    employee_id: Any,
    leave_type_id: Any,
    year: int,
    days: Any,
    note: Any,
    *,
    actor: Actor,
) -> LeaveLedgerEntry:
    """Add or remove days by hand (a signed number). The reason is required and kept."""
    errors = []
    try:
        amount = Decimal(str(days))
        if (
            not amount.is_finite()
            or amount == 0
            or abs(amount) > Decimal("366")
            or amount != amount.quantize(Q2)
        ):
            raise ValueError
    except (ValueError, ArithmeticError):
        amount = ZERO
        errors.append(
            _error("days", "INVALID", "Enter days other than 0, with at most two decimals.")
        )
    text = note.strip() if isinstance(note, str) else ""
    if not text or len(text) > 300:
        errors.append(_error("note", "REQUIRED", "Give a reason (up to 300 characters)."))
    if not isinstance(year, int) or not 2000 <= year <= 2100:
        errors.append(_error("year", "INVALID", "Enter a year such as 2027."))
    if errors:
        raise ValidationFailed(details=errors)
    employee = find_employee(employee_id)
    if employee is None:
        raise NotFound("Employee not found.")
    try:
        leave_type = LeaveType.objects.get(pk=leave_type_id)
    except (LeaveType.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise ValidationFailed(
            details=[_error("leave_type_id", "INVALID", "Choose a leave type.")]
        ) from None
    lock_employee(employee.pk)
    ensure_entitlement(employee.pk, leave_type, year)
    current_balance = balance(employee.pk, leave_type.pk, year)
    if current_balance + amount < 0 and not leave_type.allow_negative:
        raise ValidationFailed(
            details=[_error("days", "INSUFFICIENT_BALANCE", "The balance cannot go below zero.")]
        )
    entry = _add_entry(
        employee.pk,
        leave_type.pk,
        year,
        q2(amount),
        LeaveLedgerEntry.Reason.ADJUSTMENT,
        note=text,
        by=actor.user_id,
    )
    record(
        module=MODULE,
        action="leave_balance.adjust",
        entity_type="leave_balance",
        entity_id=f"{employee.pk}:{leave_type.pk}:{year}",
        actor=actor,
        before={"balance": current_balance},
        after={"balance": current_balance + q2(amount)},
        context={"days": q2(amount), "note": text},
    )
    return entry


# --- evaluating and applying --------------------------------------------------------------------


@dataclass
class Evaluation:
    days: Decimal = ZERO
    years: list[dict[str, Any]] = field(default_factory=list)
    problems: list[dict[str, str]] = field(default_factory=list)
    counted: dict[int, Decimal] = field(default_factory=dict)

    @property
    def ok(self) -> bool:
        return not self.problems


def evaluate(
    employee_id: Any,
    leave_type: LeaveType,
    start: dt.date,
    end: dt.date,
    half_day: bool,
    *,
    exclude_application: Any = None,
) -> Evaluation:
    """Count the days and check the rules. Call under ``lock_employee`` when the result is used to
    write."""
    result = Evaluation()
    if not leave_type.is_active:
        result.problems.append(
            _error("leave_type_id", "TYPE_INACTIVE", "This leave type is not in use.")
        )
    if end < start:
        result.problems.append(
            _error("end_date", "INVALID_RANGE", "The end date is before the start date.")
        )
        return result
    if (end - start).days >= MAX_DAYS_SPAN:
        result.problems.append(_error("end_date", "TOO_LONG", "Leave can cover at most one year."))
        return result
    if half_day and (not leave_type.allows_half_day or start != end):
        result.problems.append(
            _error(
                "half_day",
                "HALF_DAY_NOT_ALLOWED",
                "A half day is possible for a single day of a type that allows it.",
            )
        )
        return result
    counts = day_counts(
        start,
        end,
        half_day=half_day,
        off=weekly_off_indexes(),
        holidays=holiday_dates(start, end),
    )
    result.counted = counts
    result.days = q2(sum(counts.values(), ZERO))
    if result.days <= 0:
        result.problems.append(
            _error("start_date", "NO_WORKING_DAYS", "These dates have no working days.")
        )
        return result
    overlapping = LeaveApplication.objects.filter(
        employee_id=employee_id,
        status__in=["pending", "approved"],
        start_date__lte=end,
        end_date__gte=start,
    )
    if exclude_application is not None:
        overlapping = overlapping.exclude(pk=exclude_application)
    if overlapping.exists():
        result.problems.append(
            _error("start_date", "OVERLAP", "You already have leave on some of these dates.")
        )
    for year, amount in sorted(counts.items()):
        ensure_entitlement(employee_id, leave_type, year)
        before = balance(employee_id, leave_type.pk, year)
        after = q2(before - amount)
        result.years.append(
            {"year": year, "days": amount, "balance_before": before, "balance_after": after}
        )
        if after < 0 and not leave_type.allow_negative:
            result.problems.append(
                _error(
                    "days",
                    "INSUFFICIENT_BALANCE",
                    f"Not enough leave left in {year}.",
                )
            )
    return result


def _employee_or_error(employee_id: Any) -> Any:
    employee = find_employee(employee_id)
    if employee is None:
        raise ValidationFailed(
            details=[_error("employee_id", "INVALID", "Choose an active employee.")]
        )
    return employee


def _leave_type_or_error(type_id: Any) -> LeaveType:
    try:
        return LeaveType.objects.get(pk=type_id)
    except (LeaveType.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise ValidationFailed(
            details=[_error("leave_type_id", "INVALID", "Choose a leave type.")]
        ) from None


def _dates(data: Mapping[str, Any]) -> tuple[dt.date, dt.date, bool]:
    errors = []
    parsed: dict[str, dt.date] = {}
    for name in ("start_date", "end_date"):
        try:
            parsed[name] = dt.date.fromisoformat(str(data.get(name)))
        except ValueError:
            errors.append(_error(name, "INVALID", "Use YYYY-MM-DD."))
            continue
        if not MIN_YEAR <= parsed[name].year <= MAX_YEAR:
            errors.append(
                _error(name, "OUT_OF_RANGE", f"Use a date between {MIN_YEAR} and {MAX_YEAR}.")
            )
    half_day = data.get("half_day", False)
    if not isinstance(half_day, bool):
        errors.append(_error("half_day", "INVALID", "Must be true or false."))
    if errors:
        raise ValidationFailed(details=errors)
    return parsed["start_date"], parsed["end_date"], half_day


def _attachment_id(value: Any) -> uuid.UUID | None:
    if value in (None, ""):
        return None
    try:
        return value if isinstance(value, uuid.UUID) else uuid.UUID(str(value))
    except ValueError:
        raise ValidationFailed(
            details=[_error("attachment_file_id", "INVALID", "The attachment is not valid.")]
        ) from None


@requires_module(MODULE, APPLICATIONS)
def preview(employee_id: Any, data: Mapping[str, Any]) -> dict[str, Any]:
    """What an application would count and leave behind (nothing is saved except lazy grants)."""
    employee = _employee_or_error(employee_id)
    leave_type = _leave_type_or_error(data.get("leave_type_id"))
    start, end, half_day = _dates(data)
    with transaction.atomic():
        lock_employee(employee.pk)
        result = evaluate(employee.pk, leave_type, start, end, half_day)
    from orgflow.modules.approvals.interface import is_notice_only

    return {
        "days": result.days,
        "years": result.years,
        "ok": result.ok,
        "problems": result.problems,
        # Top management does not ask: the leave is recorded and the team is told.
        "notice_only": is_notice_only(SUBJECT, employee.pk),
    }


@requires_module(MODULE, APPLICATIONS)
@transaction.atomic
def apply(
    employee_id: Any,
    data: Mapping[str, Any],
    *,
    user: Any,
    resubmission_of: Any = None,
) -> LeaveApplication:
    """Create an application for an employee, reserve the days and start approval. ``user`` is
    who submits it (the employee, or someone applying on their behalf)."""
    from orgflow.modules.approvals.interface import submit

    employee = _employee_or_error(employee_id)
    leave_type = _leave_type_or_error(data.get("leave_type_id"))
    start, end, half_day = _dates(data)
    reason = data.get("reason", "")
    if not isinstance(reason, str) or len(reason) > 1000:
        raise ValidationFailed(
            details=[_error("reason", "INVALID", "Use at most 1000 characters.")]
        )
    attachment = _attachment_id(data.get("attachment_file_id"))
    if resubmission_of is not None:
        # Same lock order as cancel(): the application row first, then the employee lock.
        LeaveApplication.objects.select_for_update().filter(pk=resubmission_of).exists()
    lock_employee(employee.pk)
    result = evaluate(employee.pk, leave_type, start, end, half_day)
    problems = list(result.problems)
    if leave_type.requires_attachment and attachment is None:
        problems.append(_error("attachment_file_id", "ATTACHMENT_REQUIRED", "Attach a document."))
    if problems:
        raise ValidationFailed(details=problems)
    previous = None
    if resubmission_of is not None:
        previous = (
            LeaveApplication.objects.select_for_update()
            .filter(pk=resubmission_of, employee_id=employee.pk)
            .first()
        )
        if previous is not None and previous.resubmissions.exists():
            raise StateInvalid("This application was already applied for again.")
    application = LeaveApplication.objects.create(
        employee_id=employee.pk,
        leave_type=leave_type,
        start_date=start,
        end_date=end,
        half_day=half_day,
        days=result.days,
        reason=reason.strip(),
        attachment_file_id=attachment,
        created_by_id=user.pk,
        resubmission_of=previous,
    )
    if attachment is not None:
        link_file(
            attachment,
            user=user,
            owner_module=MODULE,
            owner_type=SUBJECT,
            owner_id=application.pk,
            purpose=PURPOSE,
        )
    for year, amount in result.counted.items():
        _add_entry(
            employee.pk,
            leave_type.pk,
            year,
            -amount,
            LeaveLedgerEntry.Reason.TAKEN,
            ref=application.pk,
            note=f"{leave_type.name} {format_range(start, end)}",
            by=user,
        )
    previous_request = None
    if previous is not None and previous.approval_request_id is not None:
        previous_request = previous.approval_request_id
    request = submit(
        SUBJECT,
        application.pk,
        requested_by=user,
        requester_employee_id=employee.pk,
        resubmission_of=previous_request,
    )
    application.approval_request_id = request.pk
    application.save(update_fields=["approval_request_id"])
    record(
        module=MODULE,
        action="leave_application.create",
        entity_type="leave_application",
        entity_id=application.pk,
        actor=Actor(user_id=user.pk),
        after={
            "employee": str(employee.pk),
            "leave_type": leave_type.name,
            "start_date": start,
            "end_date": end,
            "days": result.days,
            "attachment_file_id": str(attachment) if attachment else None,
        },
        context={"on_behalf": user.employee_id != employee.pk}
        if hasattr(user, "employee_id")
        else {},
    )
    if getattr(user, "employee_id", None) != employee.pk:
        tell_employee(
            application,
            "leave.applied_for_you",
            "Leave was requested for you",
            f"{leave_type.name}, {format_range(start, end)}",
        )
    return application


def _employee_user_ids(application: LeaveApplication) -> list[Any]:
    from orgflow.modules.accounts.interface import active_user_for_employee

    user = active_user_for_employee(application.employee_id)
    return [user.pk] if user else []


def tell_employee(
    application: LeaveApplication, kind: str, title: str, body: str, *, skip: Any = None
) -> None:
    """Notify the employee the leave is for (not ``skip``, who already heard from the engine)."""
    notify(
        [i for i in _employee_user_ids(application) if i != skip],
        source_module=MODULE,
        kind=kind,
        title=title,
        body=body,
        link=f"/leave/applications/{application.pk}",
        subject_type=SUBJECT,
        subject_id=application.pk,
    )


def _notice_recipients(application: LeaveApplication) -> tuple[list[Any], list[Any]]:
    """Who hears of a leave notice: the line manager (or the first person above them with an
    account, BR-61) and the holders of ``leave.application.manage`` whose scope reaches the
    employee. Returns (may open the application, may not)."""
    from orgflow.modules.accounts.interface import (
        active_user_for_employee,
        active_users_by_ids,
        responsible_holders,
    )
    from orgflow.modules.leave.policies import may_view

    employee = application.employee
    recipients: dict[Any, Any] = {}
    for superior_id in manager_chain(employee.pk):
        manager = active_user_for_employee(superior_id)
        if manager is not None:
            recipients[manager.pk] = manager
            break
    # Of the holders of the management right only the responsible ones (the narrowest scope
    # that reaches the employee), not every holder up to the Owner.
    for user in active_users_by_ids(responsible_holders("leave.application.manage", employee)):
        recipients[user.pk] = user
    own = active_user_for_employee(employee.pk)
    if own is not None:
        recipients.pop(own.pk, None)
    with_link = [pk for pk, user in recipients.items() if may_view(user, application)]
    return with_link, [pk for pk in recipients if pk not in with_link]


def _tell_notice_recipients(application: LeaveApplication, *, kind: str, title: str) -> None:
    with_link, without_link = _notice_recipients(application)
    body = (
        f"{application.leave_type.name}, "
        f"{format_range(application.start_date, application.end_date)}"
    )
    try:
        for ids, link in ((with_link, f"/leave/applications/{application.pk}"), (without_link, "")):
            notify(
                ids,
                source_module=MODULE,
                kind=kind,
                title=title,
                body=body,
                link=link,
                subject_type=SUBJECT,
                subject_id=application.pk,
            )
    except (ModuleDisabled, FeatureDisabled):
        return  # BR-98: nothing is created while notifications are switched off


def tell_of_notice(application: LeaveApplication) -> None:
    """Leave recorded as a notice (the requester does not ask): the people concerned are told.
    Informational; the link goes only to people who can open the application."""
    _tell_notice_recipients(
        application,
        kind="leave.notice",
        title=f"{application.employee.full_name} will be on leave",
    )


def _refund(application: LeaveApplication, note: str, by: Any = None) -> None:
    """Return the days an application reserved (idempotent: what is still reserved is returned)."""
    lock_employee(application.employee_id)
    for year in sorted(
        LeaveLedgerEntry.objects.filter(ref=str(application.pk))
        .values_list("year", flat=True)
        .distinct()
    ):
        net = LeaveLedgerEntry.objects.filter(ref=str(application.pk), year=year).aggregate(
            total=Sum("delta")
        )["total"]
        if net and net < 0:
            _add_entry(
                application.employee_id,
                application.leave_type_id,
                year,
                q2(-net),
                LeaveLedgerEntry.Reason.CANCELLED,
                ref=application.pk,
                note=note,
                by=by,
            )


# --- decisions coming back from the approval engine and cancellation ----------------------------


def _actor_of(by: Any) -> Actor:
    return Actor(user_id=by.pk) if by is not None else SYSTEM_ACTOR


def mark_approved(
    application_id: str, request_id: str, *, by: Any = None, notice: bool = False
) -> None:
    application = LeaveApplication.objects.select_for_update().get(pk=application_id)
    if application.status != LeaveApplication.Status.PENDING:
        return
    application.status = LeaveApplication.Status.APPROVED
    application.save(update_fields=["status"])
    record(
        module=MODULE,
        action="leave_application.approve",
        entity_type="leave_application",
        entity_id=application.pk,
        actor=_actor_of(by),
        before={"status": "pending"},
        after={"status": "approved"},
        context={"approval_request": request_id, **({"notice": True} if notice else {})},
    )
    # Approvals moves levels that wait for this person on to the next available superior.
    publish(
        "leave.application_approved",
        {
            "employee_id": str(application.employee_id),
            "start_date": application.start_date.isoformat(),
            "end_date": application.end_date.isoformat(),
        },
        module=MODULE,
    )


def mark_rejected(application_id: str, request_id: str, comment: str, *, by: Any = None) -> None:
    application = LeaveApplication.objects.select_for_update().get(pk=application_id)
    if application.status != LeaveApplication.Status.PENDING:
        return
    application.status = LeaveApplication.Status.REJECTED
    application.save(update_fields=["status"])
    _refund(application, "Rejected", by=by)
    record(
        module=MODULE,
        action="leave_application.reject",
        entity_type="leave_application",
        entity_id=application.pk,
        actor=_actor_of(by),
        before={"status": "pending"},
        after={"status": "rejected"},
        context={"approval_request": request_id},
    )


def mark_cancelled(application_id: str, request_id: str, *, by: Any = None) -> None:
    """The approval request was withdrawn (by the requester through the engine)."""
    application = LeaveApplication.objects.select_for_update().get(pk=application_id)
    if application.status != LeaveApplication.Status.PENDING:
        return
    application.status = LeaveApplication.Status.CANCELLED
    application.cancelled_by_id = getattr(by, "pk", None)
    application.save(update_fields=["status", "cancelled_by"])
    _refund(application, "Cancelled", by=by)
    record(
        module=MODULE,
        action="leave_application.cancel",
        entity_type="leave_application",
        entity_id=application.pk,
        actor=_actor_of(by),
        before={"status": "pending"},
        after={"status": "cancelled"},
        context={"approval_request": request_id},
    )


def cancel_rule(
    application: LeaveApplication, *, as_owner: bool, as_manager: bool, on: dt.date
) -> bool:
    """Who may cancel what: a pending application by its employee or a manager; an approved one by
    its employee before it starts, or by a manager until it ends."""
    if application.status == LeaveApplication.Status.PENDING:
        return as_owner or as_manager
    if application.status == LeaveApplication.Status.APPROVED:
        return (as_owner and on < application.start_date) or (
            as_manager and on <= application.end_date
        )
    return False


@requires_module(MODULE, APPLICATIONS)
@transaction.atomic
def cancel(application_id: Any, *, user: Any, as_owner: bool, as_manager: bool) -> LeaveApplication:
    from orgflow.modules.approvals.interface import cancel_open_request, lock_open_request

    # Lock order is always: approval request, application, employee. A decision on the request
    # takes the same order, so a cancellation and a decision wait for each other instead of
    # deadlocking.
    lock_open_request(SUBJECT, application_id)
    try:
        application = LeaveApplication.objects.select_for_update().get(pk=application_id)
    except (LeaveApplication.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Leave application not found.") from None
    lock_employee(application.employee_id)
    if not cancel_rule(application, as_owner=as_owner, as_manager=as_manager, on=today()):
        if application.status in ("rejected", "cancelled"):
            raise StateInvalid("This application is already closed.")
        raise PermissionDenied(
            "Approved leave can no longer be cancelled by you."
            if as_owner and not as_manager
            else "This leave cannot be cancelled."
        )
    was = application.status
    if was == LeaveApplication.Status.APPROVED and application.start_date <= today():
        shortened = _shorten(application, user)
        if shortened is not None:
            return shortened
    application.status = LeaveApplication.Status.CANCELLED
    application.cancelled_by_id = user.pk
    application.save(update_fields=["status", "cancelled_by"])
    _refund(application, "Cancelled", by=user)
    cancel_open_request(SUBJECT, application.pk, actor=Actor(user_id=user.pk))
    record(
        module=MODULE,
        action="leave_application.cancel",
        entity_type="leave_application",
        entity_id=application.pk,
        actor=Actor(user_id=user.pk),
        before={"status": was},
        after={"status": "cancelled"},
    )
    dates = format_range(application.start_date, application.end_date)
    summary = f"{application.leave_type.name}, {dates}"
    if getattr(user, "employee_id", None) != application.employee_id:
        tell_employee(application, "leave.cancelled", "Your leave was cancelled", summary)
    if was == LeaveApplication.Status.APPROVED:
        _tell_deciders(application, summary)
    return application


def _shorten(application: LeaveApplication, user: Any) -> LeaveApplication | None:
    """Cancel the part of approved leave that has not happened yet. Returns ``None`` when no day
    has been taken yet (the whole application is then cancelled by the caller)."""
    new_end = max(application.start_date, today() - dt.timedelta(days=1))
    if new_end >= application.end_date:
        raise StateInvalid("This leave has already started and has no later days left to cancel.")
    kept = day_counts(
        application.start_date,
        new_end,
        half_day=application.half_day,
        off=weekly_off_indexes(),
        holidays=holiday_dates(application.start_date, new_end),
    )
    kept_days = q2(sum(kept.values(), ZERO))
    if kept_days <= 0:
        return None
    before = {"end_date": application.end_date, "days": application.days}
    for year in sorted(
        LeaveLedgerEntry.objects.filter(ref=str(application.pk))
        .values_list("year", flat=True)
        .distinct()
    ):
        reserved = (
            LeaveLedgerEntry.objects.filter(ref=str(application.pk), year=year).aggregate(
                total=Sum("delta")
            )["total"]
            or ZERO
        )
        refund = q2(-kept.get(year, ZERO) - reserved)
        if refund > 0:
            _add_entry(
                application.employee_id,
                application.leave_type_id,
                year,
                refund,
                LeaveLedgerEntry.Reason.CANCELLED,
                ref=application.pk,
                note="Leave ended early",
                by=user,
            )
    application.end_date = new_end
    application.days = kept_days
    application.save(update_fields=["end_date", "days"])
    record(
        module=MODULE,
        action="leave_application.shorten",
        entity_type="leave_application",
        entity_id=application.pk,
        actor=Actor(user_id=user.pk),
        before=before,
        after={"end_date": new_end, "days": kept_days},
    )
    summary = f"{application.leave_type.name}, {format_range(application.start_date, new_end)}"
    if getattr(user, "employee_id", None) != application.employee_id:
        tell_employee(application, "leave.shortened", "Your leave was ended early", summary)
    _tell_deciders(application, summary, title="Approved leave was ended early")
    return application


def _tell_deciders(
    application: LeaveApplication, summary: str, *, title: str = "Approved leave was cancelled"
) -> None:
    """Approved leave was cancelled: the people who approved it hear about it."""
    from orgflow.modules.approvals.interface import latest_request_for

    request = latest_request_for(SUBJECT, application.pk)
    if request is None:
        return
    if request.is_notice:
        # Nobody approved a notice; the people who were told of it hear of the change.
        _tell_notice_recipients(
            application, kind="leave.cancelled", title=f"{application.employee.full_name}: {title}"
        )
        return
    approvers = list(
        request.steps.filter(decision="approved", approver__isnull=False).values_list(
            "approver_id", flat=True
        )
    )
    notify(
        approvers,
        source_module=MODULE,
        kind="leave.cancelled",
        title=title,
        body=summary,
        link=f"/approvals/{request.pk}",
        subject_type=SUBJECT,
        subject_id=application.pk,
    )


def get_application(application_id: Any) -> LeaveApplication | None:
    try:
        return (
            LeaveApplication.objects.select_related(
                "employee", "employee__department", "employee__branch", "leave_type"
            )
            .filter(pk=application_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


@requires_module(MODULE, APPLICATIONS)
@transaction.atomic
def resubmit(application_id: Any, data: Mapping[str, Any], *, user: Any) -> LeaveApplication:
    """Apply again after a rejection: a new application linked to the rejected one (BR-65). The
    new dates and reason come from ``data``; missing values are taken from the rejected one."""
    old = get_application(application_id)
    if old is None:
        raise NotFound("Leave application not found.")
    if old.status != LeaveApplication.Status.REJECTED:
        raise StateInvalid("Only a rejected application can be resubmitted.")
    if old.resubmissions.exists():
        raise StateInvalid("This application was already applied for again.")
    merged: dict[str, Any] = {
        "leave_type_id": str(old.leave_type_id),
        "start_date": old.start_date.isoformat(),
        "end_date": old.end_date.isoformat(),
        "half_day": old.half_day,
        "reason": old.reason,
    }
    merged.update({k: v for k, v in data.items() if k != "attachment_file_id" or v})
    return apply(old.employee_id, merged, user=user, resubmission_of=old.pk)
