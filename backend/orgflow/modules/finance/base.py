"""Shared helpers of the finance services: constants, error shapes, numbering, money parsing."""

import datetime as dt
import re
import uuid
from collections.abc import Mapping
from decimal import Decimal, InvalidOperation
from typing import Any
from zoneinfo import ZoneInfo

from django.db import connection

from orgflow.common import clock
from orgflow.common.errors import ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor
from orgflow.modules.finance.models import History, NumberCounter
from orgflow.modules.organization.interface import get_organization
from orgflow.modules.people.interface import employee as find_employee

MODULE = "finance"
CLAIM = "finance.expense_claim"  # approval subject type of an expense claim
ADVANCE = "finance.advance"  # approval subject type of an advance
ITEM = "finance.expense_item"  # file owner type of a receipt
PURPOSE = "finance.receipt"
EXPENSES = "finance.expenses"
BUDGETS = "finance.budgets"
ADVANCES = "finance.advances"
REIMBURSEMENTS = "finance.reimbursements"
REPORTS = "finance.reports"
MAX_AMOUNT = Decimal("9999999999.99")
CENT = Decimal("0.01")
METHODS = ("cash", "bank", "mobile")
CODE_PATTERN = re.compile(r"^[A-Z0-9][A-Z0-9_-]{0,19}$")


def error(field_name: str, code: str, message: str) -> dict[str, str]:
    return {"field": field_name, "code": code, "message": message}


def fail(field_name: str, code: str, message: str) -> ValidationFailed:
    return ValidationFailed(details=[error(field_name, code, message)])


def actor_of(user: Any) -> Actor:
    return Actor(user_id=user.pk) if user is not None else SYSTEM_ACTOR


def zone() -> ZoneInfo:
    """The organization's time zone (one lookup: pass it to ``local_date`` for many rows)."""
    try:
        return ZoneInfo(get_organization().timezone)
    except Exception:
        return ZoneInfo("UTC")


def local_date(moment: dt.datetime, tz: ZoneInfo | None = None) -> dt.date:
    """The calendar day of ``moment`` in the organization's time zone."""
    return moment.astimezone(tz or zone()).date()


def today() -> dt.date:
    """Today in the organization's time zone."""
    return local_date(clock.now())


def currency() -> str:
    try:
        return get_organization().base_currency or ""
    except Exception:
        return ""


def money(
    raw: Any,
    field_name: str,
    *,
    allow_zero: bool = False,
    maximum: Decimal = MAX_AMOUNT,
) -> Decimal:
    """A required decimal with at most two places, above zero (or zero when allowed)."""
    if raw in (None, ""):
        raise fail(field_name, "REQUIRED", "Enter an amount.")
    if isinstance(raw, bool):
        raise fail(field_name, "INVALID", "Enter an amount.")
    try:
        value = Decimal(str(raw).strip())
    except InvalidOperation:
        raise fail(field_name, "INVALID", "Enter an amount.") from None
    if not value.is_finite():
        raise fail(field_name, "INVALID", "Enter an amount.")
    if value != value.quantize(CENT):
        raise fail(field_name, "INVALID", "Use at most two decimals.")
    value = value.quantize(CENT)
    if value < 0 or (value == 0 and not allow_zero):
        raise fail(
            field_name,
            "INVALID",
            "Use an amount of zero or more." if allow_zero else "Use an amount above zero.",
        )
    if value > maximum:
        raise fail(field_name, "INVALID", "This amount is too large.")
    return value


def optional_money(raw: Any, field_name: str, *, allow_zero: bool = False) -> Decimal | None:
    """Like ``money``, and ``None`` when empty."""
    if raw in (None, ""):
        return None
    return money(raw, field_name, allow_zero=allow_zero)


def date_of(raw: Any, field_name: str) -> dt.date:
    """A required ``YYYY-MM-DD`` date."""
    if raw in (None, ""):
        raise fail(field_name, "REQUIRED", "This field is required.")
    try:
        return dt.date.fromisoformat(str(raw))
    except ValueError:
        raise fail(field_name, "INVALID", "Use the format YYYY-MM-DD.") from None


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


def employee_id_of(user: Any) -> Any:
    """The employee a user account is linked to (``None`` for an account without one)."""
    return getattr(user, "employee_id", None)


def own_employee(user: Any) -> Any:
    found = find_employee(getattr(user, "employee_id", None) or uuid.uuid4())
    if found is None:
        raise fail("", "NO_EMPLOYEE", "Your account is not linked to an active employee.")
    return found


def next_number(prefix: str, year: int) -> str:
    """PREFIX-YYYY-NNNNN, gap-free. Call inside a transaction: the advisory lock lasts until it
    ends, so two submissions cannot take the same number."""
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))",
            [f"finance:number:{prefix}:{year}"],
        )
    counter, _ = NumberCounter.objects.select_for_update().get_or_create(kind=prefix, year=year)
    counter.last += 1
    counter.save(update_fields=["last"])
    return f"{prefix}-{year}-{counter.last:05d}"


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
