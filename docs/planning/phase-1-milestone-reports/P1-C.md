# P1-C report: Audit foundation

Date: 2026-12-12. Branch: `feature/orgflow-phase1-p1c` (stacked on `feature/orgflow-phase1-p1b`, PR #6, not merged). Authorization: decision-register.md Part H, "Phase 1 implementation authorization" (2026-12-11).

## 1. Scope delivered (against card P1-C)
| Card item | Result | Where |
|---|---|---|
| `AuditEntry` model | Done: UUIDv7 key, `at`, actor type and user ID (plain UUID until users exist in P1-E), module, action, entity type and ID, `changes`, `context`, severity, request ID, IP. Check constraints on severity, actor type and actor consistency; indexes `(entity_type, entity_id, at DESC)`, `(actor_user_id, at DESC)`, `(at)`, partial index on security entries. | `backend/orgflow/modules/audit/models.py`, migration `0001_audit_entry` |
| `audit.record()` in the caller's transaction | Done; consumer-gated (the module must declare it consumes `audit`); validates action code, entity type and field names. | `services.py`, `interface.py` |
| Before/after changes with masking | Done: changed fields only; caller-named and pattern-matched sensitive fields recorded as changed with masked values. | `services.py` |
| Severity tag | Done: `info` / `security`; `security_entries()` filter. | |
| Request ID, IP, timestamp | Done: request ID and client IP from middleware context (rightmost `X-Forwarded-For` only behind the trusted proxy). | `common/middleware.py`, `common/request_context.py` |
| `deploy/db-grants.sql` giving `orgflow_app` INSERT/SELECT only on the audit table | Done, plus migration `audit.0002_append_only_grants` applying the same revoke so every migrated database (including test databases) is append-only. | `deploy/db-grants.sql` |
| Documentation of action codes | Done: `KNOWN_ACTIONS` with descriptions for the codes of authorization-model.md 7 and the P1-D to P1-G entities. | `actions.py`, module README |
| No HTTP API | Respected (P1-F). | |

Additional: `scripts/show-db-grants.sh` (read-only grant report). Ruff isort first-party list in `backend/pyproject.toml` so `make lint` and pre-commit classify imports the same way (they disagreed for `tests.*` imports).

## 2. Verification commands run (2026-12-12)
| Command | Result |
|---|---|
| `make test-all` | exit 0: ruff and prettier clean; mypy "no issues found in 84 source files"; import-linter 3 kept; `makemigrations --check` clean; **backend 191 passed**; web 3; mobile 4; contract check passed; bandit clean; pip-audit clean; audit policy passed; secret scan clean; lockfiles reproduce |
| `make e2e-web` / `make pre-commit` | 1 passed / 5 of 5 |
| `make migrate` | `audit.0001_audit_entry`, `audit.0002_append_only_grants` applied on `orgflow_dev` |
| `scripts/show-db-grants.sh` (orgflow_dev, orgflow_app) | `audit_auditentry  select t insert t update f delete f truncate f`; `django_content_type t t t t f`; `django_migrations t t t t f`; `can_create_in_public f` |
| `psql -d orgflow_dev -f deploy/db-grants.sql` | runs cleanly (`ALTER DEFAULT PRIVILEGES`, `REVOKE`, `GRANT`), repeatable |

## 3. Automated tests (24 new, `backend/tests/test_audit.py`)
Entry with actor, time, request ID and IP; system actor; request ID and IP captured through the real middleware; forwarded-for handling; **rolled-back transaction leaves no entry**; diff of changed/added/removed fields; JSON-safe values; **masking** (values absent from the stored JSON text); unchanged sensitive field not reported; **truncation** of long values, many fields and large context; **severity** tag and filter; invalid codes and field names rejected with nothing written; consumer gate (undeclared module rejected); known codes well formed; code-level refusal of update/delete; database check constraints; **UPDATE, DELETE and TRUNCATE as `orgflow_app` fail with `InsufficientPrivilege`** while SELECT and INSERT work; **concurrent writes** (8 threads × 25 transactions, all recorded, unique IDs).

## 4. Security requirements
| Requirement | Evidence |
|---|---|
| Append-only enforced by DB grants, not only by code | `test_update_delete_and_truncate_as_the_app_role_fail_at_the_database`; grant report above |
| Masked values never appear in `changes` | `test_sensitive_values_are_masked_and_never_stored` (checks the raw database text) |
| No secrets in entries | Pattern masking covers password, secret, token, API key, OTP, salary, bank, national ID, IBAN even when the caller does not list them |

## 5. Exit criteria
| Criterion | Status |
|---|---|
| DB-level immutability demonstrated | Met (test and grant report) |
| Migration is expand-only and reviewed | Met: `0001` creates one table; `0002` only changes privileges; no drops or alterations of existing objects |

## 6. Open issues and decisions
1. `actor_user_id` becomes a foreign key to `accounts.User` in P1-E (expand migration).
2. **P1-D cannot start** without the PO's answers to DR-12 (locale, currency, timezone, languages, working week), DR-20 (hierarchy model), DR-21 (multiple departments/branches) and DR-11 (employee vs user); plan section 2.1 reserves them for the PO.

## 7. Memory/docs updated
Module README; this report; plan status; `.kiro/memory/`.

## 8. PO approval
(written by the PO only)
