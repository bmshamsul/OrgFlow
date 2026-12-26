"""Constants and small helpers shared by the Training services."""

import datetime as dt
import re
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from orgflow.common.errors import ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor

MODULE = "training"
CATALOGUE = "training.catalogue"
REQUESTS = "training.requests"
CERTIFICATES = "training.certificates"
SUBJECT = "training.request"
PURPOSE = "training.certificate"

CATALOGUE_MANAGE = "training.catalogue.manage"
ENROL = "training.enrolment.manage"
REPORT = "training.report.view"

EXPIRY_WARNING_DAYS = 30
MAX_ENROL_AT_ONCE = 500


def actor_of(user: Any) -> Actor:
    return Actor(user_id=user.pk) if user is not None else SYSTEM_ACTOR


def error(field_name: str, code: str, message: str) -> ValidationFailed:
    return ValidationFailed(details=[{"field": field_name, "code": code, "message": message}])


def add_months(day: dt.date, months: int) -> dt.date:
    """``day`` plus whole calendar months; the day is cut back to the end of a shorter month."""
    index = day.year * 12 + (day.month - 1) + months
    year, month = divmod(index, 12)
    month += 1
    for d in (day.day, 30, 29, 28):
        try:
            return dt.date(year, month, d)
        except ValueError:
            continue
    raise ValueError("unreachable")  # pragma: no cover


_URL = re.compile(r"^https://[^\s<>\"']{3,480}$")


def is_https_link(value: str) -> bool:
    return bool(_URL.match(value))


def decimal(
    raw: Any,
    name: str,
    *,
    minimum: str = "0",
    maximum: str = "99999999",
    required: bool = False,
) -> Decimal | None:
    """A non-negative amount or count of hours with at most two decimals."""
    if raw in (None, ""):
        if required:
            raise error(name, "REQUIRED", "This field is required.")
        return None
    if isinstance(raw, bool):
        raise error(name, "INVALID", "Enter a number.")
    try:
        value = Decimal(str(raw))
    except (InvalidOperation, ValueError):
        raise error(name, "INVALID", "Enter a number.") from None
    if not value.is_finite() or value < Decimal(minimum) or value > Decimal(maximum):
        raise error(name, "INVALID", f"Use a number from {minimum} to {maximum}.")
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def currency_of(raw: Any, name: str = "currency") -> str:
    if raw in (None, ""):
        return ""
    if not isinstance(raw, str) or not re.fullmatch(r"[A-Za-z]{3}", raw):
        raise error(name, "INVALID", "Use a three-letter currency code, for example BDT.")
    return raw.upper()
