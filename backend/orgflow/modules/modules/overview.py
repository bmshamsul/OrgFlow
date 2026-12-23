"""The company overview for leadership: key figures with change and trend, and sections with one
chart and one plain sentence.

Like the reports hub, this file only holds the *registry* and the shapes. Every module registers
its own provider in ``apps.ready`` and the overview asks only the providers whose module (and
feature) is on and whose permission the viewer holds. A provider returns totals, never a person:
it applies the viewer's own scope and the requested office and department filters itself.

Cards carry decimals as text (like the department report); chart values are plain numbers so a
client can draw them.
"""

import datetime as dt
import logging
import uuid
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Literal

from django.db.models import Q

from orgflow.modules.modules.reports import _enabled, _holds, month_bounds
from orgflow.modules.modules.runtime import current

logger = logging.getLogger("orgflow.overview")

Unit = Literal["count", "percent", "money"]
ChartType = Literal["bars", "stacked_bars", "columns", "line", "paired_bars"]
GroupKey = Literal["people", "time", "money", "sales", "work"]
GROUPS: tuple[str, ...] = ("people", "time", "money", "sales", "work")
OVERVIEW_PERIODS = ("month", "quarter", "year")
# A money total over fewer people than this could be somebody's pay, so it is never shown.
MIN_PEOPLE = 3

ZERO = Decimal("0")


def _dec(value: Any) -> Decimal | None:
    if value is None:
        return None
    return value if isinstance(value, Decimal) else Decimal(str(value))


def _text(value: Any) -> str | None:
    number = _dec(value)
    if number is None:
        return None
    if number == number.to_integral_value():
        return str(int(number))
    return format(number.normalize(), "f")


# --- shapes ------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Card:
    """One key figure. ``previous`` is the same measure for the previous period; ``trend`` is 12
    monthly values (oldest first, ``None`` where the month has no figure) or ``None`` when the
    measure has no history. ``of`` is the total the value is a part of (present of expected)."""

    key: str
    label: str
    value: Decimal | int | None
    unit: Unit = "count"
    currency: str = ""
    previous: Decimal | int | None = None
    trend: Sequence[Decimal | int | None] | None = None
    link: str = ""
    of: Decimal | int | None = None
    # Whether a higher value is good news ("better"), bad news ("worse") or neither.
    good: Literal["up", "down", "none"] = "none"

    @property
    def change(self) -> Decimal | None:
        value, previous = _dec(self.value), _dec(self.previous)
        if value is None or previous is None:
            return None
        return value - previous

    @property
    def change_percent(self) -> Decimal | None:
        value, previous = _dec(self.value), _dec(self.previous)
        if value is None or previous is None or previous == 0 or self.unit == "percent":
            return None
        return ((value - previous) * 100 / previous).quantize(Decimal("0.1"), ROUND_HALF_UP)

    def body(self) -> dict[str, Any]:
        return {
            "key": self.key,
            "label": self.label,
            "value": _text(self.value),
            "unit": self.unit,
            "currency": self.currency,
            "previous": _text(self.previous),
            "change": _text(self.change),
            "change_percent": _text(self.change_percent),
            "of": _text(self.of),
            "good": self.good,
            "trend": None if self.trend is None else [_text(v) for v in self.trend],
            "link": self.link,
        }


@dataclass(frozen=True)
class Series:
    name: str
    values: Sequence[Decimal | int | float | None]


@dataclass(frozen=True)
class Chart:
    type: ChartType
    categories: Sequence[str]
    series: Sequence[Series]
    unit: Unit = "count"
    currency: str = ""

    def body(self) -> dict[str, Any]:
        return {
            "type": self.type,
            "unit": self.unit,
            "currency": self.currency,
            "categories": list(self.categories),
            "series": [
                {
                    "name": s.name,
                    "values": [None if v is None else float(v) for v in s.values],
                }
                for s in self.series
            ],
        }


@dataclass(frozen=True)
class OverviewSection:
    """``key`` is the group (people, time, money, sales, work); ``id`` is unique per section."""

    id: str
    key: GroupKey
    title: str
    chart: Chart
    sentence: str
    link: str = ""

    def body(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "key": self.key,
            "title": self.title,
            "chart": self.chart.body(),
            "sentence": self.sentence,
            "link": self.link,
        }


@dataclass(frozen=True)
class Contribution:
    cards: Sequence[Card] = ()
    sections: Sequence[OverviewSection] = ()


# --- context -----------------------------------------------------------------------------------


def previous_range(start: dt.date, end: dt.date) -> tuple[dt.date, dt.date]:
    """The period just before ``start``..``end``: the previous month, quarter or year when the
    range is exactly one, else the same number of days."""
    first_of_month = start.day == 1
    nxt = end + dt.timedelta(days=1)
    whole_months = first_of_month and nxt.day == 1
    if whole_months:
        months = (end.year - start.year) * 12 + end.month - start.month + 1
        total = start.year * 12 + start.month - 1 - months
        year, month = divmod(total, 12)
        p_start = dt.date(year, month + 1, 1)
        return p_start, start - dt.timedelta(days=1)
    days = (end - start).days + 1
    return start - dt.timedelta(days=days), start - dt.timedelta(days=1)


def shift_month(day: dt.date, months: int) -> dt.date:
    total = day.year * 12 + day.month - 1 + months
    year, month = divmod(total, 12)
    return dt.date(year, month + 1, 1)


@dataclass(frozen=True)
class OverviewContext:
    """What a provider may use. ``branch_ids`` and ``department_ids`` are the requested filters
    (``None`` when not asked; departments already include their sub-departments). They are applied
    *after* the provider has resolved the viewer's own scope, so a filter can only narrow."""

    viewer: Any
    period: str
    start: dt.date
    end: dt.date
    previous_start: dt.date
    previous_end: dt.date
    today: dt.date
    branch_ids: frozenset[uuid.UUID] | None = None
    department_ids: frozenset[uuid.UUID] | None = None
    filter_query: str = ""
    cache: dict[Any, Any] = field(default_factory=dict, compare=False, repr=False)

    @property
    def effective_end(self) -> dt.date:
        """Nothing has happened after today: the period counts up to here."""
        return min(self.end, self.today)

    @property
    def filtered(self) -> bool:
        return self.branch_ids is not None or self.department_ids is not None

    # -- filters --

    def filter_q(
        self, prefix: str = "", *, branch: str = "branch_id", dept: str = "department_id"
    ) -> Q:
        """The requested office and department filters on fields named ``prefix + branch``."""
        q = Q()
        if self.branch_ids is not None:
            q &= Q(**{f"{prefix}{branch}__in": self.branch_ids})
        if self.department_ids is not None:
            q &= Q(**{f"{prefix}{dept}__in": self.department_ids})
        return q

    def people_q(self, reach: Any, prefix: str = "") -> Q:
        """The viewer's reach for employees (or rows owned by one) narrowed by the filters."""
        q: Q = reach.employee_q(prefix) & self.filter_q(prefix)
        return q

    def link(self, path: str, *, dates: bool = False) -> str:
        """``path`` with the filters of this view (and the period when the report takes one)."""
        parts: list[str] = [self.filter_query]
        if dates:
            parts.append(f"from={self.start.isoformat()}&to={self.end.isoformat()}")
        query = "&".join(p for p in parts if p)
        return f"{path}?{query}" if query else path

    # -- time axis --

    @property
    def trend_months(self) -> list[tuple[dt.date, dt.date]]:
        """The twelve months ending with the month of the period's end, oldest first. The last
        one stops at the end of the period (today when the period is not over)."""
        last = self.effective_end.replace(day=1)
        out = []
        for back in range(11, -1, -1):
            start = shift_month(last, -back)
            end = month_bounds(start.year, start.month)[1]
            out.append((start, min(end, self.effective_end)))
        return out

    def flow(
        self, fn: Callable[[dt.date, dt.date], Decimal | int | None]
    ) -> tuple[Any, Any, list[Any]]:
        """(value, previous, trend) of a measure counted over a range of days."""
        memo: dict[tuple[dt.date, dt.date], Any] = {}

        def get(start: dt.date, end: dt.date) -> Any:
            key = (start, end)
            if key not in memo:
                memo[key] = fn(start, end)
            return memo[key]

        trend = [get(s, e) for s, e in self.trend_months]
        return (
            get(self.start, self.effective_end),
            get(self.previous_start, self.previous_end),
            trend,
        )

    @property
    def stock_dates(self) -> list[dt.date]:
        """Every day a count-at-a-date measure needs: the end of each trend month, the end of
        the period and of the previous period, and the day before the period."""
        days = {e for _, e in self.trend_months}
        days |= {self.effective_end, self.previous_end}
        days |= {self.start - dt.timedelta(days=1), self.previous_start - dt.timedelta(days=1)}
        days.add(self.trend_months[0][0] - dt.timedelta(days=1))
        return sorted(days)

    def stock(self, at: Mapping[dt.date, Any]) -> tuple[Any, Any, list[Any]]:
        """(value, previous, trend) from ``{date: value}`` for ``stock_dates``."""
        return (
            at.get(self.effective_end),
            at.get(self.previous_end),
            [at.get(e) for _, e in self.trend_months],
        )

    def month_labels(self) -> list[str]:
        return [s.strftime("%b %Y") for s, _ in self.trend_months]


# --- registry ----------------------------------------------------------------------------------

Provider = Callable[[OverviewContext], Contribution | None]


@dataclass(frozen=True)
class _Registered:
    key: str
    module: str
    feature: str | None
    permissions: tuple[str, ...]
    order: int
    provider: Provider


_providers: dict[str, _Registered] = {}


def register_overview_provider(
    key: str,
    module: str,
    feature: str | None,
    provider: Provider,
    *,
    permissions: Iterable[str],
    order: int = 100,
) -> None:
    """Register ``provider`` under ``key`` (a second call with the same key replaces it).

    The provider is called only while ``module`` (and ``feature``) is on and the viewer holds at
    least one of ``permissions`` in any scope; it limits what it returns to the scope the viewer's
    permissions give."""
    runtime = current()
    if module not in runtime.registry:
        raise ValueError(f"module {module!r} is not registered")
    if feature is not None and not runtime.registry.has_feature(feature):
        raise ValueError(f"feature {feature!r} is not registered")
    codes = tuple(permissions)
    if not codes:
        raise ValueError("a provider needs at least one permission")
    for code in codes:
        if not runtime.registry.has_permission(code):
            raise ValueError(f"permission {code!r} is not registered")
    _providers[key] = _Registered(key, module, feature, codes, order, provider)


def overview_providers() -> list[_Registered]:
    """Every registered provider (tests and documentation)."""
    return sorted(_providers.values(), key=lambda e: (e.order, e.key))


def active_providers(viewer: Any) -> list[_Registered]:
    """Providers whose module and feature are on and whose permission the viewer holds."""
    return [
        e
        for e in overview_providers()
        if _enabled(e.module, e.feature) and any(_holds(viewer, code) for code in e.permissions)
    ]


def contributing_permissions(viewer: Any) -> list[str]:
    """The rights the viewer holds that feed the overview (for the answer to the filters)."""
    codes: list[str] = []
    for entry in active_providers(viewer):
        for code in entry.permissions:
            if code not in codes and _holds(viewer, code):
                codes.append(code)
    return codes


def build(ctx: OverviewContext) -> dict[str, Any]:
    cards: list[Card] = []
    sections: list[OverviewSection] = []
    failed: list[str] = []
    for entry in active_providers(ctx.viewer):
        try:
            found = entry.provider(ctx)
        except Exception:
            # One module's failure must not take the whole overview down.
            logger.exception("overview provider failed", extra={"module_key": entry.module})
            failed.append(entry.module)
            continue
        if found is not None:
            cards += list(found.cards)
            sections += list(found.sections)
    order = {g: i for i, g in enumerate(GROUPS)}
    sections.sort(key=lambda s: order.get(s.key, 99))  # stable: provider order inside a group
    return {
        "cards": [c.body() for c in cards],
        "sections": [s.body() for s in sections],
        "unavailable": failed,
    }


# --- sentence helpers --------------------------------------------------------------------------


def plural(count: int | Decimal, one: str, many: str | None = None) -> str:
    n = int(count)
    return f"{n:,} {one if n == 1 else (many or one + 's')}"


def trend_phrase(subject: str, now: Any, before: Any, *, since: str, unit: str = "") -> str:
    """ "Headcount rose by 3 since last month" / "fell by" / "did not change"."""
    a, b = _dec(now), _dec(before)
    if a is None or b is None:
        return f"{subject} is {_pretty(a, unit)}"
    diff = a - b
    if diff == 0:
        return f"{subject} did not change since {since}"
    word = "rose" if diff > 0 else "fell"
    return f"{subject} {word} by {_pretty(abs(diff), unit)} since {since}"


def _pretty(value: Decimal | None, unit: str) -> str:
    if value is None:
        return "not known"
    shown = (
        f"{value:,.2f}".rstrip("0").rstrip(".")
        if value != value.to_integral_value()
        else f"{int(value):,}"
    )
    return f"{shown}{unit}"


def since_label(ctx: OverviewContext) -> str:
    return {"month": "last month", "quarter": "last quarter", "year": "last year"}.get(
        ctx.period, "the period before"
    )


def money(value: Any, currency: str) -> str:
    number = _dec(value) or ZERO
    return f"{currency} {number:,.0f}".strip()


def top_of(pairs: Iterable[tuple[str, Decimal | int]], *, positive: bool = True) -> str | None:
    """The label with the largest (or smallest) value, or ``None`` when all are zero."""
    best: tuple[str, Decimal] | None = None
    for label, value in sorted(pairs, key=lambda p: p[0]):  # a tie goes to the first name
        v = _dec(value) or ZERO
        if best is None or (v > best[1] if positive else v < best[1]):
            best = (label, v)
    if best is None or best[1] == 0:
        return None
    return best[0]
