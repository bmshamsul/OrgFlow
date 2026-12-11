# `audit` platform service

Purpose: append-only record of important actions (BR-95 to BR-97; security-architecture.md 10).
No HTTP API yet: viewing with `audit.log.view` arrives with the authorization engine (P1-F).

## Interface (`orgflow.modules.audit.interface`)
- `record(module=..., action=..., entity_type=..., entity_id=..., actor=..., before=..., after=..., sensitive_fields=..., context=..., security=False)` writes one `AuditEntry` in the caller's transaction. Call it inside the same `transaction.atomic` block as the change. The calling module must declare `consumes={"audit": ()}` (consumer gate).
- `Actor(user_id=...)` / `SYSTEM_ACTOR`; `compute_changes`; `entries_for(entity_type, entity_id)`; `security_entries()`; `KNOWN_ACTIONS`; `AppendOnlyError`.

## Entry content
Actor type and user ID, module, action code (`<entity>.<verb>`, list in `actions.py`), entity type and ID, `changes` (changed fields only, `{"old", "new"}`), `context` (for example affected user counts), severity (`info` or `security`), request ID and client IP from the request context, timestamp.

## Masking and truncation
- Fields named in `sensitive_fields`, and any field whose name matches password, secret, token, API key, OTP, salary, bank, national ID or IBAN, are stored as `{"old": "***", "new": "***", "masked": true}`; their values are never stored.
- Values longer than 500 characters are cut and end with `…[truncated]`; more than 100 changed fields keep the first 100 by name and add `"_truncated": {"omitted_fields": n}`; context keeps 50 keys.

## Append-only
Code refuses `save()` of an existing entry, `delete()`, `QuerySet.update()` and `QuerySet.delete()`. The database refuses UPDATE, DELETE and TRUNCATE for the runtime role (migration `audit.0002`; on servers also `deploy/db-grants.sql`). Check with `scripts/show-db-grants.sh`.

## Events and permissions
No events. Permissions: `audit.log.view`, `audit.login_history.view` (used from P1-F).
