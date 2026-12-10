# Phase 1 Implementation Plan: Core Organization Platform

Status: DRAFT. Phase 1 does not start until the PO approves Phase 0 and the blocking decisions below.
Nothing in this plan has been implemented.

## 1. Requirements (scope)
Establish the foundation every later module relies on:
1. Application foundation (repo, tooling, CI, conventions, environments).
2. Backend foundation (Django project, module framework, API conventions, config, logging, health).
3. Web application foundation (shell, auth, navigation, API client, tables/forms patterns).
4. Mobile application foundation (Expo app, server connection, auth, secure storage, role-aware navigation).
5. Authentication (web session, mobile tokens, deactivation/revocation, login history, throttling).
6. Organization profile and settings.
7. Departments, branches, hierarchy.
8. Employee directory foundation (basic employee record; HR detail is Phase 2).
9. User management foundation.
10. Roles and permissions foundation (scopes, department/branch access).
11. Module and feature configuration foundation (registry, state, gates, admin UI).
12. Audit foundation (audit log service, login history, admin-action audit).

Catalogue items covered: ORG-01..06, MOD-01..06, USR-01..08, SEC-01..08 (SEC-09 partly), INT-01, INT-02, INT-04, RPT-01 (basic).

Out of Phase 1: files, notifications/push, approvals engine, HR detail, any business module, job queue, PDF, import/export (except simple CSV export of the directory if the PO wants it).

## 2. Dependencies
### Decisions that BLOCK starting (needed from the PO)
| DR | Needed because |
|---|---|
| DR-01 Web framework | Determines web scaffold. |
| DR-02 Django line, DR-24 Python version | Pins the backend scaffold. |
| DR-05 Auth scheme | Determines auth implementation. |
| DR-06 Mobile distribution (at least the server-URL model) | Mobile login/config design. |
| DR-10 Permission scope model, DR-11 Employee/User relation | Data model for accounts/people. |
| DR-12 Locale, currency, timezone, language(s) | Organization settings, i18n set-up. |
| DR-18 Email / reset mechanism | Account creation and password reset flow. |
| DR-36 First-admin bootstrap | Install flow. |
| DR-09 Disabled-module response code | API contract (low risk; can use the recommendation). |
| DR-20, DR-21 Hierarchy/branch semantics | Organization model. |

### Decisions NOT blocking Phase 1
DR-03/04 (jobs, Redis), DR-07/08 (push, build), DR-13/14 (OS, proxy confirmations; assume Ubuntu 24.04 + nginx), DR-15..17, DR-19, DR-22, DR-23 (CI host; local scripts work meanwhile), DR-25..35.

### External dependencies
Developer machine already has Python 3.12/3.13, uv, Node 24, pnpm, PostgreSQL 18, Xcode, Android Studio. Apple/Google
developer accounts are not required until device distribution (before Phase 2 push work). A Linux VM (local or cheap VPS) is needed for task P1-K.

### Dependencies approved with this plan (for PO approval; versions re-verified at scaffold time)
Backend runtime: Django, djangorestframework, drf-spectacular, psycopg[binary or c], argon2-cffi, gunicorn, django-environ or equivalent small config helper (or plain `os.environ`; prefer none).
Backend dev: pytest, pytest-django, factory_boy, ruff, mypy or pyright, import-linter, bandit, pip-audit, freezegun.
Web: react, react-dom, TypeScript, Vite, React Router (or TanStack Router), TanStack Query, a form library (React Hook Form) + schema validation (zod), Vitest, React Testing Library, MSW, Playwright, ESLint, Prettier, openapi-typescript.
Mobile: Expo SDK 58 set (expo, expo-router, expo-secure-store, react-native), Jest (jest-expo), React Native Testing Library, E2E tool after spike (Maestro or Detox).
Anything else requires a separate request.

## 3. Implementation order
Sequential gates are marked; items in the same step can run in parallel.

| Step | Work item | Depends on | Output |
|---|---|---|---|
| P1-A | **Repo and tooling**: layout per repository-strategy; uv/pnpm workspaces; lint/format/type configs; pre-commit; Makefile/scripts; CI skeleton (local scripts first); `.python-version`, Node engine pin; update AGENTS.md "Commands" with verified commands | PO approvals | Empty-but-building skeleton |
| P1-B | **Backend foundation**: Django project, settings from env with startup validation, PostgreSQL connection, structured logging with request ID, health endpoint, error handler and error format, DRF base config, OpenAPI generation, UUIDv7 helper, base model, pagination classes, module framework (`manifest`, registry, startup validation, `ModuleEnabled` permission, `requires_module`, boundary rules) | P1-A | Running API with `/health`, schema export |
| P1-C | **Audit foundation** (service + table + DB grants SQL) | P1-B | `audit.record()` available to all modules |
| P1-D | **Organization + people**: Organization row/settings/profile, Department tree, Branch, Employee directory (basic fields), hierarchy queries | P1-B, P1-C | Endpoints + tests |
| P1-E | **Accounts**: User model, Argon2, login (session), token obtain/refresh/revoke (mobile), logout, deactivation revocation, throttling, login history, `/me` bootstrap | P1-B, P1-C, P1-D | Auth working for both client types |
| P1-F | **Roles and permissions**: permission registry sync from manifests, roles, role permissions with scope, user roles, access grants, scope resolver, scope-aware selector helpers, last-admin and no-escalation rules, seed default roles (names TBD with PO) | P1-E | Authorization engine + matrix tests |
| P1-G | **Module/feature configuration**: ModuleState/FeatureState, enable/disable service with dependency validation, audit, version/cache, `/modules` admin API, `/me` capabilities; register Phase 1 core modules and a test-only dummy optional module pair to exercise gates | P1-B, P1-F | Gates proven by tests |
| P1-H | **Web foundation + screens** (can start after P1-E contract is stable; mock with MSW before): shell, login, route guards from `/me`, org profile, departments, branches, employee directory, users, roles/permissions, module configuration, audit/login history views | P1-E.. | Web app |
| P1-I | **Mobile foundation + screens**: Expo project, server URL entry (per DR-06), login, secure token storage, refresh flow, forced logout on `SESSION_REVOKED`, update-required screen, role-aware navigation, directory (read) and profile screens | P1-E | Android + iOS builds on simulators/emulators |
| P1-J | **Cross-cutting tests and CI**: permission matrix generator, module availability meta-tests, contract check, E2E smoke, security static checks | P1-F, P1-G | CI green |
| P1-K | **Install and operations validation**: write `deploy/` templates, `orgflow_verify_install`, bootstrap command (DR-36), run the deployment guide on a clean Ubuntu 24.04 VM, backup/restore drill, upgrade/rollback rehearsal, fix the docs | P1-B..G | Verified operations docs |
| P1-L | **Phase 1 review**: security review of auth/RBAC/audit, documentation and memory update, report to PO | all | Sign-off package |

Suggested relative sizing (no calendar commitments until team size is known, DR-25): A small, B medium, C small, D medium,
E medium-large, F large, G medium, H large, I medium-large, J medium, K medium, L small.

## 4. Database design considerations
- Implement only Phase 1 entities: Organization, Department, Branch, Employee (basic), User, Role, RolePermission, UserRole, UserAccessGrant, AuthToken (hashed, family id, expiry, revoked_at), LoginEvent, ModuleState, FeatureState, AuditEntry.
- Singleton rule for Organization enforced by a constraint (single-row table) and a service guard, no `tenant_id`.
- Constraints: department tree acyclic; manager chain acyclic; unique employee code; one user per employee; unique role name; unique (role, permission, scope).
- Indexes: employee(department_id, branch_id, manager_id, status), trigram on employee name/code (assess `pg_trgm`), audit(entity_type, entity_id, at DESC), login events(user_id, at DESC), token hash unique.
- Django `User` model: custom from the start (cannot change later). Login identifier decision (email vs username, DR-18).
- Roles: system-defined default roles are seed data, editable by admin except the protected administrator role invariants.
- DB roles: create `orgflow_migrator`/`orgflow_app` split in dev too to detect missing grants early.
- Migrations: backward-compatible rules apply from the first migration.

## 5. API requirements (all under `/api/v1`, all module/permission-declared)
| Area | Endpoints (initial set) |
|---|---|
| System | `GET /health`, `GET /me`, `GET /schema` (restricted) |
| Auth | `POST /auth/login` (web), `POST /auth/token` (mobile), `POST /auth/token/refresh`, `POST /auth/logout`, `POST /auth/logout-all`, `POST /auth/password/change`, reset flow per DR-18 |
| Organization | `GET/PATCH /organization`, `GET/PATCH /organization/settings` |
| Structure | CRUD `/departments` (tree), `/branches`, `GET /departments/{id}/employees` |
| People | `/employees` list (search, filters by department/branch/status, pagination), detail, create, update, deactivate; `GET /employees/{id}/reports` hierarchy |
| Users | `/users` CRUD-ish, activate/deactivate actions, set/reset password action, link employee, `/users/{id}/roles` |
| Roles | `/roles`, `/roles/{id}/permissions`, `/permissions` (catalogue from manifests), `/users/{id}/access-grants` |
| Modules | `GET /modules` (all with state, dependencies), `POST /modules/{key}/enable`, `/disable`, `/features/{key}/enable|disable` |
| Audit | `GET /audit-log` (cursor pagination, filters), `GET /login-history` |
Each: serializers with explicit fields, scope-aware selectors, error codes, OpenAPI docs, tests (allowed, forbidden, out-of-scope, disabled module where applicable, anonymous).

## 6. Web requirements
- Shell: responsive layout, navigation built from `/me` modules + permissions, 403/404/update/maintenance pages.
- Auth: login, logout, session expiry handling, change password; CSRF handling.
- Screens: organization profile/settings, departments (tree view), branches, employee directory (search/filter/paginate), employee create/edit, users, roles & permission matrix editor, user access grants, module & feature configuration (shows dependencies and reasons for blocks), audit log and login history.
- i18n scaffolding with the language set from DR-12.
- Accessibility baseline, keyboard operation, responsive down to tablet widths; phone widths usable.
- Generated API client only; error codes mapped to messages.
- Tests: component tests, Playwright journeys (login, directory, role assign, module toggle).

## 7. Android and iOS requirements
- Expo SDK 58 app, TypeScript, Expo Router; builds and runs on Android emulator and iOS simulator.
- First-launch server connection per DR-06 (HTTPS only, validated); stored securely.
- Login via token endpoint; tokens in secure store; automatic refresh with single-flight and rotation handling; logout; forced re-login on `SESSION_REVOKED`; `APP_UPDATE_REQUIRED` screen.
- Role-aware navigation from `/me`; screens: home, employee directory (search, detail read-only per permissions), profile/settings, about/server info.
- Pre-wire (no implementation) for push registration in Phase 2: keep notification permission code out until DR-07.
- Tests: Jest component tests; E2E smoke flow on both platforms (tool chosen after a spike).
- Release readiness (store assets, signing) is not Phase 1; internal builds only.

## 8. Testing requirements
- Everything in [testing-strategy.md](../standards/testing-strategy.md) applicable to Phase 1 entities: unit, integration, API, permission matrix, module availability (using the test-only dummy modules), contract check, web component + E2E smoke, mobile component + E2E smoke.
- Authentication tests: login, throttling, refresh rotation + reuse detection, logout, deactivation revocation, session expiry, CSRF.
- Seed command for demo data (synthetic).
- CI executes lint, type check, tests, contract check, `bandit`, `pip-audit`, `npm audit`.

## 9. Acceptance criteria
Phase 1 is accepted when ALL hold, each with recorded evidence (command output, test report):
1. A clean checkout builds and passes all tests with documented commands (listed in AGENTS.md).
2. An administrator can log in on web and mobile, and logout; a deactivated user's existing web session and mobile tokens stop working on the next request.
3. Organization profile, departments (tree), branches and employees can be created, edited, deactivated, listed and searched through API and web; employee directory and profile are viewable on Android and iOS.
4. Roles with scoped permissions can be created and assigned; a user limited to department A or branch B cannot read or write records outside it (verified by automated tests including IDOR cases).
5. A user cannot escalate privileges or remove the last administrator.
6. Modules and features can be enabled/disabled by the Organization Manager; dependency rules are enforced; disabled module/feature requests return the agreed error for API and direct URL, regardless of the user's permissions; the test-only dummy modules prove job/service/event gates; re-enabling restores access.
7. The module-gate meta-test fails if a route lacks module/permission declaration (demonstrated).
8. Audit log records module toggles, role changes, user activation, and CRUD on org structure/employees with actor and timestamp; app DB role cannot update/delete audit rows (verified); login history shows success/failure.
9. No `tenant_id` exists in any model; no Docker files exist; no Redis dependency exists.
10. OpenAPI schema generated, committed, consumed by `api-client`; contract check passes.
11. Install verified on a clean Ubuntu 24.04 VM by following the deployment guide (corrections applied), including backup and restore drill and upgrade/rollback rehearsal.
12. Security review of authentication, authorization and audit completed with no open high-severity findings.
13. Documentation, ADR statuses and `.kiro/memory/` updated; open decisions listed for Phase 2.

## 10. Risks and unresolved decisions
| Risk | Impact | Mitigation |
|---|---|---|
| Decisions in section 2 are late | Start delayed or rework | PO review of decision register first; recommendations are ready to approve as a batch. |
| Permission/scope model is too complex for admins | Poor usability, errors | Start with a small default role set; validate the model with PO using concrete role examples before building the role UI (milestone after P1-F). |
| Custom token auth bug | Security | Narrow implementation, dedicated tests and review (P1-J, P1-L). |
| Mobile toolchain (Xcode 27, Expo SDK 58 new) friction | Schedule | Spike in P1-A/I: build hello-world on both platforms and one E2E test before committing to tools. |
| Web tooling versions (Vite 8, TypeScript 7) | Compatibility surprises | Validate pinned versions at scaffold (DR-34). |
| Scope creep from "foundation" into HR/features | Delay | Anything not listed in section 1 is out of scope unless the PO adds it. |
| Team size unknown | Estimates unreliable | DR-25; sizing is relative only. |
| Operations docs unverified | Install fails at first client | P1-K is mandatory. |
| Singleton Organization assumptions leaking into code | Hard SaaS conversion later | Keep access through `organization` interface; no global state reads scattered across modules. |
