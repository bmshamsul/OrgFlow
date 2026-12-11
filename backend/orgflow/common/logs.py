"""Structured JSON logging with request IDs and secret redaction (coding-standards.md 7).

``RedactionFilter`` masks values of sensitive keys (password, token, secret, authorization, cookie,
API key, session, CSRF, salary, bank, national ID) in the message, the arguments and extra fields,
and masks ``Bearer`` tokens and ``key=value`` pairs inside text. Only primitive extra fields are
emitted, so request objects (which carry query strings and headers) are never serialized.
"""

import json
import logging
import re
import traceback
from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Any

from orgflow.common.request_context import current_request_id

REDACTED = "[REDACTED]"
SENSITIVE_KEY = re.compile(
    r"pass(word|wd|phrase)?|secret|token|authori[sz]ation|cookie|api[_-]?key|session|csrf|"
    r"salary|bank|national[_-]?id",
    re.IGNORECASE,
)
_BEARER = re.compile(r"(?i)\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]+")
_PAIR = re.compile(
    r"(?i)\b([A-Za-z0-9_-]*(?:pass(?:word|wd)?|secret|token|api[_-]?key|session|csrf)[A-Za-z0-9_-]*)"
    r"(\s*[=:]\s*)(\"[^\"]*\"|'[^']*'|[^\s,;&]+)"
)
_STANDARD_ATTRS = frozenset(vars(logging.LogRecord("", 0, "", 0, "", None, None))) | {
    "message",
    "asctime",
    "request_id",
}


def redact_text(text: str) -> str:
    text = _BEARER.sub(lambda m: f"{m.group(1)} {REDACTED}", text)
    return _PAIR.sub(lambda m: f"{m.group(1)}{m.group(2)}{REDACTED}", text)


def redact(value: Any, key: str | None = None) -> Any:
    if key is not None and SENSITIVE_KEY.search(key):
        return REDACTED
    if isinstance(value, Mapping):
        return {k: redact(v, str(k)) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return type(value)(redact(v) for v in value)
    if isinstance(value, str):
        return redact_text(value)
    return value


class RedactionFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        if record.args:
            args = record.args
            record.args = (
                redact(dict(args)) if isinstance(args, Mapping) else tuple(redact(a) for a in args)
            )
        record.msg = redact_text(str(record.msg))
        for name, value in list(vars(record).items()):
            if name not in _STANDARD_ATTRS:
                setattr(record, name, redact(value, name))
        return True


class RequestIdFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = current_request_id()
        return True


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, Any] = {
            "time": datetime.fromtimestamp(record.created, UTC).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "logger": record.name,
            "message": redact_text(record.getMessage()),
            "request_id": getattr(record, "request_id", None),
        }
        for name, value in vars(record).items():
            if name not in _STANDARD_ATTRS and isinstance(
                value, (str, int, float, bool, type(None))
            ):
                entry[name] = value
        if record.exc_info:
            entry["exception"] = redact_text("".join(traceback.format_exception(*record.exc_info)))
        return json.dumps(entry, default=str)
