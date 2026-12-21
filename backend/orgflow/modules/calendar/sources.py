"""What other modules put on the calendar, asked through providers.

Calendar never imports Leave or Tasks. A module that knows registers a provider through
``orgflow.modules.calendar.interface`` when it starts; Calendar asks a provider only while that
module (and feature) is enabled, and a failing provider shows nothing instead of breaking the
calendar. With the module off its entries simply do not appear.

- holidays: ``provider(start, end) -> [(date, name)]``
- leave: ``provider(user, start, end) -> [{"employee_id", "name", "start_date", "end_date",
  "half_day", "label"}]`` (the provider applies its own rights: whose leave the person may see)
- tasks: ``provider(user, start, end) -> [{"id", "title", "due_on", "due_time", "link"}]``
"""

import datetime as dt
import logging
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from orgflow.modules.modules.interface import current

logger = logging.getLogger("orgflow.calendar")


@dataclass(frozen=True)
class _Registered:
    module: str
    feature: str | None
    provider: Callable[..., Any]


_holidays: dict[str, _Registered] = {}
_leave: dict[str, _Registered] = {}
_tasks: dict[str, _Registered] = {}


def _register(
    table: dict[str, _Registered], module: str, provider: Any, feature: str | None
) -> None:
    if module not in current().registry:
        raise ValueError(f"module {module!r} is not registered")
    table[module] = _Registered(module, feature, provider)


def register_holiday_provider(
    module: str,
    provider: Callable[[dt.date, dt.date], list[tuple[dt.date, str]]],
    *,
    feature: str | None = None,
) -> None:
    _register(_holidays, module, provider, feature)


def register_leave_provider(
    module: str,
    provider: Callable[[Any, dt.date, dt.date], list[dict[str, Any]]],
    *,
    feature: str | None = None,
) -> None:
    _register(_leave, module, provider, feature)


def register_task_provider(
    module: str,
    provider: Callable[[Any, dt.date, dt.date], list[dict[str, Any]]],
    *,
    feature: str | None = None,
) -> None:
    _register(_tasks, module, provider, feature)


def _enabled(entry: _Registered) -> bool:
    state = current().state
    if not state.is_module_enabled(entry.module):
        return False
    return entry.feature is None or state.is_feature_enabled(entry.feature)


def _ask(table: dict[str, _Registered], *args: Any) -> list[Any]:
    found: list[Any] = []
    for entry in list(table.values()):
        if not _enabled(entry):
            continue
        try:
            found.extend(entry.provider(*args))
        except Exception:
            logger.exception("calendar provider failed", extra={"module_key": entry.module})
    return found


def holidays(start: dt.date, end: dt.date) -> list[tuple[dt.date, str]]:
    return sorted(_ask(_holidays, start, end))


def leave(user: Any, start: dt.date, end: dt.date) -> list[dict[str, Any]]:
    return _ask(_leave, user, start, end)


def tasks(user: Any, start: dt.date, end: dt.date) -> list[dict[str, Any]]:
    return _ask(_tasks, user, start, end)
