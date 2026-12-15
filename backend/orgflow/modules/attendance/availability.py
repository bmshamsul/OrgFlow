"""Who is on leave and which days are holidays, asked of the modules that know.

Attendance never imports Leave. A module that knows (Leave) registers a provider through
``orgflow.modules.attendance.interface``; Attendance asks every provider whose module and feature
are enabled. With none enabled nobody is on leave and no day is a holiday, so Attendance works
with Leave switched off. This is the same pattern as the approvals availability providers.
"""

import datetime as dt
import logging
import uuid
from collections.abc import Callable, Collection
from dataclasses import dataclass

from orgflow.modules.modules.interface import current

logger = logging.getLogger("orgflow.attendance")
OnLeaveProvider = Callable[[Collection[uuid.UUID], dt.date], set[uuid.UUID]]
HolidayProvider = Callable[[dt.date, dt.date], set[dt.date]]


@dataclass(frozen=True)
class _Registered:
    module: str
    feature: str | None
    provider: Callable[..., set]  # type: ignore[type-arg]


_on_leave: dict[str, _Registered] = {}
_holidays: dict[str, _Registered] = {}


def register_on_leave_provider(
    module: str, provider: OnLeaveProvider, *, feature: str | None = None
) -> None:
    """``provider(employee_ids, date)`` returns the employees among ``employee_ids`` who are on
    approved leave on ``date``. One per module; a second call replaces the first."""
    if module not in current().registry:
        raise ValueError(f"module {module!r} is not registered")
    _on_leave[module] = _Registered(module, feature, provider)


def register_holiday_provider(
    module: str, provider: HolidayProvider, *, feature: str | None = None
) -> None:
    """``provider(start, end)`` returns the holiday dates between the two dates (inclusive)."""
    if module not in current().registry:
        raise ValueError(f"module {module!r} is not registered")
    _holidays[module] = _Registered(module, feature, provider)


def _enabled(entry: _Registered) -> bool:
    state = current().state
    if not state.is_module_enabled(entry.module):
        return False
    return entry.feature is None or state.is_feature_enabled(entry.feature)


def employees_on_leave(employee_ids: Collection[uuid.UUID], on: dt.date) -> set[uuid.UUID]:
    ids = {i for i in employee_ids if i is not None}
    away: set[uuid.UUID] = set()
    if not ids:
        return away
    for entry in list(_on_leave.values()):
        if not _enabled(entry):
            continue
        try:
            away |= set(entry.provider(ids, on)) & ids
        except Exception:
            # A failing provider must not stop attendance: nobody is reported as on leave.
            logger.exception("on-leave provider failed", extra={"module_key": entry.module})
    return away


def holidays_between(start: dt.date, end: dt.date) -> set[dt.date]:
    found: set[dt.date] = set()
    for entry in list(_holidays.values()):
        if not _enabled(entry):
            continue
        try:
            found |= set(entry.provider(start, end))
        except Exception:
            logger.exception("holiday provider failed", extra={"module_key": entry.module})
    return found
