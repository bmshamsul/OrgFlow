"""Optional input sources for payroll, asked of the modules that know.

Payroll never imports Attendance or Leave (BR-40, BR-50). A module that can tell payroll something
registers a provider through ``orgflow.modules.payroll.interface``; payroll asks every provider
whose module and feature are enabled. With none enabled payroll still works, from manual entries
and imports. This is the same pattern as the approvals availability providers.

* attendance source: ``provider(employee_ids, start, end)`` -> ``{employee_id: {field: value}}``
  with any of ``present_days``, ``absent_days``, ``overtime_hours``, ``late_count``,
  ``half_days`` and ``absent_unapproved_days`` (the attendance effects on pay use the last three;
  ``policy_absent_days`` is accepted and ignored).
* unpaid leave source: ``provider(employee_ids, start, end)`` -> ``{employee_id: days}``.
* holiday source: ``provider(start, end)`` -> the holiday dates between the two dates.
* leave deduction source (lates taken from leave first): a ``LeaveDeductionSource`` of three
  functions. ``types()`` lists the leave types a company may choose, ``available(employee_ids,
  leave_type_id, year)`` says how many days each person can still give, and ``record(deductions)``
  writes them (idempotent per ``ref``) and returns the employees whose balance no longer covers
  the days (nothing is recorded then). Payroll asks at calculation and records at finalize.
* leave balance source (final settlement, leave encashment): a ``LeaveBalanceSource`` of three
  functions. ``types()`` lists the paid leave types, ``balances(employee_id, as_of)`` gives each
  type's remaining days and ``encash(items)`` writes the days taken out of the balance
  (idempotent per ``ref``).
* advance source (final settlement, outstanding advances): an ``AdvanceSource`` with
  ``outstanding(employee_id)`` (what the person still owes) and ``recover(items)``, which books
  the amounts as repaid (idempotent per ``ref``). Payroll never imports Finance (DR-31).
"""

import datetime as dt
import logging
import uuid
from collections.abc import Callable, Collection, Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from orgflow.modules.modules.interface import current

logger = logging.getLogger("orgflow.payroll")

AttendanceSource = Callable[
    [Collection[uuid.UUID], dt.date, dt.date], Mapping[uuid.UUID, Mapping[str, Any]]
]
UnpaidLeaveSource = Callable[[Collection[uuid.UUID], dt.date, dt.date], Mapping[uuid.UUID, Decimal]]
HolidaySource = Callable[[dt.date, dt.date], set[dt.date]]


@dataclass(frozen=True)
class LeaveDeduction:
    """Days of one leave type to take from one person for the lates of a payroll month."""

    employee_id: uuid.UUID
    leave_type_id: uuid.UUID
    days: Decimal
    year: int
    ref: str
    note: str


@dataclass(frozen=True)
class LeaveDeductionSource:
    types: Callable[[], list[tuple[uuid.UUID, str]]]
    available: Callable[[Collection[uuid.UUID], uuid.UUID, int], Mapping[uuid.UUID, Decimal]]
    record: Callable[[Sequence[LeaveDeduction]], list[uuid.UUID]]


@dataclass(frozen=True)
class LeaveBalance:
    leave_type_id: uuid.UUID
    name: str
    days: Decimal


@dataclass(frozen=True)
class LeaveEncashment:
    employee_id: uuid.UUID
    leave_type_id: uuid.UUID
    days: Decimal
    year: int
    ref: str
    note: str


@dataclass(frozen=True)
class LeaveBalanceSource:
    types: Callable[[], list[tuple[uuid.UUID, str]]]
    balances: Callable[[uuid.UUID, dt.date], list[LeaveBalance]]
    encash: Callable[[Sequence[LeaveEncashment]], None]


@dataclass(frozen=True)
class AdvanceBalance:
    advance_id: uuid.UUID
    number: str
    purpose: str
    outstanding: Decimal
    currency: str


@dataclass(frozen=True)
class AdvanceRecovery:
    advance_id: uuid.UUID
    amount: Decimal
    ref: str
    date: dt.date
    note: str
    by_user_id: uuid.UUID


@dataclass(frozen=True)
class AdvanceSource:
    outstanding: Callable[[uuid.UUID], list[AdvanceBalance]]
    recover: Callable[[Sequence[AdvanceRecovery]], None]


@dataclass(frozen=True)
class _Registered:
    module: str
    feature: str | None
    provider: Callable[..., Any]


_attendance: dict[str, _Registered] = {}
_unpaid_leave: dict[str, _Registered] = {}
_holidays: dict[str, _Registered] = {}
_leave_deduction: dict[str, _Registered] = {}
_leave_balance: dict[str, _Registered] = {}
_advances: dict[str, _Registered] = {}


def _register(
    store: dict[str, _Registered], module: str, provider: Any, feature: str | None
) -> None:
    if module not in current().registry:
        raise ValueError(f"module {module!r} is not registered")
    store[module] = _Registered(module, feature, provider)


def register_attendance_source(
    module: str, provider: AttendanceSource, *, feature: str | None = None
) -> None:
    """One per module; a second call replaces the first."""
    _register(_attendance, module, provider, feature)


def register_unpaid_leave_source(
    module: str, provider: UnpaidLeaveSource, *, feature: str | None = None
) -> None:
    _register(_unpaid_leave, module, provider, feature)


def register_holiday_source(
    module: str, provider: HolidaySource, *, feature: str | None = None
) -> None:
    _register(_holidays, module, provider, feature)


def register_leave_deduction_provider(
    module: str, source: LeaveDeductionSource, *, feature: str | None = None
) -> None:
    """One per module. Asked only while the module (and feature) is enabled."""
    _register(_leave_deduction, module, source, feature)


def register_leave_balance_provider(
    module: str, source: LeaveBalanceSource, *, feature: str | None = None
) -> None:
    _register(_leave_balance, module, source, feature)


def register_advance_provider(
    module: str, source: AdvanceSource, *, feature: str | None = None
) -> None:
    _register(_advances, module, source, feature)


def _enabled(entry: _Registered) -> bool:
    state = current().state
    if not state.is_module_enabled(entry.module):
        return False
    return entry.feature is None or state.is_feature_enabled(entry.feature)


def _each(store: dict[str, _Registered]) -> list[_Registered]:
    return [entry for entry in list(store.values()) if _enabled(entry)]


def attendance_values(
    employee_ids: Collection[uuid.UUID], start: dt.date, end: dt.date
) -> tuple[dict[uuid.UUID, dict[str, Any]], list[str]]:
    """Merged values from every enabled attendance source, and the modules that answered."""
    merged: dict[uuid.UUID, dict[str, Any]] = {}
    used: list[str] = []
    ids = set(employee_ids)
    for entry in _each(_attendance):
        try:
            found = entry.provider(ids, start, end)
        except Exception:
            # A failing source must not stop payroll: its values are simply absent.
            logger.exception("payroll attendance source failed", extra={"module_key": entry.module})
            continue
        used.append(entry.module)
        for employee_id, values in found.items():
            if employee_id in ids:
                merged.setdefault(employee_id, {}).update(values)
    return merged, used


def unpaid_leave_days(
    employee_ids: Collection[uuid.UUID], start: dt.date, end: dt.date
) -> tuple[dict[uuid.UUID, Decimal], list[str]]:
    totals: dict[uuid.UUID, Decimal] = {}
    used: list[str] = []
    ids = set(employee_ids)
    for entry in _each(_unpaid_leave):
        try:
            found = entry.provider(ids, start, end)
        except Exception:
            logger.exception(
                "payroll unpaid-leave source failed", extra={"module_key": entry.module}
            )
            continue
        used.append(entry.module)
        for employee_id, days in found.items():
            if employee_id in ids:
                totals[employee_id] = totals.get(employee_id, Decimal(0)) + Decimal(days)
    return totals, used


def holidays_between(start: dt.date, end: dt.date) -> set[dt.date]:
    found: set[dt.date] = set()
    for entry in _each(_holidays):
        try:
            found |= set(entry.provider(start, end))
        except Exception:
            logger.exception("payroll holiday source failed", extra={"module_key": entry.module})
    return found


def _leave_source() -> LeaveDeductionSource | None:
    for entry in _each(_leave_deduction):
        source: LeaveDeductionSource = entry.provider  # type: ignore[assignment]
        return source
    return None


def leave_deduction_available() -> bool:
    return _leave_source() is not None


def leave_types() -> list[dict[str, Any]]:
    """The leave types lates can be taken from (empty while no source is enabled)."""
    source = _leave_source()
    if source is None:
        return []
    try:
        return [{"id": type_id, "name": name} for type_id, name in source.types()]
    except Exception:
        logger.exception("payroll leave source failed")
        return []


def leave_available(
    employee_ids: Collection[uuid.UUID], leave_type_id: uuid.UUID, year: int
) -> dict[uuid.UUID, Decimal] | None:
    """Days each person can give, or ``None`` when no source can answer."""
    source = _leave_source()
    if source is None:
        return None
    try:
        return {
            k: Decimal(v)
            for k, v in source.available(set(employee_ids), leave_type_id, year).items()
        }
    except Exception:
        logger.exception("payroll leave source failed")
        return None


def record_leave_deductions(deductions: Sequence[LeaveDeduction]) -> list[uuid.UUID] | None:
    """Record the days; the employees that could not cover them, or ``None`` with no source.
    Not caught: a failure must stop the finalize that asked."""
    source = _leave_source()
    if source is None:
        return None
    return list(source.record(deductions))


# --- final settlement: leave balances and advances ---------------------------------------------


def _first(store: dict[str, _Registered]) -> Any:
    for entry in _each(store):
        return entry.provider
    return None


def leave_balance_available() -> bool:
    return _first(_leave_balance) is not None


def encashable_leave_types() -> list[dict[str, Any]]:
    source: LeaveBalanceSource | None = _first(_leave_balance)
    if source is None:
        return []
    try:
        return [{"id": type_id, "name": name} for type_id, name in source.types()]
    except Exception:
        logger.exception("payroll leave balance source failed")
        return []


def leave_balances(employee_id: uuid.UUID, as_of: dt.date) -> list[LeaveBalance] | None:
    """The remaining days per leave type on ``as_of``, or ``None`` when no source can answer."""
    source: LeaveBalanceSource | None = _first(_leave_balance)
    if source is None:
        return None
    try:
        return list(source.balances(employee_id, as_of))
    except Exception:
        logger.exception("payroll leave balance source failed")
        return None


def encash_leave(items: Sequence[LeaveEncashment]) -> bool:
    """Write the encashed days. Not caught: a failure must stop the payment that asked."""
    source: LeaveBalanceSource | None = _first(_leave_balance)
    if source is None:
        return False
    source.encash(items)
    return True


def advances_available() -> bool:
    return _first(_advances) is not None


def outstanding_advances(employee_id: uuid.UUID) -> list[AdvanceBalance] | None:
    source: AdvanceSource | None = _first(_advances)
    if source is None:
        return None
    try:
        return list(source.outstanding(employee_id))
    except Exception:
        logger.exception("payroll advance source failed")
        return None


def recover_advances(items: Sequence[AdvanceRecovery]) -> bool:
    source: AdvanceSource | None = _first(_advances)
    if source is None:
        return False
    source.recover(items)
    return True
