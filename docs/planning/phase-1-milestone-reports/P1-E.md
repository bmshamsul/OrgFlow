# P1-E report: Accounts and authentication

Date: 2026-12-12. Branch: `feature/orgflow-phase1-p1e` (stacked on P1-D, PR #8; none merged). Decisions: DR-05 (a) and DR-18 (a), approved 2026-12-12 (decision-register.md Part H). Gate: **G2** (PO demonstration of login, refresh reuse and deactivation; `scripts/demo-auth.sh`).

## 1. Scope delivered (against card P1-E)
| Card item | Result |
|---|---|
| Custom `User` (optional unique link to Employee) | Done: case-insensitive unique email (DR-18 login), optional one-to-one `employee` (DR-11), `must_change_password`. `django.contrib.auth` is still not installed; hashing and password validators are used as libraries. |
| Argon2id | `OrgFlowArgon2Hasher` (time cost 3, above the default 2); rehash on login when parameters change. |
| `SessionService` shared by web sessions and mobile families | `accounts/sessions.py`: one `AuthSession` table for both kinds; mobile tokens in `AuthToken`. All revocation goes through it. |
| Web: `GET /auth/csrf`, login, logout, lifetimes, password change | Done; idle 30 min sliding, absolute 12 h; session key rotated at login and password change. |
| Mobile: token obtain, refresh with rotation and family reuse detection, logout, logout-all | Done; reuse revokes the family, commits, audits at severity `security`, then returns 401. Concurrent refreshes serialize on a row lock. |
| Deactivation / reset revocation in the same transaction | Done (`deactivate_user`, `admin_reset_password`, `change_password`, `confirm_password_reset`). |
| Login throttling from `LoginEvent`; `LoginEvent` login history | Done (3a.4 policy); real IP from the proxy only on loopback. |
| Administrator-initiated reset **service** with `must_change_password` enforcement | Done; HTTP endpoint with permission in P1-F. Enforcement in the API gate (`PASSWORD_CHANGE_REQUIRED`). |
| Self-service email reset (DR-18 selected it when SMTP exists) | Done and **off unless `ORGFLOW_EMAIL_HOST` is configured**: endpoints return 404 otherwise and `/system/info` lists `password_reset_email` only when on. Request always 202; token single use, 30 min, newest only; sessions revoked. |
| `/me` (user, linked employee) | Done; roles, permissions and modules arrive in P1-G. |
| Auth endpoints marked `public`/`authenticated` explicitly | Done; the route-declaration check covers them. |

Additional: `AppVersionMiddleware` (426 `APP_UPDATE_REQUIRED` for `X-App-Version` below `ORGFLOW_MIN_APP_VERSION`; 3a.7); new config `ORGFLOW_PUBLIC_URL` (required https in production; `CSRF_TRUSTED_ORIGINS`) and optional `ORGFLOW_EMAIL_*`; Django 6.1 `MAILERS` setting; OpenAPI security schemes; error codes `INVALID_CREDENTIALS` and `CSRF_FAILED` (additive); audit masking no longer masks flags and timestamps such as `must_change_password` (they hold no secret; listing them as sensitive still masks them); dev-only `create_dev_user` command; `SECRET_KEY` rotation procedure in maintenance-guide.md 7a (3a.8 item 6).

## 2. Verification commands run (2026-12-12)
| Command | Result |
|---|---|
| `make test-all` | exit 0: ruff/prettier clean; mypy "no issues found in 129 source files"; import-linter 3 kept; `makemigrations --check` clean; **backend 289 passed**; web 3; mobile 4; contract check passed (schema and client regenerated); bandit, pip-audit, audit policy, secret scan clean; lockfiles reproduce (no lockfile change) |
| `make e2e-web` / `make pre-commit` | 1 passed / 5 of 5 |
| `scripts/demo-auth.sh` against `make dev-server` (output below) | all steps as expected |

```
token -> 200 ; must_change_password = True ; change-password -> 200
refresh-1 -> 200 ; me-with-new-access -> 200 ; me-with-old-access -> 401 SESSION_REVOKED
reuse-old-refresh -> 401 SESSION_REVOKED ; me-after-reuse -> 401 SESSION_REVOKED
login-without-csrf -> 403 CSRF_FAILED ; HTTP/1.1 200 OK
Set-Cookie: orgflow_session=<redacted>; expires=...; HttpOnly; Max-Age=43200; Path=/; SameSite=Lax
Cache-Control: no-store ; web-me -> 200
token-2 -> 200 ; user deactivated (service call)
web-me-after-deactivation -> 401 SESSION_REVOKED ; mobile-me-after-deactivation -> 401 SESSION_REVOKED
login-after-deactivation -> 401 INVALID_CREDENTIALS
```
`Secure` is absent above because the development server is plain HTTP; the production cookie (`__Host-` prefix plus `Secure`) is asserted by `test_production_cookie_uses_host_prefix_and_secure`.

## 3. Tests against security-architecture.md 3a.9 (50 new: `test_auth_web` 18, `test_auth_mobile` 12, `test_auth_accounts` 20)
| 3a.9 item | Test(s) | Status |
|---|---|---|
| Web: login success/failure; cookie flags; key changes at login; CSRF missing/invalid on login and every unsafe route; Origin mismatch; idle and absolute expiry; logout invalidates server session; password change revokes other sessions | `test_auth_web.py` | Pass |
| Mobile: obtain; access expiry; rotation; reuse revokes family; concurrent refresh (exactly one wins; family revoked per no-grace policy); absolute cap; logout and logout-all; bearer needs no CSRF; cookie plus bearer is session (CSRF enforced) | `test_auth_mobile.py`, `test_cookie_plus_bearer_is_treated_as_session_so_csrf_applies` | Pass |
| Deactivation: live session and family fail with 401; deactivated cannot log in; reactivation does not resurrect | `test_deactivation_...`, `test_reactivation_...` | Pass |
| Deactivation: role removal immediate; last administrator blocked | — | **P1-F** (roles do not exist yet) |
| Throttling: per pair and per IP; progressive delay; reset on success; spoofed `X-Forwarded-For` ignored; identical responses and work | `test_auth_accounts.py` throttling tests | Pass |
| Reset: admin reset forces change and blocks other endpoints; token single use, expiry, newest only; no account disclosure; sessions revoked | reset tests | Pass |
| Storage/logging: no secrets in logs; hashes only in DB; no real credentials in fixtures | `test_no_secrets_in_logs`, `test_tokens_are_stored_only_as_hashes` (synthetic `example.invalid` data only) | Pass |
| Mobile client items | — | **P1-I** (client) |
| Version: `/system/info` shape; 426 for low `X-App-Version` | `test_system_endpoints.py`, `test_old_app_versions_get_426` | Pass; client tolerance in P1-I/J |

## 4. Security requirements 3a.8
| Item | Evidence |
|---|---|
| 1 Constant-time comparisons; hashed tokens; no secrets in logs, URLs, audit, errors | Lookups by SHA-256 hash (no comparison of secrets in Python); `hmac.compare_digest` helper; logging and storage tests |
| 2 POST-only, `no-store`, throttled credential endpoints; CSRF rules | Views define only `post`; `NO_STORE` header; `auth` throttle scope plus login throttle; CSRF tests |
| 3 Revocation in the same transaction | Review checklist item 4 |
| 4 One `SessionService` | `accounts/sessions.py` |
| 5 Argon2id above defaults; rehash | hasher tests; benchmark on the VPS in P1-K |
| 6 `SECRET_KEY` rotation documented | maintenance-guide.md 7a |
| 7 No admin site or default accounts; bootstrap only | `django.contrib.admin` not installed; `create_dev_user` refuses outside dev/test; bootstrap command in P1-F |
| 8 No new auth dependency | No lockfile change |
Independent review checklist for P1-L: `P1-E-security-review-checklist.md`.

## 5. Exit criteria
| Criterion | Status |
|---|---|
| Every test in 3a.9 applicable to the backend passes | Met, except the two items that need roles (P1-F), listed above |
| Reuse detection and deactivation demonstrated end to end | Met (demo output) |
| No endpoint without an explicit declaration | Met (route check at load, system check, meta-test) |

## 6. Open issues and decisions
1. Gate G2 needs a hands-on PO session; the demo script is ready.
2. `AuthSession` rows accumulate; a cleanup job for expired sessions belongs with the jobs platform service (Phase 2) or an operations command in P1-K.
3. `audit.actor_user_id` stays a plain UUID (no FK) so that audit rows never constrain account records; users are never deleted (BR-05).

## 7. Memory/docs updated
`accounts/README.md`; maintenance-guide.md 7a; review checklist; AGENTS.md commands; plan status; this report; `.kiro/memory/`.

## 8. PO approval
(written by the PO only)
