# P1-B report: Backend foundation and module framework

Date: 2026-12-12. Branch: `feature/orgflow-phase1-p1b`. Base commit: `205c878` (`main`, after PR #5).
Authorization: PO message of 2026-12-11 authorizing P1-B and the remaining Phase 1 milestones (decision-register.md Part H, row "Phase 1 implementation authorization").
Scope: plan section 3.6 card P1-B with the PO scope clarification D-5 and the UUIDv7 design D-6.

## 1. Scope delivered (against the card and D-5/D-6)
| Card item | Result | Where |
|---|---|---|
| Settings from environment with fail-fast validation | Done. `load_config` collects every problem and raises one `ImproperlyConfigured`; values are never printed. `ORGFLOW_ENV` defaults to `production`. Rejected: missing/short/development secret key, `DEBUG` true in production, missing or `*` allowed hosts in production, missing production DB name/user, bad port, role, log level or minimum app version. | `backend/orgflow/common/config.py` |
| PostgreSQL with `orgflow_app` / `orgflow_migrator` split, also in development | Done. Runtime (`make dev-server`, `manage.py check`) uses `orgflow_app`; `make migrate` and the test runner use `orgflow_migrator`. Migration `modules.0001_app_role_privileges` grants the app role DML on all tables and sequences, now and by default privileges for later tables; no DDL. | `settings.py`, `Makefile`, `modules/modules/migrations/0001_app_role_privileges.py` |
| Structured logging with request ID and secret redaction | Done. JSON lines; `X-Request-ID` accepted if well-formed, else a new UUIDv7; redaction of sensitive keys, `Bearer`/`Basic` tokens and `key=value` secrets in messages, arguments, extras and exception text; access log has method, path without query string, status and duration only (no bodies anywhere, which covers auth routes). | `common/logs.py`, `common/middleware.py`, `common/request_context.py` |
| Uniform error handler and error codes | Done. One shape `{"error": {code, message, details, request_id}}` for DRF and Django-level 400/403/404/500; domain exceptions (`ValidationFailed`, `NotFound`, `PermissionDenied`, `Conflict`, `ModuleDisabled`, `FeatureDisabled`); 500 returns only the request ID. | `common/errors.py` |
| Pagination classes | Done. `PagePagination` (`count, page, page_size, results`; 25 default, 100 max) and `FeedPagination` (`next` opaque cursor, `results`; 50 default). | `common/pagination.py` |
| UUIDv7 helper and base model | Done per D-6: standard library only, RFC 9562 layout, injectable clock and random source, no same-millisecond ordering. Abstract `BaseModel` (UUIDv7 key, `created_at`, `updated_at`); no concrete model. | `common/uuid7.py`, `common/models.py`, `common/clock.py` |
| `GET /health`, `GET /system/info` | Done at `/api/v1/health` and `/api/v1/system/info`. `/system/info` is public, rate-limited (`system_info` scope, 60/min) and returns only `product`, `server_version`, `supported_api_versions`, `minimum_app_version`, `auth_methods` (empty until P1-E). The organization display name is **not** returned (open under DR-06). | `backend/orgflow/system/views.py` |
| OpenAPI export | Done. Regenerated `packages/api-client/openapi.json` and the client (new `systemInfo` operation, `ErrorResponse` component). Each operation carries `x-orgflow-module` and `x-orgflow-access`. Zero warnings with `--fail-on-warn`. | `modules/modules/schema.py`, `packages/api-client/` |
| Module framework: manifests (`kind`, `requires`, `optional`, `consumes`, features, permissions with `sensitive`) | Done. Permissions also carry `category` (default `business`); assigning `management` categories and sensitive flags is left to P1-F (DR-10f), so P1-B marks none. | `modules/modules/types.py` |
| Registry validation at startup | Done; an invalid registry stops the process (demonstrated with a subprocess). | `modules/modules/registry.py`, `apps.py` |
| `ModuleStateProvider` interface and in-memory/test provider | Done. Platform and core always enabled; optional modules only when listed; features follow defaults, configurable overrides and `requires_features`. | `modules/modules/state.py` |
| Four gates (API, service, job, consumer) | Done. API gate order per DR-09: authentication, module, feature, permission. Service gate `@requires_module`; job gate `@module_task` (skip with recorded reason); consumer gate `check_consumer` (declared service and purpose, enabled consumer). Until roles exist the permission checker denies everything (fail closed). | `modules/modules/gates.py` |
| Route-declaration enforcement | Done. Every route must be a `DeclaredAPIView` subclass with `module` (or `SYSTEM`), optional `feature`, `access` (`PUBLIC`, `AUTHENTICATED` or `RequiresPermission`) and `GatePermission`. Enforced when the URLconf loads (and forced at WSGI start), by `manage.py check` (`orgflow.E001`) and by a meta-test. | `modules/modules/routes.py`, `orgflow/urls.py`, `orgflow/wsgi.py` |
| Manifests for platform and core modules (metadata only) | Done: `modules`, `audit`, `files`, `notifications` (`in-app` fixed, `push` configurable default on, DR-40b), `approvals`, `jobs`, `organization`, `accounts`, `people`. Permission codes are the ones documented in authorization-model.md 6a. | `backend/orgflow/modules/*/manifest.py` |
| Test-only dummy modules | Done: `dummy_platform`, `dummy_a`, `dummy_b` under `backend/tests/dummy_modules/`, never in the production registry (asserted). | `backend/tests/dummy_modules/` |
| Module README | Done. | `backend/orgflow/modules/README.md`, `backend/orgflow/modules/modules/README.md` |
| Excluded by D-5 (stay in P1-G) | **Not implemented, by design:** `ModuleState`/`FeatureState` tables, database provider, enable/disable services and dependency rules, organization-level module configuration, module-toggle admin API. | |

Deviations and technical choices (no scope change):
1. `SYSTEM` module value for module-independent infrastructure routes (`/health`, `/system/info`): they belong to no module and are not module-gated. Every other route must name a registered module.
2. Route access is declared with `access = PUBLIC | AUTHENTICATED | RequiresPermission(code)` instead of a bare `required_permission` attribute, because the card also requires explicit `public`/`authenticated` markers.
3. Error code `METHOD_NOT_ALLOWED` (405) and `NOT_ACCEPTABLE` (406) are added to the code table (additive; api-standards.md 9 lists no code for these statuses).
4. Test settings moved to `backend/tests/settings.py` (pytest-django loads settings before `conftest.py`, so environment defaults there were too late); `backend/conftest.py` was removed.
5. `scripts/check_contract.sh` sets `ORGFLOW_ENV=development` when unset, because the backend now defaults to production and refuses to start without production settings.
6. New import-linter contracts: `settings-is-leaf` (settings imports no module or system code), `common-has-no-business-logic`, and a custom `module_interfaces` contract (`backend/boundary_contracts.py`): code outside a module imports only that module's `interface`. A fixture proves each fails on a violation.
7. Server version `0.1.0` in `orgflow/version.py` (reported by `/system/info` and the OpenAPI `info.version`).

## 2. Deliverables
`backend/orgflow/common/` (config, clock, uuid7, models, errors, logs, middleware, pagination, request_context, schema); `backend/orgflow/modules/modules/` (framework) and nine manifests; `backend/orgflow/system/`; `backend/boundary_contracts.py`; `backend/tests/` (12 test files, dummy modules, test URLconfs); regenerated `packages/api-client/`; `Makefile` (`migrate`, `dev-server`, `ORGFLOW_ENV`); this report.

## 3. Verification commands run (2026-12-12, branch head before this report)
| Command | Result |
|---|---|
| `make test-all` | exit 0: ruff and prettier clean; mypy "no issues found in 74 source files"; import-linter 3 contracts kept; `manage.py check` clean; `makemigrations --check` "No changes detected"; **backend 167 passed**; web 3 passed; mobile 4 passed; contract check passed; bandit clean; pip-audit "No known vulnerabilities found"; audit policy passed (production 0 critical, 0 high, 8 moderate; development 0 critical, 0 high, 9 moderate); secret scan clean; lockfiles reproduce the baselines |
| `make e2e-web` | 1 passed |
| `make pre-commit` | 5 of 5 hooks passed |
| `make migrate` | applied `modules.0001_app_role_privileges` on `orgflow_dev` as `orgflow_migrator`; then `psql`: `has_table_privilege('orgflow_app','django_migrations','SELECT')` t, `INSERT` t, `has_schema_privilege('orgflow_app','public','CREATE')` f |
| `make dev-server` + `curl -s -i localhost:8000/api/v1/health` | `HTTP/1.1 200 OK`, `{"status":"ok"}`, `Cache-Control: no-store`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Request-ID: 01a26692-ede6-7317-...` |
| `curl -s localhost:8000/api/v1/system/info` | `{"product":"OrgFlow","server_version":"0.1.0","supported_api_versions":["v1"],"minimum_app_version":"0.0.0","auth_methods":[]}` |
| `curl -s localhost:8000/api/v1/nope`; `curl -s -X POST localhost:8000/api/v1/health` | `{"error": {"code": "NOT_FOUND", ...}}`; `{"error":{"code":"METHOD_NOT_ALLOWED",...}}` |
| Bad environment: `ORGFLOW_ENV=production ORGFLOW_DEBUG=true manage.py runserver` | exit 1, "OrgFlow refuses to start; fix the environment: - ORGFLOW_DEBUG must be false when ORGFLOW_ENV is production - ORGFLOW_ALLOWED_HOSTS is required ... - ORGFLOW_DB_NAME is required ... - ORGFLOW_DB_USER is required ..." |
| Bad environment under gunicorn (no `ORGFLOW_SECRET_KEY`) | worker exits: "OrgFlow refuses to start ... ORGFLOW_SECRET_KEY is required" |

## 4. Automated tests
Backend 167 (was 72 on `main`): `test_config` 20, `test_uuid7` 13, `test_registry` 17, `test_gates` 19, `test_routes` 5, `test_errors` 7, `test_logging_and_headers` 7, `test_pagination` 2, `test_system_endpoints` 3, `test_skeleton` 17 (2 new: module-interface boundary fixture; app-role default privileges), plus the existing `test_audit_policy` 49 and `test_check_contract_script` 8. Card test list:
- Registry validation: cycle, unknown key, platform in `requires`, duplicate purpose, optional-to-optional hard dependency, plus core-requires-optional, foreign purpose, feature and permission rules (`test_registry.py`).
- Gates with dummy modules, including "enabling `dummy_a` does not enable `dummy_b`" across all four gates, and the DR-09 order (anonymous 401 before module gate; module gate before feature; feature before permission; a user holding every permission is still blocked) (`test_gates.py`).
- Route-declaration meta-test fails on undeclared routes, demonstrated with five bad routes and through the system check (`test_routes.py`).
- Error-shape contract tests (`test_errors.py`); config validation including missing secret and DEBUG in production, in-process and by starting the process (`test_config.py`); redaction (`test_logging_and_headers.py`); health and system-info shape (`test_system_endpoints.py`); import-linter contract fails on a boundary violation (`test_skeleton.py`).
- UUIDv7 list from D-6: version and variant bits, timestamp round trip, uniqueness over 100,000 IDs, ordering across milliseconds, injected clock and random source, clock moving backwards, PostgreSQL `uuid` column round trip (`test_uuid7.py`).

## 5. Security requirements: evidence
| Requirement | Evidence |
|---|---|
| `DEBUG` false by default | `test_debug_is_off_and_browsable_api_is_disabled`; config default `False`; production rejects `true` |
| Secret key and allowed hosts required | `test_missing_secret_key_is_rejected`, `test_environment_defaults_to_production`, process-start tests |
| Security headers | `test_security_headers_on_api_responses`; curl output above |
| No stack traces in responses | `test_unexpected_exception_is_500_without_internals` (no "Traceback", exception text or secret in the body) |
| Request logs carry no bodies for auth routes | The access log never records bodies, headers or query strings (`test_access_log_has_no_query_string_or_body`) |
| `/system/info` exposes only the minimal fields | `test_system_info_exposes_only_the_minimal_fields` (exact equality) |
| App DB role has no DDL | `test_app_role_cannot_run_ddl`, `test_app_role_gets_dml_by_default_privileges_but_no_ddl` |

## 6. Exit criteria
| Criterion | Status |
|---|---|
| All tests pass | Met (section 3) |
| Meta-test proven to fail on a bad route | Met (`test_meta_test_fails_on_undeclared_routes`, `test_system_check_reports_undeclared_routes`) |
| Schema validates with zero warnings | Met (`spectacular --validate --fail-on-warn` in the contract check and `test_openapi_schema_valid_without_warnings`) |
| No model beyond base infrastructure yet | Met: only the abstract `BaseModel`; the one migration contains no model |

## 7. Open issues, risks, decisions needed
1. **PO decisions blocking later milestones** (they are product decisions the plan reserves for the PO; Kiro must not start the milestone without them): DR-12, DR-20, DR-21, DR-11 (P1-D); DR-05, DR-18 (P1-E); DR-10 a to f, DR-36 (P1-F); DR-06 (P1-I); DR-43 and a PO-provided Ubuntu 24.04 VM (P1-K). P1-C needs none of them.
2. The PO's 2026-12-11 message lists capabilities that the approved roadmap places in Phases 2 to 7 (requisitions, attendance options, payroll, enrollment documents, notifications, messaging, finance, customer billing). They are not implemented in Phase 1 without a PO decision (Part H row "Phase 1 implementation authorization").
3. Permission categories (`management`/`business`) and sensitive flags are not set in the core manifests; they are part of the DR-10f review in P1-F.
4. The default in-memory module state serves production until the database provider (P1-G); no optional module exists yet, so nothing is affected.

## 8. Memory/docs updated
This report; `backend/orgflow/modules/README.md` and `modules/modules/README.md`; AGENTS.md (status and commands); plan status table; decision-register.md Part H (the PO's authorization message); `.kiro/memory/`.

## 9. PO approval
(written by the PO only)
