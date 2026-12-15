"""What each HR field type accepts. ``normalize`` turns a submitted value into the stored JSON
value or raises ``FieldProblem``; an empty value (None, "", an empty list) clears the field.

Limits are simple numbers (length, minimum, maximum). Free-form patterns are not allowed: a pattern
written by an administrator could stall the server (regular-expression denial of service).
"""

import datetime as dt
import re
import uuid
from decimal import Decimal, InvalidOperation
from typing import Any
from urllib.parse import urlsplit

from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email

from orgflow.common.phone import PHONE_MESSAGE, normalize_phone
from orgflow.modules.organization.interface import country_codes

TYPES: dict[str, dict[str, Any]] = {
    "text": {"label": "Short text", "limits": ("min_length", "max_length")},
    "long_text": {"label": "Long text", "limits": ("min_length", "max_length")},
    "number": {"label": "Whole number", "limits": ("min", "max")},
    "decimal": {"label": "Decimal number", "limits": ("min", "max")},
    "date": {"label": "Date", "limits": ()},
    "yes_no": {"label": "Yes or no", "limits": ()},
    "single_choice": {"label": "One choice", "limits": (), "options": True},
    "multi_choice": {"label": "Several choices", "limits": (), "options": True},
    "email": {"label": "Email address", "limits": ()},
    "phone": {"label": "Phone number", "limits": ()},
    "url": {"label": "Web address", "limits": ()},
    "country": {"label": "Country", "limits": ()},
    "file": {"label": "File", "limits": ()},
}
TEXT_MAX = {"text": 500, "long_text": 5000}
TEXT_DEFAULT_MAX = {"text": 200, "long_text": 2000}
LIMIT_BOUND = Decimal("1000000000000")
OPTION_VALUE = re.compile(r"[a-z0-9][a-z0-9_]{0,39}")
MAX_OPTIONS = 100
MAX_CHOICES_SELECTED = MAX_OPTIONS


class FieldProblem(Exception):  # noqa: N818 (a value problem, not a program error)
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def is_empty(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, str):
        return not value.strip()
    return isinstance(value, (list, tuple)) and not value


def active_option_values(options: list[dict[str, Any]]) -> set[str]:
    return {o["value"] for o in options if not o.get("retired")}


def _text(field_type: str, limits: dict[str, Any], raw: Any) -> str:
    if not isinstance(raw, str):
        raise FieldProblem("INVALID", "Enter text.")
    text = raw.strip()
    longest = int(limits.get("max_length", TEXT_DEFAULT_MAX[field_type]))
    if len(text) > longest:
        raise FieldProblem("TOO_LONG", f"Use at most {longest} characters.")
    shortest = int(limits.get("min_length", 0))
    if len(text) < shortest:
        raise FieldProblem("TOO_SHORT", f"Use at least {shortest} characters.")
    return text


def _decimal(raw: Any, *, whole: bool) -> Decimal:
    if isinstance(raw, bool) or not isinstance(raw, (int, float, str, Decimal)):
        raise FieldProblem("INVALID", "Enter a number.")
    try:
        number = Decimal(str(raw).strip())
    except InvalidOperation:
        raise FieldProblem("INVALID", "Enter a number.") from None
    if not number.is_finite() or abs(number) >= LIMIT_BOUND:
        raise FieldProblem("INVALID", "Enter a number.")
    if whole and number != number.to_integral_value():
        raise FieldProblem("INVALID", "Enter a whole number.")
    if not whole and -number.as_tuple().exponent > 6:  # type: ignore[operator]
        raise FieldProblem("INVALID", "Use at most six decimals.")
    return number


def _number(limits: dict[str, Any], raw: Any, *, whole: bool) -> int | str:
    number = _decimal(raw, whole=whole)
    if "min" in limits and number < Decimal(str(limits["min"])):
        raise FieldProblem("TOO_SMALL", f"Use {limits['min']} or more.")
    if "max" in limits and number > Decimal(str(limits["max"])):
        raise FieldProblem("TOO_LARGE", f"Use {limits['max']} or less.")
    if whole:
        return int(number)
    text = f"{number.normalize():f}"
    return text


def _date(raw: Any) -> str:
    if not isinstance(raw, str):
        raise FieldProblem("INVALID", "Use the format YYYY-MM-DD.")
    try:
        return dt.date.fromisoformat(raw.strip()).isoformat()
    except ValueError:
        raise FieldProblem("INVALID", "Use a real date in the format YYYY-MM-DD.") from None


def _choice(options: list[dict[str, Any]], raw: Any, current: Any) -> str:
    if not isinstance(raw, str):
        raise FieldProblem("INVALID", "Choose one of the options.")
    value = raw.strip()
    # The value the employee already has stays valid after its option is retired.
    if value in active_option_values(options) or (value == current and value in _all(options)):
        return value
    raise FieldProblem("INVALID_CHOICE", "Choose one of the options.")


def _all(options: list[dict[str, Any]]) -> set[str]:
    return {o["value"] for o in options}


def _url(raw: Any) -> str:
    if not isinstance(raw, str):
        raise FieldProblem("INVALID", "Enter a web address starting with https://.")
    text = raw.strip()
    parts = urlsplit(text)
    if len(text) > 500 or parts.scheme not in ("http", "https") or not parts.hostname:
        raise FieldProblem("INVALID", "Enter a web address starting with http:// or https://.")
    return text


def normalize(
    field_type: str,
    raw: Any,
    *,
    options: list[dict[str, Any]] | None = None,
    limits: dict[str, Any] | None = None,
    current: Any = None,
) -> Any:
    """The stored value for ``raw``, ``None`` when it clears the field."""
    if is_empty(raw):
        return None
    limits = limits or {}
    options = options or []
    if field_type in ("text", "long_text"):
        return _text(field_type, limits, raw)
    if field_type == "number":
        return _number(limits, raw, whole=True)
    if field_type == "decimal":
        return _number(limits, raw, whole=False)
    if field_type == "date":
        return _date(raw)
    if field_type == "yes_no":
        if not isinstance(raw, bool):
            raise FieldProblem("INVALID", "Answer yes or no.")
        return raw
    if field_type == "single_choice":
        return _choice(options, raw, current)
    if field_type == "multi_choice":
        if not isinstance(raw, list) or len(raw) > MAX_CHOICES_SELECTED:
            raise FieldProblem("INVALID", "Choose from the options.")
        kept = set(current) if isinstance(current, list) else set()
        picked: list[str] = []
        for item in raw:
            one = _choice(options, item, item if isinstance(item, str) and item in kept else None)
            if one not in picked:
                picked.append(one)
        return picked
    if field_type == "email":
        if not isinstance(raw, str):
            raise FieldProblem("INVALID", "Enter a valid email address.")
        text = raw.strip()
        try:
            validate_email(text)
        except DjangoValidationError:
            raise FieldProblem("INVALID", "Enter a valid email address.") from None
        if len(text) > 254:
            raise FieldProblem("TOO_LONG", "Use at most 254 characters.")
        return text
    if field_type == "phone":
        phone = normalize_phone(raw) if isinstance(raw, str) else None
        if not phone:
            raise FieldProblem("INVALID", PHONE_MESSAGE)
        return phone
    if field_type == "url":
        return _url(raw)
    if field_type == "country":
        code = raw.strip().upper() if isinstance(raw, str) else ""
        if code not in country_codes():
            raise FieldProblem("INVALID", "Choose a country from the list.")
        return code
    if field_type == "file":
        try:
            return str(uuid.UUID(str(raw)))
        except ValueError:
            raise FieldProblem("INVALID", "The file was not found.") from None
    raise FieldProblem("INVALID", "Unknown field type.")


def clean_limits(field_type: str, raw: Any) -> dict[str, Any]:
    """The validated ``validation`` object of a field definition (unknown keys are refused)."""
    if raw in (None, {}):
        return {}
    if not isinstance(raw, dict):
        raise FieldProblem("INVALID", "Limits must be an object.")
    allowed = TYPES[field_type]["limits"]
    unknown = sorted(set(raw) - set(allowed))
    if unknown:
        raise FieldProblem("INVALID", f"Not available for this type: {', '.join(unknown)}.")
    clean: dict[str, Any] = {}
    for key, value in raw.items():
        if value is None or value == "":
            continue
        if key in ("min_length", "max_length"):
            if isinstance(value, bool) or not isinstance(value, int) or value < 0:
                raise FieldProblem("INVALID", f"{key} must be a whole number.")
            if value > TEXT_MAX[field_type]:
                raise FieldProblem("INVALID", f"{key} is at most {TEXT_MAX[field_type]}.")
            clean[key] = value
        else:
            number = _decimal(value, whole=field_type == "number")
            clean[key] = int(number) if field_type == "number" else f"{number.normalize():f}"
    low, high = clean.get("min_length"), clean.get("max_length")
    if low is not None and high is not None and low > high:
        raise FieldProblem("INVALID", "The minimum length is above the maximum.")
    if (
        "min" in clean
        and "max" in clean
        and Decimal(str(clean["min"])) > Decimal(str(clean["max"]))
    ):
        raise FieldProblem("INVALID", "The minimum is above the maximum.")
    return clean


def clean_option_list(raw: Any) -> list[dict[str, Any]]:
    """Validate a submitted option list: ``[{"value", "label", "retired"?}]``."""
    if not isinstance(raw, list) or not raw:
        raise FieldProblem("REQUIRED", "Give at least one option.")
    if len(raw) > MAX_OPTIONS:
        raise FieldProblem("INVALID", f"Use at most {MAX_OPTIONS} options.")
    seen: set[str] = set()
    labels: set[str] = set()
    clean: list[dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, dict):
            raise FieldProblem("INVALID", "Each option needs a value and a label.")
        value, label = item.get("value"), item.get("label")
        retired = item.get("retired", False)
        if not isinstance(value, str) or not OPTION_VALUE.fullmatch(value):
            raise FieldProblem(
                "INVALID", "An option value uses lowercase letters, digits and underscores."
            )
        if not isinstance(label, str) or not label.strip() or len(label.strip()) > 100:
            raise FieldProblem("INVALID", "Give each option a label of up to 100 characters.")
        if not isinstance(retired, bool):
            raise FieldProblem("INVALID", "retired must be true or false.")
        if value in seen or label.strip().lower() in labels:
            raise FieldProblem("DUPLICATE", "Option values and labels must be different.")
        seen.add(value)
        labels.add(label.strip().lower())
        clean.append({"value": value, "label": label.strip(), "retired": retired})
    if all(o["retired"] for o in clean):
        raise FieldProblem("INVALID", "At least one option must stay available.")
    return clean
