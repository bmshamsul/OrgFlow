"""Expanding a repeating event into the occurrences inside a time window.

Pure functions of dates and times: no database. An event repeats daily, weekly (the same weekday)
or monthly (the same day of the month; a month that is too short uses its last day, so an event on
the 31st falls on the 28th/29th, 30th or 31st), at the same local time in the organization's time
zone, until a last day (inclusive, the day an occurrence starts on) or without end.
"""

import calendar as pycalendar
import datetime as dt
from zoneinfo import ZoneInfo

MAX_OCCURRENCES = 1000
KINDS = ("none", "daily", "weekly", "monthly")


def _month_start(year: int, month: int, index: int) -> tuple[int, int]:
    total = year * 12 + (month - 1) + index
    return total // 12, total % 12 + 1


def occurrence_date(first: dt.date, kind: str, index: int) -> dt.date:
    """The day of occurrence number ``index`` (0 is the first)."""
    if kind == "daily":
        return first + dt.timedelta(days=index)
    if kind == "weekly":
        return first + dt.timedelta(days=7 * index)
    if kind == "monthly":
        year, month = _month_start(first.year, first.month, index)
        return dt.date(year, month, min(first.day, pycalendar.monthrange(year, month)[1]))
    return first


def _first_index(first: dt.date, kind: str, window_start: dt.date, span_days: int) -> int:
    """A safe index to start from for a window starting at ``window_start`` (never too late)."""
    behind = (window_start - first).days - span_days - 1
    if behind <= 0:
        return 0
    if kind == "daily":
        return behind
    if kind == "weekly":
        return behind // 7
    if kind == "monthly":
        return max(0, behind // 31)
    return 0


def occurrences(
    start: dt.datetime,
    end: dt.datetime,
    *,
    kind: str,
    until: dt.date | None,
    window_start: dt.datetime,
    window_end: dt.datetime,
    zone: ZoneInfo,
    all_day: bool = False,
) -> list[tuple[dt.datetime, dt.datetime]]:
    """Occurrences (start, end) in UTC that overlap ``[window_start, window_end)``. A zero-length
    event counts when it starts inside the window."""
    local_start = start.astimezone(zone)
    first_day = local_start.date()
    clock_time = local_start.time()
    if all_day:
        span_days = max(0, (end.astimezone(zone).date() - first_day).days)
    else:
        span_days = (end - start).days + 1
    found: list[tuple[dt.datetime, dt.datetime]] = []
    if kind not in KINDS or kind == "none":
        if _overlaps(start, end, window_start, window_end):
            found.append((start, end))
        return found
    index = _first_index(first_day, kind, window_start.astimezone(zone).date(), span_days)
    duration = end - start
    for _ in range(MAX_OCCURRENCES + 400):
        day = occurrence_date(first_day, kind, index)
        index += 1
        if until is not None and day > until:
            break
        occ_start = dt.datetime.combine(day, clock_time, tzinfo=zone).astimezone(dt.UTC)
        if occ_start >= window_end:
            break
        if all_day:
            occ_end = dt.datetime.combine(
                day + dt.timedelta(days=span_days), clock_time, tzinfo=zone
            ).astimezone(dt.UTC)
        else:
            occ_end = occ_start + duration
        if _overlaps(occ_start, occ_end, window_start, window_end):
            found.append((occ_start, occ_end))
            if len(found) >= MAX_OCCURRENCES:
                break
    return found


def _overlaps(
    start: dt.datetime, end: dt.datetime, window_start: dt.datetime, window_end: dt.datetime
) -> bool:
    if end == start:
        return window_start <= start < window_end
    return start < window_end and end > window_start
