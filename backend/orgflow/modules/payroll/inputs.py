"""Payroll inputs for a month: days present and absent, unpaid leave, overtime hours (PAY-11 to
PAY-14, BR-51, BR-52).

There are three sources. Manual entry beats an import, and an import beats the OrgFlow modules
(Attendance and Leave, through providers; both may be off). The choice is made per field, and every
value a stronger source replaced is kept, so the run can show each override.
"""

import datetime as dt
from collections.abc import Callable, Collection, Iterable, Mapping
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from django.db import transaction
from django.db.models import Q

from orgflow.common.errors import NotFound
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.payroll import providers
from orgflow.modules.payroll.config import bad, is_own, mark_stale, unknown_fields
from orgflow.modules.payroll.errors import RunFinalized
from orgflow.modules.payroll.models import AttendanceInput, PayrollPeriod
from orgflow.modules.people.interface import Employee
from orgflow.modules.people.interface import employees as people_employees

MODULE = "payroll"
RUNS = "payroll.runs"
SOURCES = ("manual", "import", "attendance")
FIELDS = (
    "present_days",
    "absent_days",
    "unpaid_leave_days",
    "overtime_hours",
    "late_count",
    "half_days",
    "absent_unapproved_days",
)
MAX_ROWS = 500
MAX_DAYS = Decimal("9999.99")


def get_or_create_period(year: int, month: int) -> PayrollPeriod:
    period, _ = PayrollPeriod.objects.get_or_create(year=year, month=month)
    return period


def period_employees(start: dt.date, end: dt.date, **filters: Any) -> Any:
    """Employees employed on at least one day of the month (people who left during it included).
    ``filters`` are the directory filters (``q``, ``department_id``, ``branch_id``...)."""
    return (
        people_employees(include_inactive=True, **filters)
        .filter(Q(joined_on__isnull=True) | Q(joined_on__lte=end))
        .filter(
            Q(status="active", left_on__isnull=True) | Q(left_on__isnull=False, left_on__gte=start)
        )
    )


def field_value(field: str, raw: Any, name: str) -> Decimal | int | None:
    """One input value: empty clears it; days and hours are decimals, late count a whole number."""
    if raw is None or raw == "":
        return None
    if isinstance(raw, bool) or not isinstance(raw, (int, str, float, Decimal)):
        raise bad(name, "INVALID", "Give a number.")
    if field == "late_count":
        try:
            whole = Decimal(str(raw))
        except InvalidOperation:
            raise bad(name, "INVALID", "Give a whole number.") from None
        if whole != whole.to_integral_value() or not 0 <= whole <= 1000:
            raise bad(name, "INVALID", "Give a whole number from 0 to 1000.")
        return int(whole)
    try:
        number = Decimal(str(raw)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except InvalidOperation:
        raise bad(name, "INVALID", "Give a number.") from None
    if not number.is_finite() or number < 0 or number > MAX_DAYS:
        raise bad(name, "INVALID", "Give a number from 0 to 9999.99.")
    return number


def resolve_fields(
    by_source: Mapping[str, Mapping[str, Any]],
) -> tuple[dict[str, Any], dict[str, str], list[dict[str, Any]]]:
    """Per field the value of the strongest source that has one, where it came from, and every
    weaker value that differed (the overrides shown in the run)."""
    values: dict[str, Any] = {}
    sources: dict[str, str] = {}
    overrides: list[dict[str, Any]] = []
    for name in FIELDS:
        candidates = [
            (source, by_source[source][name])
            for source in SOURCES
            if source in by_source and by_source[source].get(name) is not None
        ]
        if not candidates:
            continue
        used, value = candidates[0]
        values[name] = value
        sources[name] = used
        ignored = [
            {"source": source, "value": str(other)}
            for source, other in candidates[1:]
            if other != value
        ]
        if ignored:
            overrides.append({"field": name, "used": used, "value": str(value), "ignored": ignored})
    return values, sources, overrides


def row_values(row: AttendanceInput) -> dict[str, Any]:
    return {name: getattr(row, name) for name in FIELDS if getattr(row, name) is not None}


def stored_by_employee(period: PayrollPeriod) -> dict[Any, dict[str, dict[str, Any]]]:
    found: dict[Any, dict[str, dict[str, Any]]] = {}
    for row in AttendanceInput.objects.filter(period=period):
        found.setdefault(row.employee_id, {})[row.source] = row_values(row)
    return found


def system_values(
    employee_ids: Collection[Any], start: dt.date, end: dt.date
) -> tuple[dict[Any, dict[str, Any]], list[str]]:
    """What the OrgFlow modules (Attendance, Leave) say, merged per employee; and which answered."""
    attendance, used_a = providers.attendance_values(employee_ids, start, end)
    unpaid, used_l = providers.unpaid_leave_days(employee_ids, start, end)
    merged: dict[Any, dict[str, Any]] = {}
    for employee_id, values in attendance.items():
        for name in (
            "present_days",
            "absent_days",
            "overtime_hours",
            "late_count",
            "half_days",
            "absent_unapproved_days",
        ):
            if values.get(name) is not None:
                merged.setdefault(employee_id, {})[name] = field_value(name, values[name], name)
    for employee_id, days in unpaid.items():
        merged.setdefault(employee_id, {})["unpaid_leave_days"] = field_value(
            "unpaid_leave_days", days, "unpaid_leave_days"
        )
    return merged, [*used_a, *used_l]


@transaction.atomic
def refresh_system_inputs(period: PayrollPeriod, employee_ids: Collection[Any]) -> list[str]:
    """Store what the OrgFlow modules say about the month (source ``attendance``), replacing the
    earlier copy. Nothing is stored for a person the modules know nothing about."""
    start = dt.date(period.year, period.month, 1)
    end = dt.date(period.year + (period.month == 12), period.month % 12 + 1, 1) - dt.timedelta(
        days=1
    )
    merged, used = system_values(employee_ids, start, end)
    AttendanceInput.objects.filter(period=period, source=AttendanceInput.Source.ATTENDANCE).delete()
    AttendanceInput.objects.bulk_create(
        [
            AttendanceInput(
                period=period,
                employee_id=employee_id,
                source=AttendanceInput.Source.ATTENDANCE,
                **values,
            )
            for employee_id, values in merged.items()
        ]
    )
    return used


def _own_snapshot(row: AttendanceInput | None) -> dict[str, Any]:
    return row_values(row) if row else {}


@requires_module(MODULE, RUNS)
@transaction.atomic
def save_manual(
    period: PayrollPeriod,
    rows: Any,
    *,
    allowed: Callable[[Employee], bool],
    user: Any = None,
    actor: Actor = SYSTEM_ACTOR,
) -> int:
    """Save manual entries. A field given as ``null`` clears that value; a row with no values left
    is removed. Returns the number of employees changed. ``allowed`` says which employees the
    caller's scope reaches (an unreachable employee is reported as not found)."""
    if not isinstance(rows, list) or not rows or len(rows) > MAX_ROWS:
        raise bad("rows", "INVALID", f"Give a list of 1 to {MAX_ROWS} rows.")
    period = PayrollPeriod.objects.select_for_update().get(pk=period.pk)
    if period.status == PayrollPeriod.Status.FINALIZED:
        raise RunFinalized("This month is finalized; its inputs cannot change.")
    start = dt.date(period.year, period.month, 1)
    end = dt.date(period.year + (period.month == 12), period.month % 12 + 1, 1) - dt.timedelta(
        days=1
    )
    eligible = {str(e.pk): e for e in period_employees(start, end)}
    parsed: dict[Any, dict[str, Any]] = {}
    for index, raw in enumerate(rows):
        prefix = f"rows.{index}."
        if not isinstance(raw, Mapping):
            raise bad(f"rows.{index}", "INVALID", "Each row is an object.")
        unknown_fields(raw, {"employee_id", *FIELDS})
        employee = eligible.get(str(raw.get("employee_id")))
        if employee is None or not allowed(employee):
            raise NotFound("Employee not found.")
        if employee.pk in parsed:
            raise bad(f"{prefix}employee_id", "DUPLICATE", "An employee can be listed once.")
        parsed[employee.pk] = {
            name: field_value(name, raw[name], f"{prefix}{name}") for name in FIELDS if name in raw
        }
    existing = {
        row.employee_id: row
        for row in AttendanceInput.objects.select_for_update().filter(
            period=period, source=AttendanceInput.Source.MANUAL, employee_id__in=list(parsed)
        )
    }
    changed = 0
    for employee_id, given in parsed.items():
        row = existing.get(employee_id)
        before = _own_snapshot(row)
        own = {"own_record": True} if is_own(user, employee_id) else {}
        merged = {**before, **given}
        merged = {name: value for name, value in merged.items() if value is not None}
        if merged == before:
            continue
        changed += 1
        if not merged:
            if row is not None:
                row.delete()
                record(
                    module=MODULE,
                    action="payroll_input.clear",
                    entity_type="payroll_input",
                    entity_id=row.pk,
                    actor=actor,
                    before=before,
                    sensitive_fields=FIELDS,
                    context={"employee_id": str(employee_id), "month": f"{period.label}", **own},
                    security=bool(own),
                )
            continue
        if row is None:
            row = AttendanceInput(
                period=period,
                employee_id=employee_id,
                source=AttendanceInput.Source.MANUAL,
                entered_by=user if getattr(user, "pk", None) else None,
            )
        for name in FIELDS:
            setattr(row, name, merged.get(name))
        row.entered_by = user if getattr(user, "pk", None) else row.entered_by
        row.save()
        record(
            module=MODULE,
            action="payroll_input.update",
            entity_type="payroll_input",
            entity_id=row.pk,
            actor=actor,
            before=before,
            after=merged,
            sensitive_fields=FIELDS,
            context={"employee_id": str(employee_id), "month": period.label, **own},
            security=bool(own),
        )
    if changed:
        mark_stale()
    return changed


def _frozen_row(stored: Mapping[str, Mapping[str, Any]], used: Mapping[str, Any]) -> dict[str, Any]:
    """The row of a finalized month: what the run used (``used`` is the line's ``inputs``), with the
    OrgFlow modules' answer taken from the run and not asked again."""
    by_source: dict[str, dict[str, Any]] = {
        source: dict(values) for source, values in stored.items() if source != "attendance"
    }
    values = dict(used.get("values", {}))
    sources = dict(used.get("sources", {}))
    overrides = list(used.get("overrides", []))
    system = {name: values[name] for name, source in sources.items() if source == "attendance"}
    for override in overrides:
        for ignored in override.get("ignored", []):
            if ignored.get("source") == "attendance":
                system[override["field"]] = ignored["value"]
    if system:
        by_source["attendance"] = system
    return {"by_source": by_source, "values": values, "sources": sources, "overrides": overrides}


def grid(
    year: int,
    month: int,
    period: PayrollPeriod | None,
    employees: Iterable[Employee],
    *,
    frozen: Mapping[Any, Mapping[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """One row per employee: what each source says (the OrgFlow modules' answer is read live),
    the resolved values and where each came from. ``period`` is ``None`` before any input exists.
    For a finalized month ``frozen`` (employee id -> the run line's ``inputs``) is shown instead of
    today's live numbers, so the grid matches the payslips."""
    people = list(employees)
    start = dt.date(year, month, 1)
    end = dt.date(year + (month == 12), month % 12 + 1, 1) - dt.timedelta(days=1)
    stored = stored_by_employee(period) if period is not None else {}
    live, _ = system_values([e.pk for e in people], start, end) if frozen is None else ({}, [])
    rows = []
    for employee in people:
        if frozen is not None and employee.pk in frozen:
            rows.append(
                {
                    "employee": employee,
                    **_frozen_row(stored.get(employee.pk, {}), frozen[employee.pk]),
                }
            )
            continue
        by_source: dict[str, dict[str, Any]] = dict(stored.get(employee.pk, {}))
        by_source.pop("attendance", None)
        if employee.pk in live:
            by_source["attendance"] = live[employee.pk]
        values, sources, overrides = resolve_fields(by_source)
        rows.append(
            {
                "employee": employee,
                "by_source": by_source,
                "values": values,
                "sources": sources,
                "overrides": overrides,
            }
        )
    return rows
