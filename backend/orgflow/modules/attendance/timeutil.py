"""Time zone helpers: timestamps are stored in UTC and shown in the organization time zone."""

import datetime as dt
from typing import Any
from zoneinfo import ZoneInfo

from orgflow.common import clock
from orgflow.common.errors import ValidationFailed
from orgflow.modules.organization.interface import WEEKDAYS, get_organization


def zone() -> ZoneInfo:
    try:
        return ZoneInfo(get_organization().timezone)
    except Exception:  # unknown zone or no organization yet
        return ZoneInfo("UTC")


def today() -> dt.date:
    return clock.now().astimezone(zone()).date()


def local(value: dt.datetime) -> dt.datetime:
    return value.astimezone(zone())


def at_local(day: dt.date, time: dt.time) -> dt.datetime:
    """The moment ``time`` on ``day`` in the organization time zone (as an aware datetime)."""
    return dt.datetime.combine(day, time, tzinfo=zone())


def weekly_off_indexes() -> frozenset[int]:
    try:
        off = get_organization().weekly_off_days or []
    except Exception:
        off = []
    return frozenset(WEEKDAYS.index(d) for d in off if d in WEEKDAYS)


def error(field: str | None, code: str, message: str) -> dict[str, Any]:
    return {"field": field, "code": code, "message": message}


def parse_datetime(value: Any, field: str) -> dt.datetime:
    """An ISO 8601 date-time. A value without an offset is read in the organization time zone."""
    if not isinstance(value, str) or not value.strip():
        raise ValidationFailed(details=[error(field, "REQUIRED", "Give a date and time.")])
    try:
        parsed = dt.datetime.fromisoformat(value.strip())
    except ValueError:
        raise ValidationFailed(
            details=[error(field, "INVALID", "Use a date and time such as 2031-03-03T09:00:00Z.")]
        ) from None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=zone())
    return parsed.astimezone(dt.UTC)


def parse_date(value: Any, field: str) -> dt.date:
    if not isinstance(value, str):
        raise ValidationFailed(details=[error(field, "REQUIRED", "Give a date (YYYY-MM-DD).")])
    try:
        return dt.date.fromisoformat(value.strip())
    except ValueError:
        raise ValidationFailed(
            details=[error(field, "INVALID", "Use the form YYYY-MM-DD.")]
        ) from None


def parse_month(value: str) -> tuple[dt.date, dt.date]:
    """``YYYY-MM`` -> first and last day of the month."""
    try:
        year_text, month_text = value.split("-")
        first = dt.date(int(year_text), int(month_text), 1)
    except (ValueError, AttributeError):
        raise ValidationFailed(
            details=[error("month", "INVALID", "Use the form YYYY-MM.")]
        ) from None
    if not 2000 <= first.year <= 2100:
        raise ValidationFailed(details=[error("month", "INVALID", "Use a year from 2000 to 2100.")])
    nxt = dt.date(first.year + (first.month == 12), first.month % 12 + 1, 1)
    return first, nxt - dt.timedelta(days=1)
