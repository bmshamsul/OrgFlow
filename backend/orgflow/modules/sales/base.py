"""Shared helpers of the sales services: constants, error shapes, numbering, parsing."""

import datetime as dt
import re
from collections.abc import Mapping
from decimal import Decimal, InvalidOperation
from typing import Any
from zoneinfo import ZoneInfo

from django.db import connection

from orgflow.common import clock
from orgflow.common.errors import ValidationFailed
from orgflow.common.phone import normalize_phone
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor
from orgflow.modules.organization.interface import country_codes, get_organization, reference
from orgflow.modules.sales.models import History, NumberCounter

MODULE = "sales"
PARTIES = "sales.parties"
QUOTATIONS = "sales.quotations"
INVOICES = "sales.invoices"
REPORTS = "sales.reports"
QUOTATION = "quotation"
INVOICE = "invoice"
MAX_AMOUNT = Decimal("9999999999.99")
CENT = Decimal("0.01")
CODE_PATTERN = re.compile(r"^[A-Z0-9][A-Z0-9_-]{0,19}$")
PREFIX_PATTERN = re.compile(r"^[A-Z][A-Z0-9]{0,9}$")
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def error(field_name: str, code: str, message: str) -> dict[str, str]:
    return {"field": field_name, "code": code, "message": message}


def fail(field_name: str, code: str, message: str) -> ValidationFailed:
    return ValidationFailed(details=[error(field_name, code, message)])


def actor_of(user: Any) -> Actor:
    return Actor(user_id=user.pk) if user is not None else SYSTEM_ACTOR


def zone() -> ZoneInfo:
    try:
        return ZoneInfo(get_organization().timezone)
    except Exception:
        return ZoneInfo("UTC")


def today() -> dt.date:
    """Today in the organization's time zone."""
    return clock.now().astimezone(zone()).date()


def base_currency() -> str:
    try:
        return get_organization().base_currency or ""
    except Exception:
        return ""


def text(
    data: Mapping[str, Any], name: str, *, limit: int, required: bool = False, label: str = ""
) -> str:
    raw = data.get(name)
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        if required:
            raise fail(name, "REQUIRED", f"{label or 'This field'} is required.")
        return ""
    if not isinstance(raw, str):
        raise fail(name, "INVALID", "Enter text.")
    if len(raw.strip()) > limit:
        raise fail(name, "TOO_LONG", f"Use at most {limit} characters.")
    return raw.strip()


def decimal(
    raw: Any,
    field_name: str,
    *,
    places: int = 2,
    minimum: Decimal | None = Decimal("0"),
    above_zero: bool = False,
    maximum: Decimal = MAX_AMOUNT,
) -> Decimal:
    if raw in (None, "") or isinstance(raw, bool):
        raise fail(field_name, "REQUIRED", "Enter a number.")
    try:
        value = Decimal(str(raw).strip())
    except InvalidOperation:
        raise fail(field_name, "INVALID", "Enter a number.") from None
    if not value.is_finite():
        raise fail(field_name, "INVALID", "Enter a number.")
    step = Decimal(1).scaleb(-places)
    if value != value.quantize(step):
        raise fail(field_name, "INVALID", f"Use at most {places} decimals.")
    value = value.quantize(step)
    if (above_zero and value <= 0) or (minimum is not None and value < minimum):
        raise fail(
            field_name,
            "INVALID",
            "Use a number above zero." if above_zero else "Use a number of zero or more.",
        )
    if value > maximum:
        raise fail(field_name, "INVALID", "This number is too large.")
    return value


def date_of(raw: Any, field_name: str) -> dt.date:
    """A required ``YYYY-MM-DD`` date."""
    if raw in (None, ""):
        raise fail(field_name, "REQUIRED", "This field is required.")
    try:
        return dt.date.fromisoformat(str(raw))
    except ValueError:
        raise fail(field_name, "INVALID", "Use the format YYYY-MM-DD.") from None


def email_of(data: Mapping[str, Any], name: str = "email") -> str:
    found = text(data, name, limit=254).lower()
    if found and not _EMAIL.match(found):
        raise fail(name, "INVALID", "Enter a valid email address.")
    return found


def phone_of(data: Mapping[str, Any], name: str = "phone") -> str:
    found = text(data, name, limit=40)
    if not found:
        return ""
    normalized = normalize_phone(found)
    if normalized is None:
        raise fail(name, "INVALID", "Use an international number such as +8801712345678.")
    return normalized


def currency_of(raw: Any, field_name: str = "currency") -> str:
    found = str(raw or "").strip().upper()
    if found not in {c["code"] for c in reference()["currencies"]}:
        raise fail(field_name, "INVALID", "Choose a currency from the list.")
    return found


def country_of(raw: Any, field_name: str = "country") -> str:
    found = str(raw or "").strip().upper()
    if found and found not in country_codes():
        raise fail(field_name, "INVALID", "Choose a country from the list.")
    return found


def bool_of(data: Mapping[str, Any], name: str, default: bool) -> bool:
    if name not in data:
        return default
    if not isinstance(data[name], bool):
        raise fail(name, "INVALID", "Must be true or false.")
    return bool(data[name])


def next_sequence(kind: str, year: int) -> int:
    """The next number of ``kind`` in ``year``. Call inside a transaction: the advisory lock lasts
    until it ends, so two callers can never take the same number, and a rolled-back caller gives
    its number back only because nothing else could have taken it meanwhile."""
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", [f"sales:number:{kind}:{year}"]
        )
    counter, _ = NumberCounter.objects.select_for_update().get_or_create(kind=kind, year=year)
    counter.last += 1
    counter.save(update_fields=["last"])
    return counter.last


def formatted(prefix: str, year: int, sequence: int, width: int) -> str:
    return f"{prefix}-{year}-{sequence:0{width}d}"


def record_history(
    subject_type: str, subject_id: Any, to: str, *, was: str = "", by: Any = None, note: str = ""
) -> None:
    History.objects.create(
        subject_type=subject_type,
        subject_id=subject_id,
        from_status=was,
        to_status=to,
        by_id=getattr(by, "pk", None),
        note=note[:500],
    )
