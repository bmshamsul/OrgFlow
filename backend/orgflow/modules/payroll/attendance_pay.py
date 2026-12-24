"""The company's attendance effects on pay: settings, and their resolution into a run's snapshot
(PO decisions 2026-12-24 10:05, 10:23 and 20:21).

Everything is off until HR turns it on. ``resolve`` runs when a run's snapshot is built and stores
the rules (and the lates carried in from last month) with each employee, so a calculated run never
changes when the settings do (BR-54). The arithmetic is in ``effects.py`` and ``calc.py``.

Not built, on purpose: taking lates from the employee's leave first ("every 3 lates use 1 day of
casual leave"). That would need Payroll to change leave balances, and Payroll never imports Leave
(BR-40). A company that wants it can cut leave in the Leave module and keep the pay rule off.
``policy_absent_days`` (a day lost to a very late arrival and an early leave together) is not
charged either: the half-day and absence rules count only what the inputs call half days and
unapproved absence days.
"""

import datetime as dt
from collections.abc import Iterable, Mapping
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from django.db import transaction

from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.payroll import overtime
from orgflow.modules.payroll.config import bad, mark_stale, money, unknown_fields
from orgflow.modules.payroll.models import PayrollRun, PayrollSettings, RunLine

MODULE = "payroll"
STRUCTURES = "payroll.structures"
BASES = tuple(b for b, _ in PayrollSettings.DayBasis.choices)
DIVISORS = tuple(d for d, _ in PayrollSettings.DayDivisor.choices)
LATE_METHODS = tuple(m for m, _ in PayrollSettings.LateMethod.choices)
LEFTOVERS = tuple(m for m, _ in PayrollSettings.LateLeftover.choices)
FROM_LEAVE_REASON = (
    "Not built: Payroll cannot change leave balances (it never imports the Leave module). "
    "Use the pay rules here, or deduct leave in the Leave module."
)
# Counts and amounts are not recorded in the audit log (BR-56, BR-97): only that they changed.
_MASKED = (
    "att_day_divisor_fixed",
    "att_late_free",
    "att_late_every_n",
    "att_late_amount",
)
_FIELDS = {"day", "late", "half_day", "absence", "pf_after_deductions", "gratuity_reduces"}


def settings_snapshot(s: PayrollSettings) -> dict[str, Any]:
    return {
        "att_day_basis": s.att_day_basis,
        "att_day_divisor": s.att_day_divisor,
        "att_day_divisor_fixed": s.att_day_divisor_fixed,
        "att_late_method": s.att_late_method,
        "att_late_free": s.att_late_free,
        "att_late_every_n": s.att_late_every_n,
        "att_late_leftover": s.att_late_leftover,
        "att_late_amount": str(s.att_late_amount),
        "att_half_day_enabled": s.att_half_day_enabled,
        "att_absence_enabled": s.att_absence_enabled,
        "att_pf_after_deductions": s.att_pf_after_deductions,
        "att_gratuity_reduce": s.att_gratuity_reduce,
    }


def body(s: PayrollSettings) -> dict[str, Any]:
    return {
        "day": {
            "basis": s.att_day_basis,
            "divisor": s.att_day_divisor,
            "fixed_days": s.att_day_divisor_fixed,
        },
        "late": {
            "method": s.att_late_method,
            "free": s.att_late_free,
            "every_n": s.att_late_every_n,
            "leftover": s.att_late_leftover,
            "amount": s.att_late_amount,
        },
        "half_day": {"enabled": s.att_half_day_enabled},
        "absence": {"enabled": s.att_absence_enabled},
        "pf_after_deductions": s.att_pf_after_deductions,
        "gratuity_reduces": s.att_gratuity_reduce,
        "from_leave": {"built": False, "reason": FROM_LEAVE_REASON},
    }


def _flag(value: Any, name: str) -> bool:
    if not isinstance(value, bool):
        raise bad(name, "INVALID", "Give true or false.")
    return value


def _whole(value: Any, name: str, low: int, high: int) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, str)):
        raise bad(name, "INVALID", "Give a whole number.")
    try:
        number = Decimal(str(value))
    except ArithmeticError:
        raise bad(name, "INVALID", "Give a whole number.") from None
    if not number.is_finite() or number != number.to_integral_value():
        raise bad(name, "INVALID", "Give a whole number.")
    if not low <= number <= high:
        raise bad(name, "OUT_OF_RANGE", f"Give a whole number from {low} to {high}.")
    return int(number)


def _choice(value: Any, name: str, allowed: tuple[str, ...], message: str) -> str:
    if value not in allowed:
        raise bad(name, "INVALID", message)
    return str(value)


def _part(data: Any, name: str, known: set[str]) -> Mapping[str, Any]:
    if not isinstance(data, Mapping):
        raise bad(name, "INVALID", "Give an object.")
    unknown_fields(data, known)
    return data


def get_settings() -> PayrollSettings:
    return overtime.get_settings()


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def update(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> PayrollSettings:
    """Change the attendance effects (partial update)."""
    unknown_fields(data, _FIELDS)
    overtime.get_settings()
    current = PayrollSettings.objects.select_for_update().get(key="main")
    before = settings_snapshot(current)
    if "day" in data:
        day = _part(data["day"], "day", {"basis", "divisor", "fixed_days"})
        if "basis" in day:
            current.att_day_basis = _choice(
                day["basis"], "day.basis", BASES, "Choose basic or gross salary."
            )
        if "divisor" in day:
            current.att_day_divisor = _choice(
                day["divisor"],
                "day.divisor",
                DIVISORS,
                "Choose the days of the month, the working days or a fixed number.",
            )
        if "fixed_days" in day:
            current.att_day_divisor_fixed = _whole(day["fixed_days"], "day.fixed_days", 1, 31)
    if "late" in data:
        late = _part(data["late"], "late", {"method", "free", "every_n", "leftover", "amount"})
        if "method" in late:
            current.att_late_method = _choice(
                late["method"],
                "late.method",
                LATE_METHODS,
                "Choose no effect, every N lates or an amount per late.",
            )
        if "free" in late:
            current.att_late_free = _whole(late["free"], "late.free", 0, 31)
        if "every_n" in late:
            current.att_late_every_n = _whole(late["every_n"], "late.every_n", 2, 31)
        if "leftover" in late:
            current.att_late_leftover = _choice(
                late["leftover"], "late.leftover", LEFTOVERS, "Choose carry or drop."
            )
        if "amount" in late:
            amount = money(late["amount"], "late.amount", required=True)
            if amount is None:
                raise bad("late.amount", "REQUIRED", "This field is required.")
            current.att_late_amount = amount
    if "half_day" in data:
        half = _part(data["half_day"], "half_day", {"enabled"})
        if "enabled" in half:
            current.att_half_day_enabled = _flag(half["enabled"], "half_day.enabled")
    if "absence" in data:
        absence = _part(data["absence"], "absence", {"enabled"})
        if "enabled" in absence:
            current.att_absence_enabled = _flag(absence["enabled"], "absence.enabled")
    if "pf_after_deductions" in data:
        current.att_pf_after_deductions = _flag(data["pf_after_deductions"], "pf_after_deductions")
    if "gratuity_reduces" in data:
        current.att_gratuity_reduce = _flag(data["gratuity_reduces"], "gratuity_reduces")
    after = settings_snapshot(current)
    if after != before:
        current.save()
        record(
            module=MODULE,
            action="payroll_attendance_effects.update",
            entity_type="payroll_settings",
            entity_id=current.pk,
            actor=actor,
            before=before,
            after=after,
            sensitive_fields=_MASKED,
            security=True,
        )
        mark_stale()
    return current


# --- the run snapshot ---------------------------------------------------------------------------


def is_on(s: PayrollSettings) -> bool:
    return bool(
        s.att_late_method != "off"
        or s.att_half_day_enabled
        or s.att_absence_enabled
        or s.att_pf_after_deductions
        or s.att_gratuity_reduce
    )


def policy(s: PayrollSettings) -> dict[str, Any] | None:
    """The rules as stored in a run's snapshot, or ``None`` while every effect is off (a run made
    then stores and computes exactly what it always did)."""
    if not is_on(s):
        return None
    late = None
    if s.att_late_method != "off":
        late = {
            "method": s.att_late_method,
            "free": s.att_late_free,
            "every_n": s.att_late_every_n,
            "leftover": s.att_late_leftover,
            "amount": str(s.att_late_amount),
        }
    return {
        "day": {
            "basis": s.att_day_basis,
            "divisor": s.att_day_divisor,
            "fixed": s.att_day_divisor_fixed,
        },
        "late": late,
        "half_day": s.att_half_day_enabled,
        "absence": s.att_absence_enabled,
        "pf_after": s.att_pf_after_deductions,
        "gratuity": s.att_gratuity_reduce,
    }


def carried_in(
    rules: dict[str, Any], year: int, month: int, employee_ids: Iterable[Any]
) -> dict[Any, int]:
    """Lates carried from the month before, read from the finalized run of that month."""
    late = rules.get("late")
    if not late or late.get("method") != "every_n" or late.get("leftover") != "carry":
        return {}
    prev_year, prev_month = (year - 1, 12) if month == 1 else (year, month - 1)
    found: dict[Any, int] = {}
    rows = RunLine.objects.filter(
        run__period__year=prev_year,
        run__period__month=prev_month,
        run__status=PayrollRun.Status.FINALIZED,
        employee_id__in=list(employee_ids),
    ).values_list("employee_id", "statutory")
    for employee_id, memory in rows:
        left = int(((memory or {}).get("attendance") or {}).get("late_carry") or 0)
        if left:
            found[employee_id] = left
    return found


def absence_days(employee_ids: Iterable[Any]) -> dict[Any, int]:
    """Unapproved absence days in finalized runs, per employee, whole days (half up)."""
    totals: dict[Any, Decimal] = {}
    rows = RunLine.objects.filter(
        run__status=PayrollRun.Status.FINALIZED,
        employee_id__in=list(employee_ids),
        statutory__has_key="attendance",
    ).values_list("employee_id", "statutory")
    for employee_id, memory in rows:
        days = Decimal(str(((memory or {}).get("attendance") or {}).get("absent_unapproved") or 0))
        if days:
            totals[employee_id] = totals.get(employee_id, Decimal(0)) + days
    return {k: int(v.to_integral_value(ROUND_HALF_UP)) for k, v in totals.items()}


def shifted_start(joined_on: dt.date | None, days: int) -> dt.date | None:
    """The joining date moved forward by the days of unapproved absence (gratuity service)."""
    if joined_on is None or days <= 0:
        return joined_on
    return joined_on + dt.timedelta(days=days)
