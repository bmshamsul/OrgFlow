"""Calendar arithmetic for payroll: the days of a month, a person's employment window in it, and
the working days (the organization's weekly off days; leave holidays only while Leave provides
them, BR-50)."""

import datetime as dt
from dataclasses import dataclass
from typing import Any
from zoneinfo import ZoneInfo

from orgflow.common import clock
from orgflow.modules.organization.interface import WEEKDAYS, get_organization
from orgflow.modules.payroll import providers


def month_bounds(year: int, month: int) -> tuple[dt.date, dt.date]:
    first = dt.date(year, month, 1)
    nxt = dt.date(year + (month == 12), month % 12 + 1, 1)
    return first, nxt - dt.timedelta(days=1)


@dataclass(frozen=True)
class Calendar:
    start: dt.date
    end: dt.date
    off: frozenset[int]  # weekday indexes (Monday = 0)
    holidays: frozenset[dt.date]

    @property
    def calendar_days(self) -> int:
        return (self.end - self.start).days + 1

    def is_working(self, day: dt.date) -> bool:
        return day.weekday() not in self.off and day not in self.holidays

    def working_days(self, first: dt.date, last: dt.date) -> int:
        first, last = max(first, self.start), min(last, self.end)
        count, day = 0, first
        while day <= last:
            count += self.is_working(day)
            day += dt.timedelta(days=1)
        return count


def calendar_for(year: int, month: int) -> Calendar:
    start, end = month_bounds(year, month)
    try:
        names: list[Any] = list(get_organization().weekly_off_days or [])
    except Exception:  # no organization yet
        names = []
    off = frozenset(WEEKDAYS.index(d) for d in names if d in WEEKDAYS)
    return Calendar(start, end, off, frozenset(providers.holidays_between(start, end)))


def employment_window(
    joined_on: dt.date | None, left_on: dt.date | None, start: dt.date, end: dt.date
) -> tuple[dt.date, dt.date] | None:
    """The first and last day the person was employed within the month (the leaving day counts as
    worked), or ``None`` when they were not employed on any day of it."""
    first = max(joined_on, start) if joined_on else start
    last = min(left_on, end) if left_on else end
    return (first, last) if first <= last else None


def organization_today() -> dt.date:
    """Today's date in the organization's time zone."""
    try:
        zone = ZoneInfo(get_organization().timezone)
    except Exception:  # unknown zone or no organization yet
        zone = ZoneInfo("UTC")
    return clock.now().astimezone(zone).date()
