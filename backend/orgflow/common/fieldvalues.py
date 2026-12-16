"""Small configurable form fields shared by Requisitions and Forms (no business logic).

A *definition* is a JSON object ``{key, label, type, required, help, options, retired}``. A module
stores a list of them on its own record (a requisition type, a form) and validates submitted
``values`` against it with ``validate_values``. Limits are fixed (no administrator-written
patterns, so no regular-expression denial of service).

Rules that protect old records (BR-05): once a definition is in use, a field keeps its key and its
type, is retired instead of removed, and a choice is retired instead of removed. A retired field or
choice stays readable in old records and can no longer be picked.
"""

import datetime as dt
import re
import uuid
from collections.abc import Collection, Mapping, Sequence
from decimal import Decimal, InvalidOperation
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email

from orgflow.common.errors import ValidationFailed
from orgflow.common.phone import PHONE_MESSAGE, normalize_phone

ALL_TYPES: dict[str, str] = {
    "text": "Short text",
    "long_text": "Long text",
    "number": "Whole number",
    "decimal": "Decimal number",
    "date": "Date",
    "yes_no": "Yes or no",
    "single_choice": "One choice",
    "multi_choice": "Several choices",
    "email": "Email address",
    "phone": "Phone number",
    "file": "File",
}
CHOICE_TYPES = ("single_choice", "multi_choice")
KEY = re.compile(r"[a-z][a-z0-9_]{1,39}")
OPTION_VALUE = re.compile(r"[a-z0-9][a-z0-9_]{0,39}")
MAX_FIELDS = 40
MAX_OPTIONS = 100
TEXT_MAX = {"text": 200, "long_text": 2000}
NUMBER_BOUND = Decimal("1000000000000")


def _problem(field: str, code: str, message: str) -> dict[str, Any]:
    return {"field": field, "code": code, "message": message}


def slug(text: str) -> str:
    """A stable option value from its label (lowercase, underscores)."""
    value = re.sub(r"[^a-z0-9]+", "_", text.strip().lower()).strip("_")
    return value[:40] or "option"


def _clean_options(
    raw: Any, where: str, errors: list[dict[str, Any]], previous: Sequence[Mapping[str, Any]]
) -> list[dict[str, Any]]:
    if not isinstance(raw, list) or not raw:
        errors.append(_problem(where, "REQUIRED", "Add at least one choice."))
        return []
    if len(raw) > MAX_OPTIONS:
        errors.append(_problem(where, "TOO_MANY", f"Use at most {MAX_OPTIONS} choices."))
        return []
    clean: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, Mapping):
            errors.append(_problem(where, "INVALID", "Each choice needs a label."))
            continue
        label = item.get("label")
        if not isinstance(label, str) or not label.strip() or len(label.strip()) > 100:
            errors.append(_problem(where, "INVALID", "Each choice needs a label of up to 100."))
            continue
        value = item.get("value")
        if value in (None, ""):
            value = slug(label)
        if not isinstance(value, str) or not OPTION_VALUE.fullmatch(value):
            errors.append(_problem(where, "INVALID", "A choice value uses a-z, 0-9 and _."))
            continue
        if value in seen:
            errors.append(_problem(where, "DUPLICATE", f"The choice {label.strip()!r} is twice."))
            continue
        seen.add(value)
        retired = item.get("retired", False)
        if not isinstance(retired, bool):
            errors.append(_problem(where, "INVALID", "retired must be true or false."))
            continue
        clean.append({"value": value, "label": label.strip(), "retired": retired})
    return clean


def clean_definitions(
    raw: Any,
    *,
    allowed: Collection[str],
    existing: Sequence[Mapping[str, Any]] = (),
    in_use: bool = False,
    where: str = "fields",
) -> list[dict[str, Any]]:
    """The validated definition list. ``existing`` and ``in_use`` apply the protection rules."""
    errors: list[dict[str, Any]] = []
    if not isinstance(raw, list):
        raise ValidationFailed(details=[_problem(where, "INVALID", "fields must be a list.")])
    if len(raw) > MAX_FIELDS:
        raise ValidationFailed(
            details=[_problem(where, "TOO_MANY", f"Use at most {MAX_FIELDS} fields.")]
        )
    before = {d["key"]: d for d in existing}
    clean: list[dict[str, Any]] = []
    seen: set[str] = set()
    for index, item in enumerate(raw):
        at = f"{where}[{index}]"
        if not isinstance(item, Mapping):
            errors.append(_problem(at, "INVALID", "A field must be an object."))
            continue
        label = item.get("label")
        if not isinstance(label, str) or not label.strip() or len(label.strip()) > 100:
            errors.append(_problem(at, "INVALID", "A field needs a label of up to 100."))
            continue
        key = item.get("key") or slug(label)
        if not isinstance(key, str) or not KEY.fullmatch(key):
            errors.append(_problem(at, "INVALID", "A field key uses a-z, 0-9 and _ (2 to 40)."))
            continue
        if key in seen:
            errors.append(_problem(at, "DUPLICATE", f"The field key {key!r} is used twice."))
            continue
        seen.add(key)
        kind = item.get("type")
        if kind not in allowed:
            errors.append(_problem(at, "INVALID", "Choose a field type from the list."))
            continue
        flags: dict[str, bool] = {}
        for name in ("required", "retired"):
            value = item.get(name, False)
            if not isinstance(value, bool):
                errors.append(_problem(at, "INVALID", f"{name} must be true or false."))
            flags[name] = bool(value)
        help_text = item.get("help", "")
        if not isinstance(help_text, str) or len(help_text) > 300:
            errors.append(_problem(at, "INVALID", "Help text is up to 300 characters."))
            help_text = ""
        old = before.get(key)
        options: list[dict[str, Any]] = []
        if kind in CHOICE_TYPES:
            options = _clean_options(item.get("options"), at, errors, old["options"] if old else [])
        clean.append(
            {
                "key": key,
                "label": label.strip(),
                "type": kind,
                "required": flags["required"],
                "help": help_text.strip(),
                "options": options,
                "retired": flags["retired"],
            }
        )
    if errors:
        raise ValidationFailed(details=errors)
    if in_use:
        by_key = {d["key"]: d for d in clean}
        for key, old in before.items():
            now = by_key.get(key)
            if now is None:
                errors.append(
                    _problem(
                        where, "IN_USE", f"{old['label']!r} has answers: retire it, not remove."
                    )
                )
                continue
            if now["type"] != old["type"]:
                errors.append(
                    _problem(where, "IN_USE", f"The type of {old['label']!r} cannot change.")
                )
            kept = {o["value"] for o in now["options"]}
            for option in old["options"]:
                if option["value"] not in kept:
                    errors.append(
                        _problem(
                            where,
                            "IN_USE",
                            f"The choice {option['label']!r} has answers: retire it, not remove.",
                        )
                    )
        if errors:
            raise ValidationFailed(details=errors)
    return clean


# --- values -----------------------------------------------------------------------------------


class _Bad(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def _is_empty(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, str):
        return not value.strip()
    return isinstance(value, list) and not value


def _number(raw: Any, *, whole: bool) -> int | str:
    if isinstance(raw, bool) or not isinstance(raw, (int, float, str, Decimal)):
        raise _Bad("INVALID", "Enter a number.")
    try:
        number = Decimal(str(raw).strip())
    except InvalidOperation:
        raise _Bad("INVALID", "Enter a number.") from None
    if not number.is_finite() or abs(number) >= NUMBER_BOUND:
        raise _Bad("INVALID", "Enter a number.")
    if whole:
        if number != number.to_integral_value():
            raise _Bad("INVALID", "Enter a whole number.")
        return int(number)
    exponent = number.as_tuple().exponent
    if isinstance(exponent, int) and -exponent > 6:
        raise _Bad("INVALID", "Use at most six decimals.")
    return f"{number.normalize():f}"


def _pick(raw: Any, options: Sequence[Mapping[str, Any]], kept: Any) -> str:
    if not isinstance(raw, str):
        raise _Bad("INVALID_CHOICE", "Choose one of the options.")
    value = raw.strip()
    active = {o["value"] for o in options if not o.get("retired")}
    every = {o["value"] for o in options}
    # An answer already stored stays valid after its choice is retired.
    if value in active or (value in every and value == kept):
        return value
    raise _Bad("INVALID_CHOICE", "Choose one of the options.")


def _normalize(definition: Mapping[str, Any], raw: Any, current: Any) -> Any:
    kind = definition["type"]
    if kind in TEXT_MAX:
        if not isinstance(raw, str):
            raise _Bad("INVALID", "Enter text.")
        text = raw.strip()
        if len(text) > TEXT_MAX[kind]:
            raise _Bad("TOO_LONG", f"Use at most {TEXT_MAX[kind]} characters.")
        return text
    if kind == "number":
        return _number(raw, whole=True)
    if kind == "decimal":
        return _number(raw, whole=False)
    if kind == "date":
        if not isinstance(raw, str):
            raise _Bad("INVALID", "Use the format YYYY-MM-DD.")
        try:
            return dt.date.fromisoformat(raw.strip()).isoformat()
        except ValueError:
            raise _Bad("INVALID", "Use a real date in the format YYYY-MM-DD.") from None
    if kind == "yes_no":
        if not isinstance(raw, bool):
            raise _Bad("INVALID", "Answer yes or no.")
        return raw
    if kind == "single_choice":
        return _pick(raw, definition["options"], current)
    if kind == "multi_choice":
        if not isinstance(raw, list) or len(raw) > MAX_OPTIONS:
            raise _Bad("INVALID", "Choose from the options.")
        kept = set(current) if isinstance(current, list) else set()
        picked: list[str] = []
        for item in raw:
            one = _pick(item, definition["options"], item if item in kept else None)
            if one not in picked:
                picked.append(one)
        return picked
    if kind == "email":
        text = raw.strip() if isinstance(raw, str) else ""
        try:
            validate_email(text)
        except DjangoValidationError:
            raise _Bad("INVALID", "Enter a valid email address.") from None
        if len(text) > 254:
            raise _Bad("TOO_LONG", "Use at most 254 characters.")
        return text
    if kind == "phone":
        phone = normalize_phone(raw) if isinstance(raw, str) else None
        if not phone:
            raise _Bad("INVALID", PHONE_MESSAGE)
        return phone
    if kind == "file":
        try:
            return str(uuid.UUID(str(raw)))
        except ValueError:
            raise _Bad("INVALID", "Attach a file.") from None
    raise _Bad("INVALID", "Unsupported field.")  # pragma: no cover (definitions are validated)


def validate_values(
    definitions: Sequence[Mapping[str, Any]],
    values: Any,
    *,
    current: Mapping[str, Any] | None = None,
    require: bool = True,
) -> dict[str, Any]:
    """The stored values for ``values``. Empty answers are dropped. ``require`` enforces the
    required flags (a draft is saved without it). Every problem is reported at once."""
    if values is None:
        values = {}
    if not isinstance(values, Mapping):
        raise ValidationFailed(details=[_problem("values", "INVALID", "values must be an object.")])
    current = current or {}
    errors: list[dict[str, Any]] = []
    known = {d["key"]: d for d in definitions}
    for key in values:
        if key not in known:
            errors.append(_problem(f"values.{key}", "UNKNOWN_FIELD", "This field does not exist."))
        elif known[key].get("retired") and values[key] != current.get(key):
            errors.append(_problem(f"values.{key}", "RETIRED", "This field is no longer used."))
    clean: dict[str, Any] = {}
    for definition in definitions:
        key = definition["key"]
        if definition.get("retired"):
            if key in current:
                clean[key] = current[key]
            continue
        where = f"values.{key}"
        raw = values.get(key)
        if _is_empty(raw):
            if require and definition["required"]:
                errors.append(_problem(where, "REQUIRED", "This field is required."))
            continue
        try:
            clean[key] = _normalize(definition, raw, current.get(key))
        except _Bad as bad:
            errors.append(_problem(where, bad.code, bad.message))
    if errors:
        raise ValidationFailed(details=errors)
    return clean


def label_of(definition: Mapping[str, Any], value: Any) -> str:
    """A readable text for a stored value (choice labels, yes/no); used in summaries and CSV."""
    if value is None:
        return ""
    kind = definition["type"]
    if kind in CHOICE_TYPES:
        names = {o["value"]: o["label"] for o in definition["options"]}
        if isinstance(value, list):
            return ", ".join(str(names.get(v, v)) for v in value)
        return str(names.get(value, value))
    if kind == "yes_no":
        return "Yes" if value else "No"
    return str(value)
