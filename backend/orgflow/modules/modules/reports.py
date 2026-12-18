"""Report descriptors and department summary providers (RPT-01, RPT-10).

``reports`` is not a module (module-architecture.md): every report stays in the module that owns
its data. This file only lets a module *describe* its reports (so a hub can list them) and
*offer a summary* for one department. The hub and the department report ask these registrations and
never import the owning modules. Like the approvals availability providers, a registration is asked
only while its module (and feature) is enabled, so the same code works with any module off.
"""

import datetime as dt
import logging
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any, Literal

from orgflow.modules.modules.runtime import current

logger = logging.getLogger("orgflow.reports")

Unit = Literal["count", "days", "percent", "money"]


@dataclass(frozen=True)
class ReportDescriptor:
    """What the hub shows for one report. ``path`` is the web route that opens it."""

    key: str
    title: str
    module: str
    permission: str
    description: str
    path: str
    feature: str | None = None
    filters: tuple[str, ...] = ()
    csv: bool = False


_reports: dict[str, ReportDescriptor] = {}


def register_report(descriptor: ReportDescriptor) -> None:
    """Register (or replace) a report. The module, feature and permission must exist."""
    runtime = current()
    if descriptor.module not in runtime.registry:
        raise ValueError(f"module {descriptor.module!r} is not registered")
    if descriptor.feature is not None and not runtime.registry.has_feature(descriptor.feature):
        raise ValueError(f"feature {descriptor.feature!r} is not registered")
    if not runtime.registry.has_permission(descriptor.permission):
        raise ValueError(f"permission {descriptor.permission!r} is not registered")
    _reports[descriptor.key] = descriptor


def _holds(user: Any, code: str) -> bool:
    """Whether ``user`` holds ``code`` in any scope, without logging a denial when the checker
    can answer quietly (a "no" here only hides a card)."""
    checker = current().permissions
    quiet = getattr(checker, "holds", None)
    return bool(quiet(user, code) if quiet else checker.has_permission(user, code))


def _enabled(module: str, feature: str | None) -> bool:
    state = current().state
    if not state.is_module_enabled(module):
        return False
    return feature is None or state.is_feature_enabled(feature)


def visible_reports(user: Any) -> list[ReportDescriptor]:
    """Reports whose module and feature are on and whose permission the user holds (any scope)."""
    runtime = current()
    order = {m.key: i for i, m in enumerate(runtime.registry)}
    found = [
        r for r in _reports.values() if _enabled(r.module, r.feature) and _holds(user, r.permission)
    ]
    return sorted(found, key=lambda r: (order.get(r.module, 999), r.title, r.key))


def report_descriptors() -> list[ReportDescriptor]:
    """Every registered report, whatever the state (tests and documentation)."""
    return sorted(_reports.values(), key=lambda r: r.key)


# --- department summaries ---------------------------------------------------------------------


@dataclass(frozen=True)
class Figure:
    key: str
    label: str
    value: Decimal | int | None
    unit: Unit = "count"
    currency: str = ""


@dataclass(frozen=True)
class Section:
    """One module's part of a department report. ``path`` opens the module's own report."""

    module: str
    key: str
    title: str
    figures: tuple[Figure, ...]
    note: str = ""
    path: str = ""


@dataclass(frozen=True)
class DepartmentContext:
    """What a provider may use. ``employee_ids`` are the active people of the department and its
    sub-departments that the viewer's ``organization.report.view`` reaches; ``reach`` is that
    permission's scope set (the provider applies it to records of people who are not active)."""

    department_id: uuid.UUID
    department_ids: frozenset[uuid.UUID]
    employee_ids: frozenset[uuid.UUID]
    start: dt.date
    end: dt.date
    today: dt.date
    viewer: Any
    reach: Any = field(default=None, compare=False)

    @property
    def month(self) -> str:
        return self.start.strftime("%Y-%m")


Provider = Callable[[DepartmentContext], Section | None]


@dataclass(frozen=True)
class _Registered:
    module: str
    feature: str | None
    permission: str | None
    order: int
    provider: Provider


_providers: dict[str, _Registered] = {}


def register_department_provider(
    module: str,
    provider: Provider,
    *,
    feature: str | None = None,
    permission: str | None = None,
    order: int = 100,
) -> None:
    """Register ``provider`` for ``module`` (one per module; a second call replaces the first).

    With ``permission`` the viewer must hold it (any scope) before the provider is called; the
    provider still limits its figures to the people that permission reaches."""
    runtime = current()
    if module not in runtime.registry:
        raise ValueError(f"module {module!r} is not registered")
    if permission is not None and not runtime.registry.has_permission(permission):
        raise ValueError(f"permission {permission!r} is not registered")
    _providers[module] = _Registered(module, feature, permission, order, provider)


def department_sections(ctx: DepartmentContext) -> tuple[list[Section], list[str]]:
    """The sections of enabled modules the viewer may see, and the modules that failed."""
    sections: list[Section] = []
    failed: list[str] = []
    for entry in sorted(_providers.values(), key=lambda e: (e.order, e.module)):
        if not _enabled(entry.module, entry.feature):
            continue
        if entry.permission and not _holds(ctx.viewer, entry.permission):
            continue
        try:
            section = entry.provider(ctx)
        except Exception:
            # One module's failure must not take the whole department page down.
            logger.exception("department provider failed", extra={"module_key": entry.module})
            failed.append(entry.module)
            continue
        if section is not None:
            sections.append(section)
    return sections, failed


def month_bounds(year: int, month: int) -> tuple[dt.date, dt.date]:
    start = dt.date(year, month, 1)
    nxt = dt.date(year + (month == 12), month % 12 + 1, 1)
    return start, nxt - dt.timedelta(days=1)
