"""Small input parsers shared by the Phase 7 services (announcements, messaging, documents,
calendar). No business logic: each returns a clean value or raises ``ValidationFailed`` with one
detail naming the field."""

import datetime as dt
import re
import uuid
from collections.abc import Collection, Mapping
from typing import Any

from orgflow.common.errors import ValidationFailed

_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def fail(field_name: str, code: str, message: str) -> ValidationFailed:
    return ValidationFailed(details=[{"field": field_name, "code": code, "message": message}])


def line(
    data: Mapping[str, Any], name: str, *, limit: int, required: bool = False, label: str = ""
) -> str:
    """A single-line text: trimmed, no control characters or line breaks."""
    raw = data.get(name)
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        if required:
            raise fail(name, "REQUIRED", f"{label or 'This field'} is required.")
        return ""
    if not isinstance(raw, str):
        raise fail(name, "INVALID", "Enter text.")
    found = raw.strip()
    if _CONTROL.search(found) or "\n" in found or "\r" in found or "\t" in found:
        raise fail(name, "INVALID", "Use plain text on one line.")
    if len(found) > limit:
        raise fail(name, "TOO_LONG", f"Use at most {limit} characters.")
    return found


def block(
    data: Mapping[str, Any], name: str, *, limit: int, required: bool = False, label: str = ""
) -> str:
    """Multi-line plain text: line breaks and tabs are kept (as ``\\n``), other control
    characters are refused. Nothing here is HTML: clients draw it as text."""
    raw = data.get(name)
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        if required:
            raise fail(name, "REQUIRED", f"{label or 'This field'} is required.")
        return ""
    if not isinstance(raw, str):
        raise fail(name, "INVALID", "Enter text.")
    found = raw.replace("\r\n", "\n").replace("\r", "\n").strip()
    if _CONTROL.search(found):
        raise fail(name, "INVALID", "This text contains characters that are not allowed.")
    if len(found) > limit:
        raise fail(name, "TOO_LONG", f"Use at most {limit} characters.")
    return found


def flag(data: Mapping[str, Any], name: str, default: bool) -> bool:
    if name not in data:
        return default
    if not isinstance(data[name], bool):
        raise fail(name, "INVALID", "Must be true or false.")
    return bool(data[name])


def choice(data: Mapping[str, Any], name: str, allowed: Collection[str], default: str = "") -> str:
    raw = data.get(name, default)
    if raw in (None, ""):
        raw = default
    if raw not in allowed:
        raise fail(name, "INVALID", "Choose one of: " + ", ".join(sorted(allowed)) + ".")
    return str(raw)


def uuid_of(raw: Any, name: str) -> uuid.UUID:
    try:
        return uuid.UUID(str(raw))
    except (ValueError, TypeError, AttributeError):
        raise fail(name, "INVALID", "This is not a valid identifier.") from None


def moment(raw: Any, name: str, *, required: bool = False) -> dt.datetime | None:
    """An ISO 8601 date and time with an offset (``Z`` accepted); returned in UTC."""
    if raw in (None, ""):
        if required:
            raise fail(name, "REQUIRED", "This field is required.")
        return None
    if not isinstance(raw, str):
        raise fail(name, "INVALID", "Use a date and time such as 2031-03-03T09:00:00+06:00.")
    try:
        found = dt.datetime.fromisoformat(raw.strip().replace("Z", "+00:00"))
    except ValueError:
        raise fail(
            name, "INVALID", "Use a date and time such as 2031-03-03T09:00:00+06:00."
        ) from None
    if found.tzinfo is None:
        raise fail(name, "INVALID", "Include the time zone, for example +06:00 or Z.")
    return found.astimezone(dt.UTC)


def day(raw: Any, name: str, *, required: bool = False) -> dt.date | None:
    if raw in (None, ""):
        if required:
            raise fail(name, "REQUIRED", "This field is required.")
        return None
    try:
        return dt.date.fromisoformat(str(raw))
    except ValueError:
        raise fail(name, "INVALID", "Use the format YYYY-MM-DD.") from None


def integer(
    raw: Any, name: str, *, minimum: int = 0, maximum: int = 10**9, required: bool = False
) -> int | None:
    if raw in (None, ""):
        if required:
            raise fail(name, "REQUIRED", "This field is required.")
        return None
    if isinstance(raw, bool) or not isinstance(raw, int):
        raise fail(name, "INVALID", "Enter a whole number.")
    if raw < minimum or raw > maximum:
        raise fail(name, "INVALID", f"Use a number from {minimum} to {maximum}.")
    return raw
