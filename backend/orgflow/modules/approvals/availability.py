"""Who is away today, asked of the modules that know (the engine never imports them).

An optional module that knows when people are away (Leave) registers a provider with
``register_availability_provider``. The engine asks every provider whose module and feature are
enabled; with none enabled nobody counts as away. A provider receives employee IDs and a date and
returns the IDs among them who cannot act on that date.
"""

import datetime as dt
import logging
import uuid
from collections.abc import Callable, Collection
from dataclasses import dataclass
from zoneinfo import ZoneInfo

from orgflow.common import clock
from orgflow.modules.modules.interface import current
from orgflow.modules.organization.interface import get_organization

logger = logging.getLogger("orgflow.approvals")
Provider = Callable[[Collection[uuid.UUID], dt.date], set[uuid.UUID]]


@dataclass(frozen=True)
class _Registered:
    module: str
    feature: str | None
    provider: Provider


_providers: dict[str, _Registered] = {}


def register_availability_provider(
    module: str, provider: Provider, *, feature: str | None = None
) -> None:
    """Register ``provider`` for ``module`` (one per module; a second call replaces the first)."""
    if module not in current().registry:
        raise ValueError(f"module {module!r} is not registered")
    _providers[module] = _Registered(module, feature, provider)


def today() -> dt.date:
    """Today's date in the organization's time zone (UTC before the organization exists)."""
    try:
        zone = ZoneInfo(get_organization().timezone)
    except Exception:
        zone = ZoneInfo("UTC")
    return clock.now().astimezone(zone).date()


def unavailable_employees(
    employee_ids: Collection[uuid.UUID], on: dt.date | None = None
) -> frozenset[uuid.UUID]:
    """The employees among ``employee_ids`` who are away on ``on`` (default today)."""
    ids = {i for i in employee_ids if i is not None}
    if not ids or not _providers:
        return frozenset()
    day = on or today()
    runtime = current()
    away: set[uuid.UUID] = set()
    for entry in list(_providers.values()):
        if not runtime.state.is_module_enabled(entry.module):
            continue
        if entry.feature is not None and not runtime.state.is_feature_enabled(entry.feature):
            continue
        try:
            away |= set(entry.provider(ids, day)) & ids
        except Exception:
            # A failing provider must not stop approvals: treat the people as available.
            logger.exception("availability provider failed", extra={"module_key": entry.module})
    return frozenset(away)
