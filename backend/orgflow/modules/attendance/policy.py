"""The attendance rules: when an arrival is late or very late, when a departure is early, and how
long a person may explain.

The company default lives in ``AttendanceSettings``; a shift may override any of it through
``Shift.policy`` (a dict with only the keys that differ). ``resolve`` merges the two.

    on time        arrival up to start + grace
    late           after grace, up to start + very_late (``late_limit`` ends the band that is
                   only shown to people; it changes nothing else)
    very late      after start + very_late
    early leave    check-out earlier than end - early_leave
"""

import calendar
import datetime as dt
from collections.abc import Mapping
from dataclasses import asdict, dataclass
from typing import Any

from orgflow.common.errors import ValidationFailed
from orgflow.modules.attendance import timeutil

MODE_NEXT_MONTH = "next_month_end"
MODE_DAYS = "days"
MODES = (MODE_NEXT_MONTH, MODE_DAYS)
MAX_MINUTES = 240

# The keys a shift may override, with their type.
KEYS: dict[str, str] = {
    "grace_minutes": "minutes",
    "late_limit_minutes": "minutes",
    "very_late_minutes": "minutes",
    "early_leave_minutes": "minutes",
    "explanation_deadline_mode": "mode",
    "explanation_deadline_days": "days",
    "explain_very_late": "bool",
    "explain_early_leave": "bool",
}


@dataclass(frozen=True)
class Policy:
    grace_minutes: int = 10
    late_limit_minutes: int = 30
    very_late_minutes: int = 60
    early_leave_minutes: int = 30
    explanation_deadline_mode: str = MODE_NEXT_MONTH
    explanation_deadline_days: int = 30
    explain_very_late: bool = True
    explain_early_leave: bool = True

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)

    def deadline(self, day: dt.date) -> dt.date:
        """The last day an explanation of ``day`` may be sent."""
        if self.explanation_deadline_mode == MODE_DAYS:
            return day + dt.timedelta(days=self.explanation_deadline_days)
        year = day.year + (day.month == 12)
        month = day.month % 12 + 1
        return dt.date(year, month, calendar.monthrange(year, month)[1])


def _bad(field: str, message: str) -> ValidationFailed:
    return ValidationFailed(details=[timeutil.error(field, "INVALID", message)])


def _check_value(key: str, value: Any) -> Any:
    kind = KEYS[key]
    if kind == "bool":
        if not isinstance(value, bool):
            raise _bad(key, "Use true or false.")
        return value
    if kind == "mode":
        if value not in MODES:
            raise _bad(key, "Choose the end of next month or a number of days.")
        return value
    low, high = (1, 366) if kind == "days" else (0, MAX_MINUTES)
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise _bad(key, f"Use a whole number from {low} to {high}.")
    return value


def check_order(policy: Policy, *, field: str = "grace_minutes") -> None:
    if not (
        policy.grace_minutes <= policy.late_limit_minutes <= policy.very_late_minutes <= MAX_MINUTES
    ):
        raise _bad(
            field,
            "Grace, the end of the late band and very late must grow in that order, "
            f"up to {MAX_MINUTES} minutes.",
        )


def clean_overrides(data: Mapping[str, Any]) -> dict[str, Any]:
    """The overrides of a shift: only known keys with valid values (``None`` drops a key)."""
    unknown = sorted(set(data) - set(KEYS))
    if unknown:
        raise ValidationFailed(
            details=[timeutil.error(unknown[0], "UNKNOWN", "This rule does not exist.")]
        )
    return {k: _check_value(k, v) for k, v in data.items() if v is not None}


def from_settings(settings: Any) -> Policy:
    return Policy(**{key: getattr(settings, key) for key in KEYS})


def resolve(shift: Any, settings: Any) -> Policy:
    """The rules that apply to ``shift`` (or the company default when it has none)."""
    base = from_settings(settings)
    overrides = getattr(shift, "policy", None) if shift is not None else None
    if not overrides:
        return base
    merged = {**base.as_dict(), **{k: v for k, v in overrides.items() if k in KEYS}}
    return Policy(**merged)


def validated(base: Policy, overrides: Mapping[str, Any]) -> Policy:
    """``base`` with ``overrides`` applied, checked as a whole."""
    result = Policy(**{**base.as_dict(), **overrides})
    check_order(result)
    return result
