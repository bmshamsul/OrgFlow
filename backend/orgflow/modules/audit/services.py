"""``record``: write one audit entry in the caller's transaction (BR-95 to BR-97).

The entry stores only changed fields. Sensitive fields (named by the caller, or matching the secret
pattern) are recorded as changed with masked values and never with their content. Long values and
very large changes are truncated with explicit markers. Request ID and client IP come from the
request context.
"""

import datetime as dt
import decimal
import re
import uuid
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Any

from orgflow.common.errors import ValidationFailed
from orgflow.common.request_context import current_client_ip, current_request_id
from orgflow.modules.audit.actions import ACTION_CODE
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules.interface import Consumer, check_consumer

MASKED = "***"
TRUNCATED_SUFFIX = "…[truncated]"
MAX_VALUE_LENGTH = 500
MAX_FIELDS = 100
MAX_CONTEXT_KEYS = 50
# Values of these keys are never stored, even if the caller forgot to list them as sensitive.
ALWAYS_MASKED = re.compile(
    r"pass(word|wd|phrase)?|secret|token|api[_-]?key|otp|salary|bank|national[_-]?id|iban",
    re.IGNORECASE,
)
# Flags and timestamps such as ``must_change_password`` or ``password_changed_at`` hold no secret,
# so the name pattern does not mask them (a caller can still list them in ``sensitive_fields``).
_NOT_SECRET = re.compile(r"^(is|has|must)_|_(at|on|count)$")
_FIELD_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_.]{0,99}")


@dataclass(frozen=True)
class Actor:
    """Who performed the action: a user (P1-E onward) or the system (commands, jobs)."""

    user_id: uuid.UUID | None = None

    @property
    def type(self) -> str:
        return AuditEntry.ActorType.USER if self.user_id else AuditEntry.ActorType.SYSTEM


SYSTEM_ACTOR = Actor()


def _plain(value: Any) -> Any:
    """Convert to a JSON-safe, comparable value; long strings are truncated."""
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, (uuid.UUID, decimal.Decimal)):
        value = str(value)
    elif isinstance(value, (dt.datetime, dt.date, dt.time)):
        value = value.isoformat()
    elif isinstance(value, Mapping):
        return {str(k): _plain(v) for k, v in value.items()}
    elif isinstance(value, (list, tuple, set, frozenset)):
        items = sorted(value, key=str) if isinstance(value, (set, frozenset)) else value
        return [_plain(v) for v in items]
    else:
        value = str(value)
    if len(value) > MAX_VALUE_LENGTH:
        return value[:MAX_VALUE_LENGTH] + TRUNCATED_SUFFIX
    return value


def _is_masked(name: str, sensitive: frozenset[str]) -> bool:
    if name in sensitive:
        return True
    return bool(ALWAYS_MASKED.search(name)) and not _NOT_SECRET.search(name)


def compute_changes(
    before: Mapping[str, Any] | None,
    after: Mapping[str, Any] | None,
    sensitive_fields: Iterable[str] = (),
) -> dict[str, Any]:
    """Changed fields as ``{field: {"old": x, "new": y}}``; masked fields as
    ``{"old": "***", "new": "***", "masked": true}``. More than ``MAX_FIELDS`` changed fields keeps
    the first ones in name order and adds ``"_truncated": {"omitted_fields": n}``."""
    sensitive = frozenset(sensitive_fields)
    old, new = dict(before or {}), dict(after or {})
    changed: dict[str, Any] = {}
    for name in sorted(set(old) | set(new)):
        if not _FIELD_NAME.fullmatch(name):
            raise ValidationFailed(f"invalid audit field name {name!r}")
        a, b = _plain(old.get(name)), _plain(new.get(name))
        if name in old and name in new and a == b:
            continue
        if _is_masked(name, sensitive):
            changed[name] = {
                "old": MASKED if name in old else None,
                "new": MASKED if name in new else None,
                "masked": True,
            }
        else:
            changed[name] = {"old": a if name in old else None, "new": b if name in new else None}
    if len(changed) > MAX_FIELDS:
        kept = dict(list(changed.items())[:MAX_FIELDS])
        kept["_truncated"] = {"omitted_fields": len(changed) - MAX_FIELDS}
        return kept
    return changed


def _context(context: Mapping[str, Any] | None, sensitive: frozenset[str]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for index, (key, value) in enumerate(sorted((context or {}).items())):
        if index >= MAX_CONTEXT_KEYS:
            result["_truncated"] = {"omitted_keys": len(context or {}) - MAX_CONTEXT_KEYS}
            break
        result[key] = MASKED if _is_masked(key, sensitive) else _plain(value)
    return result


def record(
    *,
    module: str,
    action: str,
    entity_type: str,
    entity_id: Any,
    actor: Actor = SYSTEM_ACTOR,
    before: Mapping[str, Any] | None = None,
    after: Mapping[str, Any] | None = None,
    sensitive_fields: Iterable[str] = (),
    context: Mapping[str, Any] | None = None,
    security: bool = False,
) -> AuditEntry:
    """Write one audit entry for ``module`` (which must declare that it consumes ``audit``).

    Call it inside the same ``transaction.atomic`` block as the change, so a rolled-back change
    leaves no entry. ``security=True`` tags the entry ``severity=security`` (sensitive permissions,
    the Administrator role, administrator deactivation)."""
    check_consumer("audit", Consumer(module))
    if not ACTION_CODE.fullmatch(action):
        raise ValidationFailed(f"invalid audit action code {action!r}")
    if not re.fullmatch(r"[a-z][a-z0-9_.]{0,99}", entity_type):
        raise ValidationFailed(f"invalid audit entity type {entity_type!r}")
    sensitive = frozenset(sensitive_fields)
    entry = AuditEntry(
        actor_type=actor.type,
        actor_user_id=actor.user_id,
        module=module,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id)[:100],
        changes=compute_changes(before, after, sensitive),
        context=_context(context, sensitive),
        severity=AuditEntry.Severity.SECURITY if security else AuditEntry.Severity.INFO,
        request_id=current_request_id(),
        ip=current_client_ip(),
    )
    entry.save()
    return entry
