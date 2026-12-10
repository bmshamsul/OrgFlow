# Phase 1 Implementation Plan: Core Organization Platform

Status: DRAFT, revised 2026-12-10 after the Phase 0 final review. Phase 1 does not start until the Product Owner (PO) approves Phase 0, answers the
blocking decisions in section 2 and approves the first milestone gate (P1-A). Nothing in this plan has been implemented.

Revision note: the original plan (Phase 0 commit `5a478a9`) had a single table of steps P1-A to P1-L. Scope is unchanged. This revision (a) makes the steps strictly sequential
milestones with explicit scope, dependencies, deliverables, tests, security requirements, verification commands, exit criteria and a PO gate each;
(b) moves the HTTP exposure of organization/people into P1-F (see 3.3) so that no endpoint ever exists without both the module gate and a permission check;
(c) updates dependencies and version pins after the compatibility check (technology-evaluation.md section 2a);
(d) adds the authorization and authentication specifics from the review.

## 1. Requirements (scope)
Establish the foundation every later module relies on:
1. Application foundation (repo, tooling, CI, conventions, environments).
2. Backend foundation (Django project, module framework, API conventions, config, logging, health, server discovery).
3. Web application foundation (shell, auth, navigation, API client, table/form patterns).
4. Mobile application foundation (Expo app, server URL configuration, auth, secure storage, role-aware navigation).
5. Authentication (web session, mobile tokens, deactivation/revocation, throttling, password reset by administrator, login history).
6. Organization profile and settings.
7. Departments, branches, hierarchy.
8. Employee directory foundation (basic employee record; HR detail is Phase 2).
9. User management foundation.
10. Roles and permissions foundation (scoped grants, union resolution, role-assignment access targets, protected Administrator role).
11. Module and feature configuration foundation (registry with platform/core/optional kinds, state, four gates, admin UI).
12. Audit foundation (append-only audit service, login history, administrative-action audit).

Catalogue items covered: ORG-01..06, MOD-01..06, USR-01..08, SEC-01..08 (SEC-09 partly), INT-01, INT-02, INT-04, RPT-01 (basic).

Out of Phase 1: files, notifications/push, approvals engine, jobs, HR detail, any optional business module, PDF, import/export (except a CSV export of the directory only if the PO adds it),
additional work assignments (unless DR-21 approves them), delegated (non-organization) role administration, MFA, self-service password reset by email (unless DR-18 selects it and SMTP is in scope).
Test-only dummy modules (`dummy_a`, `dummy_b`, `dummy_platform`) exist solely to prove gates and are excluded from production registries.

## 2. Dependencies
### 2.1 Decisions that block starting (full text in [decision-register.md](decision-register.md))
Each is a recommendation until the PO approves it. Kiro must not start the milestone listed under "needed by" without the PO's recorded answer.

| DR | Topic | Needed by | PO input or approval |
|---|---|---|---|
| DR-24 | Python version (rec. 3.12) | P1-A | Approval |
| DR-02 | Django line (rec. 6.1, then 6.2 LTS) | P1-A | Approval |
| DR-01 | Web framework (rec. Vite SPA) | P1-A | Approval |
| DR-34 | JS tool pins (TypeScript ~6.0.3, React 19.3.0, ...) | P1-A | Approval |
| DR-40 | Platform/core taxonomy, `notifications.push` configurable | P1-B | Approval |
| DR-09 | Disabled-module response (rec. 403 `MODULE_DISABLED`) | P1-B | Approval (low risk) |
| DR-12 | Locale, currency, timezone, language | P1-D | **PO input** |
| DR-20 | Hierarchy model | P1-D | Approval |
| DR-21 | Branch/department semantics and additional work assignments | P1-D | **PO input** |
| DR-11 | Employee/user relation | P1-D | Approval |
| DR-05 | Auth scheme | P1-E | Approval |
| DR-18 | Login identifier, email availability, reset | P1-E | **PO input** |
| DR-10 (a to e) | Permission and scope model | P1-F | Approval (use real example roles) |
| DR-36 | First-administrator bootstrap | P1-F | Approval |
| DR-06 | Mobile distribution and server URL model; store account ownership | P1-I | **PO input** |
| DR-42 | Milestone approval gates (this plan) | P1-A | Approval |

### 2.2 Decisions that do not block Phase 1
DR-03/04 (jobs, Redis; before Phase 2), DR-07/08 (push, mobile build pipeline; before Phase 2), DR-13/14 (OS and proxy: Ubuntu 24.04 + nginx assumed), DR-15..17, DR-19, DR-22, DR-23, DR-25..33, DR-35, DR-37..39, DR-41.

### 2.3 External dependencies
- Developer machine: Python 3.12.13 (installed), uv, Node 24.15, pnpm 9.15.4, PostgreSQL 18.3, Xcode and Android Studio present. For iOS builds the full Xcode must be selected with `xcode-select` (currently command line tools). Not done by Kiro (needs sudo).
- A Linux VM running Ubuntu 24.04 for P1-K, provided by the PO (local VM or a VPS the PO controls). Kiro does not provision servers or request credentials. If none is available, P1-K cannot complete.
- Apple/Google developer accounts are not needed in Phase 1 (internal simulator/emulator builds only).

### 2.4 Dependencies requested for approval (versions re-verified at P1-A; pins are PROPOSED)
Backend runtime: Django, djangorestframework, drf-spectacular, psycopg 3, argon2-cffi, gunicorn. No config helper library (plain `os.environ` with validation).
Backend development: pytest, pytest-django, factory_boy, freezegun, ruff, one type checker (mypy or pyright), import-linter, bandit, pip-audit.
Web: react and react-dom 19.3.0, TypeScript ~6.0.3, Vite 8.4.x with @vitejs/plugin-react, a router (React Router or TanStack Router), TanStack Query, react-hook-form with zod, Vitest, React Testing Library, MSW, Playwright, axe, ESLint 10 with typescript-eslint, Prettier.
Mobile: Expo SDK 58 set (expo, expo-router, expo-secure-store, react-native 0.88.2, react-native-safe-area-context), Jest with jest-expo, React Native Testing Library; E2E tool (Maestro or Detox) chosen in P1-I.
Shared: OpenAPI-to-TypeScript generator chosen in the P1-A spike (openapi-typescript declares TypeScript ^5 only; candidates @hey-api/openapi-ts, orval).
Tooling: pnpm 9.15.4 (installed), uv (installed), a pre-commit secret scanner (gitleaks or equivalent).
Anything not listed requires a separate request.

## 3. Implementation order and milestone governance

### 3.1 Rules (binding for Kiro)
1. Milestones run **strictly in order**: A, B, C, D, E, F, G, H, I, J, K, L. No work for milestone N+1 starts before milestone N has passed its exit criteria **and** the PO has approved its gate. Parallel work needs the PO's explicit written permission at a gate.
2. At the end of each milestone Kiro stops and delivers a **milestone report** (`docs/planning/phase-1-milestone-reports/P1-X.md`, template in 3.4) with real command output. Kiro does not write the approval line.
3. A failing exit criterion is fixed within the milestone or reported as a blocker. Criteria are never edited to make a milestone pass.
4. Scope changes (adding or removing anything on a card) require a PO decision recorded in the decision register.
5. Nothing is committed, pushed or tagged without the PO's explicit permission (AGENTS.md). Work is prepared on a feature branch only if the PO asks.
6. Every merged route declares its module/feature gate and permission; every important write audits; no `tenant_id`, no Docker files, no Redis, no new dependency outside section 2.4.

### 3.2 Definition of done (applies to every milestone)
- Lint, type check and all tests green, with the commands and results pasted in the report.
- New behavior and fixed defects have automated tests (including forbidden and wrong-scope cases once authorization exists).
- Migrations are reversible-in-spirit (expand/contract), reviewed, and `makemigrations --check` is clean.
- Documentation and `.kiro/memory/` updated; AGENTS.md "Commands" updated when commands change.
- No TODO stubs, dead code or commented-out code; no secrets in code, fixtures or logs.
- Security requirements on the card are demonstrably met (tests or evidence), not asserted.

### 3.3 Order change and reason
The first plan exposed organization and people through HTTP in step D, before authentication (E) and authorization (F) existed. To honour "every route is gated and permissioned",
D now delivers the domain layer (models, services, selectors, constraints, audit calls) with service-level tests only, and F exposes the HTTP APIs for organization, people, users, roles, audit and login history after the authorization engine exists.
The step list and scope are otherwise unchanged. P1-F is the largest milestone and is split into two sub-gates, F.1 (authorization engine and role administration) and F.2 (HTTP exposure and bootstrap); F.2 does not start until F.1's exit criteria pass.

### 3.4 Milestone report template
```
# P1-X report: <title>
Date / branch / base commit
1. Scope delivered (checked against the card; deviations listed)
2. Deliverables (paths)
3. Verification commands run, with full output or links to saved output
4. Automated tests: counts, new tests by area, coverage figure if applicable
5. Security requirements: evidence per item
6. Exit criteria: pass/fail per criterion
7. Open issues, risks, decisions needed
8. Memory/docs updated
9. PO approval: (written by the PO only) APPROVED | CHANGES REQUESTED, name, date
```
Gate levels: **G1** = the PO reads the report and answers in writing. **G2** = G1 plus a hands-on demonstration or review session.

### 3.5 Verification command namespace
Commands are defined in P1-A and recorded in AGENTS.md. Until P1-A completes they do not exist. Intended entry points (`make` targets wrapping the tool commands):
`make setup`, `make lint` (ruff, ESLint, Prettier check), `make typecheck` (mypy/pyright, `tsc --noEmit` per package), `make check-boundaries` (`lint-imports`), `make test-backend` (`uv run pytest backend`),
`make test-web` (`pnpm --filter web test`), `make test-mobile` (`pnpm --filter mobile test`), `make test-contract` (`manage.py spectacular --validate --fail-on-warn`, regenerate `packages/api-client`, `git diff --exit-code`),
`make check-security` (`bandit`, `pip-audit`, `pnpm audit --prod`), `make e2e-web`, `make e2e-mobile`, `make test-all`. Each card lists the subset that applies.

### 3.6 Milestones

#### P1-A Repository, tooling and compatibility spikes (relative size: small)
| Field | Content |
|---|---|
| Scope | Create the monorepo layout from repository-strategy.md (empty packages only). uv project and pnpm workspace. Lint/format/type configs, Makefile, pre-commit with secret scan, `.python-version` (3.12), `engines` pins. Local CI scripts. **Spikes** (each throwaway-free, results in the report): S1 Django 6.1 + DRF + drf-spectacular produce and validate a schema (fallback: Django 5.2 LTS, PO decides); S2 pnpm workspace with a Vite web app and an Expo SDK 58 app, one React 19.3.0, Metro resolves a workspace package (fallback `node-linker=hoisted`); S3 OpenAPI-to-TypeScript generator working under TypeScript ~6.0.3; S4 ESLint 10 + typescript-eslint under TypeScript ~6.0.3; S5 Expo hello-world launches on Android emulator and iOS simulator (needs full Xcode selected). |
| Dependencies | PO decisions DR-24, DR-02, DR-01, DR-34, DR-42 and approval of section 2.4. |
| Deliverables | Repo skeleton; `Makefile`; configs; `docs/planning/phase-1-milestone-reports/P1-A.md` containing the spike results and the **final pinned version list**; AGENTS.md "Commands" section filled with verified commands. |
| Automated tests | One trivial passing test per runner (pytest, Vitest, Jest) proving the toolchains execute; `manage.py check` and `makemigrations --check` clean; boundary linter runs on the empty skeleton and on a fixture that violates a rule (must fail). |
| Security | Lockfiles committed; secret scanner blocks a planted fake secret (demonstrated, then removed); `.env*` ignored; `make check-security` runs (waivers recorded). |
| Verification commands | `make setup && make lint && make typecheck && make test-all`; `git ls-files \| grep -Ei 'docker\|compose'` (must be empty); `grep -R "tenant_id" backend web mobile packages` (must be empty); `uv run python -c "import sys;print(sys.version)"` shows 3.12. |
| Exit criteria | All commands pass; every spike passes or has a PO-approved fallback; pins listed; no dependency outside 2.4; AGENTS.md commands verified by running them from a clean clone. |
| Gate | **G1**. PO approves the pinned versions and any spike fallback. |

#### P1-B Backend foundation and module framework (medium)
| Field | Content |
|---|---|
| Scope | Django project; settings from environment with fail-fast validation; PostgreSQL connection (`orgflow_app`/`orgflow_migrator` split also in dev); structured logging with request ID and secret redaction; uniform error handler and error codes; pagination classes; UUIDv7 helper and base model; `GET /health`; `GET /system/info`; OpenAPI export. **Module framework**: manifests with `kind` (platform/core/optional), `requires`, `optional`, `consumes`, features, permissions (with `sensitive`); registry validation at startup; gate decorators and DRF permission class (API gate, service gate, job gate, consumer gate) driven by a `ModuleStateProvider` interface with an in-memory/test provider; route-declaration enforcement (every route declares module/feature and a permission or an explicit `public`/`authenticated` marker). Test-only dummy modules. |
| Dependencies | P1-A approved; DR-40, DR-09. |
| Deliverables | Backend skeleton and `common/` package; module framework package; manifests for platform and core modules (metadata only); `/health`, `/system/info`; committed OpenAPI file; module README. |
| Automated tests | Registry validation (cycle, unknown key, platform in `requires`, duplicate purpose, optional-to-optional hard dependency); gate decorators for API/service/job/consumer with dummy modules including "enabling `dummy_a` does not enable `dummy_b`"; route-declaration meta-test fails on an undeclared route (demonstrated); error-shape contract tests; config validation (missing secret, DEBUG true in production mode rejected); redaction test; health and system-info shape; import-linter contract (boundary violation fails). |
| Security | `DEBUG` false by default; secret key and allowed hosts required; security headers; no stack traces in responses; request logs carry no bodies for auth routes; `/system/info` exposes only the minimal fields; app DB role has no DDL. |
| Verification commands | `make lint typecheck check-boundaries test-backend test-contract check-security`; `curl -s localhost:8000/api/v1/health` and `/system/info` against the dev server; run the app with a bad env and confirm it refuses to start. |
| Exit criteria | All tests pass; meta-test proven to fail on a bad route; schema validates with zero warnings; no model beyond base infrastructure yet. |
| Gate | **G1**. |

#### P1-C Audit foundation (small)
| Field | Content |
|---|---|
| Scope | `AuditEntry` model and `audit.record()` service (actor, action, entity, before/after changes with masking, severity tag, request ID, IP, timestamp), written in the caller's transaction. `deploy/db-grants.sql` giving `orgflow_app` INSERT/SELECT only on the audit table. Masking rules for sensitive fields. No HTTP API yet (needs permissions, P1-F). |
| Dependencies | P1-B approved. |
| Deliverables | `audit` module; SQL grants; documentation of action codes (authorization-model.md section 7). |
| Automated tests | Entry written with actor/time/request ID; rolled-back transaction leaves no entry; diff and masking correct; **UPDATE and DELETE as `orgflow_app` fail at the database**; severity tags; large-change truncation rules; concurrent writes. |
| Security | Append-only enforced by DB grants, not only by code; masked values never appear in `changes`; no secrets in entries. |
| Verification commands | `make test-backend` including the DB-role tests; `psql` check script showing the grants (output pasted). |
| Exit criteria | DB-level immutability demonstrated; migration is expand-only and reviewed. |
| Gate | **G1**. |

#### P1-D Organization and people domain layer (medium)
| Field | Content |
|---|---|
| Scope | Models, services, selectors, constraints and audit calls (no HTTP, no authentication): `Organization` singleton (single-row constraint, settings per DR-12), `Department` tree (acyclic, sibling-unique names, head), `Branch`, `Employee` (code, name, contact, primary department/branch, manager, status) with hierarchy queries (`reports_of`, transitive), deactivation rules (employee with active reports; department/branch with active employees, BR-33). `EmployeeAssignment` only if DR-21 approves. Seed/synthetic data command for development. |
| Dependencies | P1-C approved; DR-12, DR-20, DR-21, DR-11. |
| Deliverables | `organization` and `people` modules with interfaces; constraints in migrations; seed command. |
| Automated tests | Singleton enforced at DB; department and manager cycles rejected (service and DB where possible); unique employee code; deactivation rules; transfer changes primary department/branch and audits before/after; hierarchy queries (direct, transitive, cycle-free) with a 500-employee fixture and query-count assertions; selectors never return inactive records unless asked; audit entry per important write. |
| Security | No FK from optional modules (none exist); audit on every write; constraints at DB level; no `tenant_id`. |
| Verification commands | `make test-backend check-boundaries`; `uv run python backend/manage.py seed_demo_data` on a test database only; `EXPLAIN` output for hierarchy query on the seeded set. |
| Exit criteria | Constraint and service tests pass; hierarchy query performance noted against a documented target; domain exposed only through `interface.py`. |
| Gate | **G1**. |

#### P1-E Accounts and authentication (medium to large)
| Field | Content |
|---|---|
| Scope | Custom `User` model (optional unique link to Employee), Argon2id, `SessionService` shared by web sessions and mobile token families. Web: `GET /auth/csrf`, login, logout, session lifetimes, password change. Mobile: token obtain, refresh with rotation and family reuse detection, logout, logout-all. Deactivation/password-reset revocation in the same transaction. Login throttling from `LoginEvent`. `LoginEvent` (login history). Administrator-initiated reset **service** with `must_change_password` enforcement (HTTP endpoint comes with permissions in P1-F). Self-service email reset only if DR-18 selects it. `/me` (user, linked employee). Security requirements 3a.8 and tests 3a.9 in security-architecture.md. |
| Dependencies | P1-D approved; DR-05, DR-18. |
| Deliverables | `accounts` module (auth part); auth endpoints marked `public`/`authenticated` explicitly; throttling; documentation of cookie and token behavior. |
| Automated tests | All items in security-architecture.md 3a.9: web session and CSRF; mobile rotation, reuse detection, family revocation, concurrent refresh, absolute lifetime; deactivation of live session and live token; throttling with spoofed forwarded headers; uniform responses; reset and forced password change; no secrets in logs or DB (hash-only); `must_change_password` blocks other endpoints. |
| Security | Items 3a.8 (1 to 8). Independent review checklist prepared for P1-L. |
| Verification commands | `make test-backend test-contract check-security`; manual `curl` script (committed under `scripts/`) walking login, refresh, reuse, deactivation with output pasted; cookie flags verified with `curl -i`. |
| Exit criteria | Every test in 3a.9 applicable to the backend passes; reuse detection and deactivation demonstrated end to end; no endpoint without an explicit declaration. |
| Gate | **G2** (PO reviews the demonstration of login, refresh reuse and deactivation). |

#### P1-F Roles, permissions, authorization engine and HTTP APIs (large; two sub-gates)
| Field | Content |
|---|---|
| Scope | **F.1 Authorization engine**: permission registry sync from manifests; `Role`, `RolePermission` (scope), `UserRole` (role assignment), `RoleAssignmentTarget`; scope resolver implementing authorization-model.md sections 2 to 4; scope-aware selector helpers and DRF permission class; protected `Administrator` system role; no-self-escalation, last-administrator, sensitive-permission rules; audit events (section 7); effective-access preview service; default seed roles (names agreed with the PO using real examples). **F.2 HTTP exposure**: endpoints for organization, departments, branches, employees, users (create, activate/deactivate, reset password, link employee), roles, permissions, role assignments and targets, audit log (cursor), login history; **bootstrap command** (DR-36) creating the organization, the Administrator role and the first administrator; authorization matrix test generated from the route registry. |
| Dependencies | P1-E approved; DR-10 (a to e), DR-36. |
| Deliverables | `accounts` (authorization part), HTTP APIs for D and E domains, bootstrap command, seed roles, generated authorization matrix test. |
| Automated tests | F.1: all 15 scenarios in authorization-model.md section 9 (resolver property tests over role-order permutations, targets bound to assignments, escalation rules, concurrent last-admin removal, audit events); F.2: authorization matrix for every route (anonymous, no permission, wrong scope, in scope, deactivated, module disabled via the test provider), IDOR tests for every detail route, write-reference scope tests, list/detail/search/count parity, sensitive-field omission by role, bootstrap idempotency and refusal on a non-empty installation. |
| Security | Sections 4 to 7 of security-architecture.md; out-of-scope returns 404; serializers list writable fields; role administration organization-scope only; `Administrator` immutable permission set; denied sensitive access logged to the security log with rate limiting. |
| Verification commands | `make lint typecheck check-boundaries test-backend test-contract check-security`; `manage.py bootstrap_organization` on a scratch database followed by the curl walkthrough; `manage.py show_authorization_matrix` (or test report) listing route x scenario outcomes. |
| Exit criteria | F.1 exit: resolver and rule tests pass before any HTTP work. F.2 exit: matrix test green and complete (the meta-test fails if a route is missing from the matrix); no route without permission declaration; audit entries verified for every administrative operation. |
| Gate | **G2** at F.1 (PO reviews example roles and resolver behavior with the worked examples) and **G2** at F.2. |

#### P1-G Module and feature configuration (medium)
| Field | Content |
|---|---|
| Scope | `ModuleState`/`FeatureState` tables and DB state provider (replacing the test provider in production, keeping it for tests); enable/disable services with dependency validation (BR-14..BR-18) and reasons returned to the UI; versioned cache invalidation across workers; consumer gate wired for platform services (demonstrated with `dummy_platform`); admin API (`GET /modules`, enable/disable module and feature); `/me` extended with enabled modules/features and effective permissions with scopes; audit of every toggle. Production manifests carry the real module list as metadata; only Phase 1 modules have behavior. |
| Dependencies | P1-F.2 approved. |
| Deliverables | `modules` platform service complete; admin API; capability section of `/me`. |
| Automated tests | Everything in testing-strategy.md section 4 (items 1 to 12; items 11 and 12 through the dummy modules): meta-test; per-module disabled behavior for list/detail/create/update/action/download routes; administrator blocked identically; background-task and event gates; isolation matrix (each optional dummy disabled alone and all disabled); dependency rules; payroll-style soft dependency toy case (`dummy_a` optional of `dummy_b`); re-enable restores access; cache change visible to a second process within the TTL; toggling audited. |
| Security | Availability and permission are independent checks (two tests prove each alone is insufficient); only `modules.config.manage` at organization scope may toggle; audit severity for toggles. |
| Verification commands | `make test-backend test-contract check-boundaries`; scripted demonstration with two gunicorn workers showing propagation; output pasted. |
| Exit criteria | Acceptance criterion 6 of section 9 met with evidence; `makemigrations --check` clean. |
| Gate | **G2** (PO sees toggling and the resulting API behavior). |

#### P1-H Web foundation and screens (large)
| Field | Content |
|---|---|
| Scope | Vite React SPA per DR-01 (or the PO's alternative): shell, routing, `/me`-driven navigation and route guards (cosmetic), login/logout/session expiry/CSRF handling/forced password change, change password; generated API client; screens: organization profile and settings, departments (tree), branches, employee directory (search, filters, pagination), employee create/edit/deactivate, users, roles and permission editor with effective-access preview, role assignments with access targets, module and feature configuration, audit log, login history; i18n scaffolding per DR-12; error mapping per error code; 403/404/update/maintenance pages. |
| Dependencies | P1-G approved. |
| Deliverables | `web/` application; component library basics; Playwright suite. |
| Automated tests | Vitest + RTL component/hook tests with MSW built from the OpenAPI schema; axe checks on key screens; Playwright journeys: login and logout, session expiry, directory search, create employee, create role and assign with a target, deactivated user is rejected, module toggle changes navigation and API result; contract check passes. |
| Security | No tokens in `localStorage`/`sessionStorage` (test); strict CSP present in the served build; `dangerouslySetInnerHTML` banned by lint; CSRF header sent on unsafe calls (test); no secrets in bundle; `pnpm audit --prod` clean or waived. |
| Verification commands | `make lint typecheck test-web test-contract e2e-web check-security`; `pnpm --filter web build` and bundle size report. |
| Exit criteria | All journeys pass against a seeded backend; accessibility checks pass; no console errors in journeys. |
| Gate | **G2** (PO uses the web app). |

#### P1-I Mobile foundation and screens (medium to large)
| Field | Content |
|---|---|
| Scope | Expo SDK 58 app (TypeScript, Expo Router): server connection per DR-06 and security-architecture.md 3a.6 (entry, QR/invite link with confirmation, `/system/info` validation); login via token endpoint; secure token storage; single-flight refresh with rotation; forced logout on `SESSION_REVOKED`; update-required (426) and server-too-old screens; forced password change; role-aware navigation from `/me`; screens: home, employee directory (search, read-only detail per permission), profile/settings, server info and logout. No push code (DR-07). Internal builds only. E2E tool decided by a short spike inside this milestone. |
| Dependencies | P1-H approved; DR-06; full Xcode selected for iOS. |
| Deliverables | `mobile/` app; Jest suite; E2E smoke flows; build instructions verified on this machine. |
| Automated tests | Jest/RNTL tests for URL validator (rejects http, userinfo, invalid certificate behavior mocked, non-OrgFlow response), token storage only via secure store, refresh single-flight under concurrent calls, wipe on `SESSION_REVOKED`, 426 and server-too-old screens, permission-aware navigation; E2E smoke on **both** Android emulator and iOS simulator: connect, login, directory, logout, forced re-login after server-side deactivation. |
| Security | Items in security-architecture.md 3a.2, 3a.6, section 9: tokens never in AsyncStorage/logs, no cleartext traffic (config verified), no cookie use, minimal permissions requested, no third-party analytics. |
| Verification commands | `make lint typecheck test-mobile test-contract e2e-mobile`; `npx expo-doctor` (or the SDK 58 equivalent); build commands for both platforms with output pasted. |
| Exit criteria | Both platforms pass the smoke flow; security tests pass; no blocking `expo-doctor` findings. |
| Gate | **G2** (PO runs the app on emulator/simulator). |

#### P1-J Cross-client tests and CI consolidation (medium)
| Field | Content |
|---|---|
| Scope | Consolidate local scripts into the chosen CI (DR-23) or a documented local pipeline: path-scoped jobs, contract-drift check, authorization matrix and module meta-tests in the required set, static security tools, seeded performance test (500 employees, two years of audit data) with timings against architecture targets, cross-client E2E (web action visible in mobile, deactivation kills both), flake review. |
| Dependencies | P1-I approved. |
| Deliverables | CI configuration or scripts; performance report; test inventory mapped to the testing strategy. |
| Automated tests | The full suite from clean checkout; deliberately broken PRs prove each gate fails (missing route declaration, contract drift, boundary violation, planted secret). |
| Security | Static tools gating; dependency audit gating with waiver file; no secrets in CI configuration. |
| Verification commands | `make test-all` from a fresh clone; CI/script run transcripts; timing report. |
| Exit criteria | Fresh-clone run is green; each intentional break is caught; performance targets met or reported. |
| Gate | **G1**. |

#### P1-K Installation and operations validation (medium)
| Field | Content |
|---|---|
| Scope | `deploy/` templates (systemd units, nginx config, env example, grants SQL), `orgflow_verify_install`, release tarball build script, `upgrade.sh`, backup and restore scripts. Execute the deployment guide on a clean Ubuntu 24.04 VM supplied by the PO, then a backup/restore drill, an upgrade and rollback rehearsal (including a forward-compatible migration), Argon2 parameter benchmark, and correct the docs where reality differs. |
| Dependencies | P1-J approved; PO-provided VM and access arrangement (no credentials in chat). |
| Deliverables | Verified `deploy/`; updated operations docs with a "verified on <date> / <OS>" stamp; transcript with secrets redacted. |
| Automated tests | Install verification script passes; restore verification (row counts, checksum comparison, file metadata check); post-upgrade smoke; failure injection (kill worker/web, full disk warning). |
| Security | Firewall, PostgreSQL local-only, env file permissions, service hardening options, non-root service user, TLS (with a PO-supplied domain or a documented self-signed lab exception), no default credentials, backups encrypted. |
| Verification commands | As written in the deployment guide section 8 checklist; `ss -ltnp`, `systemctl status`, `journalctl` excerpts; `pg_restore --list`; checksum verification. |
| Exit criteria | A person following only the documents reproduces the install; restore and rollback succeed; documents corrected. |
| Gate | **G2** (PO witnesses or reviews the transcript). |

#### P1-L Phase 1 review and sign-off (small)
| Field | Content |
|---|---|
| Scope | Independent review (a separate reviewer agent plus a human reviewer chosen by the PO) of authentication, authorization, audit, module gates and operations; acceptance matrix against section 9 with evidence links; documentation, ADR proposals and memory updated; Phase 2 readiness list and blocking decisions. |
| Dependencies | P1-K approved. |
| Deliverables | Phase 1 completion report; security review report; updated risk register and decision register. |
| Automated tests | Re-run of the entire suite and the install on a fresh VM snapshot. |
| Security | No open high-severity finding; medium findings tracked with owners. |
| Verification commands | `make test-all`, `make check-security`, install checklist re-run. |
| Exit criteria | All 13 acceptance criteria in section 9 evidenced. |
| Gate | **G2** and the PO's explicit start of Phase 2 planning. |

Relative sizing (no calendar commitments until team size is known, DR-25): A small, B medium, C small, D medium, E medium-large, F large, G medium, H large, I medium-large, J medium, K medium, L small.

## 4. Database design considerations
- Phase 1 entities only: Organization, Department, Branch, Employee (basic; plus EmployeeAssignment only if DR-21 approves), User, Role, RolePermission, UserRole (role assignment), RoleAssignmentTarget, session and token tables (hashed, family ID, expiry, revoked_at), LoginEvent, ModuleState, FeatureState, AuditEntry.
- Organization singleton by constraint and service guard. No `tenant_id` anywhere.
- Constraints: acyclic department tree and manager chain; unique employee code; one user per employee; unique role name; unique (role, permission, scope); unique (assignment, target kind, target id); at most one active session family per token hash; token hashes unique.
- Indexes: employee(department_id, branch_id, manager_id, status), trigram search on name/code (assess `pg_trgm`), audit(entity_type, entity_id, at DESC), audit(actor, at DESC), login events(identifier hash, ip, at) for throttling, token hash unique.
- Custom user model from the first migration. Login identifier per DR-18.
- Default roles are seed data, editable except the protected Administrator role.
- DB roles `orgflow_migrator` and `orgflow_app` exist in development too; the audit-table grants are tested.
- Migrations follow the expand/contract rules in database-standards.md.

## 5. API requirements (all under `/api/v1`; every route declares module/feature and permission or an explicit `public`/`authenticated` marker)
| Area | Endpoints (initial set) |
|---|---|
| System | `GET /health`, `GET /system/info` (public, minimal), `GET /me`, schema export (restricted) |
| Auth | `GET /auth/csrf`, `POST /auth/login` (web), `POST /auth/token` (mobile), `POST /auth/token/refresh`, `POST /auth/logout`, `POST /auth/logout-all`, `POST /auth/password/change`; administrator reset action under users; email reset only per DR-18 |
| Organization | `GET/PATCH /organization`, `GET/PATCH /organization/settings` |
| Structure | CRUD `/departments` (tree), `/branches`, `GET /departments/{id}/employees` |
| People | `/employees` list (search, filters by department/branch/status/manager, pagination), detail, create, update, transfer, deactivate; `GET /employees/{id}/reports` |
| Users | `/users`, activate/deactivate, reset-password, link-employee, `/users/{id}/role-assignments` with targets |
| Roles | `/roles`, `/roles/{id}/permissions`, `/permissions` (catalogue from manifests), `GET /users/{id}/effective-access?permission=` (preview using the enforcement code path) |
| Modules | `GET /modules`, `POST /modules/{key}/enable|disable`, `POST /features/{key}/enable|disable` |
| Audit | `GET /audit-log` (cursor pagination, filters, severity filter), `GET /login-history` |

## 6. Web requirements
- Responsive shell; navigation and guards from `/me`; 403/404/update/maintenance pages.
- Auth screens including session expiry and forced password change.
- Screens listed on card P1-H; i18n scaffolding with the languages from DR-12; accessibility baseline (keyboard, labels, contrast).
- Generated API client only; error codes mapped to messages.

## 7. Android and iOS requirements
- Per card P1-I. Expo SDK 58, TypeScript, Expo Router, builds on emulator and simulator, HTTPS-only server connection with confirmation, secure token storage, single-flight refresh, forced logout on revocation, update-required handling, role-aware navigation, directory read-only.
- Push registration code is not written in Phase 1 (DR-07).

## 8. Testing requirements
Per card, plus the cross-cutting rules in [testing-strategy.md](../standards/testing-strategy.md) (sections 3, 3a, 4). Authorization scenarios: authorization-model.md section 9. Authentication scenarios: security-architecture.md section 3a.9.
Seed command with synthetic data only.

## 9. Acceptance criteria (Phase 1 as a whole)
Phase 1 is accepted when ALL hold, each with recorded evidence:
1. A clean checkout builds and passes all tests with the documented commands (listed in AGENTS.md).
2. An administrator can log in on web and mobile and log out; a deactivated user's existing web session and mobile token family stop working on the next request; refresh-token reuse revokes the family.
3. Organization profile, departments (tree), branches and employees can be created, edited, deactivated, listed and searched through API and web; directory and profile are viewable on Android and iOS.
4. Roles with scoped permissions can be created and assigned. With multiple roles the effective scope is the union as specified in authorization-model.md, access targets apply only to their own role assignment, and a user limited to department A or branch B cannot read or write records outside it (automated, including IDOR and write-reference cases).
5. A user cannot escalate privileges (no self-assignment, no sensitive organization scope without the dedicated permission, Administrator role protected) and the last administrator cannot be removed or deactivated, including under concurrency.
6. Modules and features can be enabled/disabled by the Organization Manager; dependency rules are enforced; disabled module/feature requests return the agreed error for API and direct URL regardless of the user's permissions; the dummy modules prove service, job, event and consumer gates; platform services are never directly usable for a disabled consumer; enabling one module never enables another; re-enabling restores access.
7. The route-declaration meta-test fails if a route lacks a module/permission declaration (demonstrated).
8. The audit log records module toggles, role and assignment changes, user activation, password resets and CRUD on org structure/employees with actor and timestamp; the app DB role cannot update or delete audit rows (verified); login history shows success and failure.
9. No `tenant_id` exists in any model; no Docker files exist; no Redis or Celery dependency exists.
10. OpenAPI schema generated, committed, consumed by `api-client`; contract check passes.
11. Install verified on a clean Ubuntu 24.04 VM by following the deployment guide (corrections applied), including backup/restore and upgrade/rollback rehearsals.
12. Independent security review of authentication, authorization, audit and module gates completed with no open high-severity findings.
13. Documentation, ADR statuses (PO-controlled), decision register and `.kiro/memory/` updated; Phase 2 blocking decisions listed.

## 10. Risks and unresolved decisions
| Risk | Impact | Mitigation |
|---|---|---|
| Blocking decisions are late | Start delayed or rework | Decision register is categorized; recommendations can be approved as a batch. |
| drf-spectacular does not officially declare Django 6.1 | Schema generation fails | P1-A spike S1; fallback Django 5.2 LTS (PO decision). |
| TypeScript 7 or generator peer ranges (openapi-typescript `^5`) | Tooling failures | TypeScript pinned ~6.0.3; generator chosen in spike S3. |
| pnpm isolated layout vs Metro | Mobile build fails | Spike S2; fallback hoisted linker. |
| Xcode not selected; iOS 27/Xcode 27 friction | iOS work blocked | PO or developer selects Xcode before P1-A S5 and P1-I; documented prerequisite. |
| Permission/scope model too complex for admins | Poor usability, errors | G2 review at F.1 with real roles; effective-access preview in the UI. |
| Custom token auth bugs | Security | Narrow implementation, tests in 3a.9, independent review in P1-L. |
| P1-F too large | Slippage, shallow testing | Two sub-gates (F.1, F.2); no HTTP work before the resolver passes. |
| No Linux VM available for P1-K | Operations unverified | PO provides a VM before P1-J ends; otherwise Phase 1 cannot close (criterion 11). |
| Scope creep into HR/features | Delay | Anything not on a card is out of scope unless the PO adds it (rule 3.1.4). |
| Team size unknown | Unreliable estimates | DR-25; sizing stays relative. |
| Singleton Organization assumptions leak into code | Harder SaaS conversion later | Access through the `organization` interface only; no global reads scattered across modules. |
