# Architecture (memory summary)

Detail: docs/architecture/. Everything below is PROPOSED until the matching ADR is ACCEPTED.

- Modular monolith: one Django backend, one PostgreSQL DB, local file store behind `FileStorage`, worker process (same code) for jobs.
- Core modules (always on): organization, accounts, people, modules, audit, files, notifications, approvals.
- Optional modules: hr, attendance, leave, payroll, requisitions, tasks, projects, finance, sales, announcements, messaging, documents, calendar, forms. Reports live inside each owning module.
- Hard dependency example: leave -> approvals. Payroll hard-requires people only; Attendance is an optional input source via `AttendanceInputProvider`.
- Boundaries: other modules import only `<module>.interface`; no FKs between optional modules (IDs only); import-linter in CI.
- Request pipeline: authenticate -> module/feature gate -> permission -> scope-aware object lookup (404 if out of scope) -> service -> audit.
- Auth: web session cookie + CSRF (same origin via nginx); mobile opaque access + rotating refresh tokens in Keychain/Keystore; Argon2id.
- API: REST `/api/v1`, OpenAPI, error shape `{error:{code,message,details,request_id}}`, `/me` bootstrap returns permissions + enabled modules.
- Server: Ubuntu 24.04, nginx, gunicorn + worker under systemd, PostgreSQL 18, Let's Encrypt; releases in `/opt/orgflow/releases/<v>` + `current` symlink; no Docker, no Redis, no Node on server.
- Repo: monorepo (backend/, web/, mobile/, packages/api-client, deploy/, scripts/, docs/). Not scaffolded yet.
- Data model: no `tenant_id`; single Organization row; UUIDv7 keys; audit append-only.
- Future SaaS: documentation only (architecture-overview.md section 11).
- Dev environment (2026-12-10): Python 3.12/3.13/3.14, uv, Node 24, pnpm 9, PostgreSQL 18.3, Redis 8.6 (unused), Kiro CLI 2.30.0, Xcode + Android Studio present. Nothing installed or changed.

## Update 2026-12-10 (Phase 0 final review; supersedes the "Core modules" line and related statements above)
- Taxonomy: **platform services** (modules, audit, files, notifications, approvals, jobs): always running, no business function, consumer-gated (usable only for an enabled consuming module/feature). **Core business capabilities**: organization, people, accounts (always on, permission-gated). **Optional modules**: hr, attendance, leave, payroll, requisitions, tasks, projects, finance, sales, announcements, messaging, documents, calendar, forms. `notifications.push` is a configurable feature (DR-40).
- Optional modules no longer hard-depend on approvals/files/notifications; they "consume" them. Only hard dependencies: on `people` and `projects -> tasks`.
- Authorization: union of scopes across roles, no deny rules; access targets (departments/branches) attach to a role assignment, not the user; role administration is organization-scope only in Phase 1; Administrator is an immutable system role. Employee assignment never grants access. See docs/architecture/authorization-model.md.
- Auth specifics: strict refresh rotation with family reuse revocation, no grace window; throttling from LoginEvent (no Redis); admin-initiated reset always available; `/system/info` for mobile server validation. See security-architecture.md section 3a.
- Jobs: PostgreSQL queue judged sufficient for the workload, adopted only if the Phase 2 spike passes; critical work uses domain-row state plus reconciler. See background-jobs.md.
- Version pins (verified 2026-12-10): Python 3.12, Django 6.1.x, TypeScript ~6.0.3 (TypeScript 7 excluded), React 19.3.0, Vite 8.4.x, Expo SDK 58 / RN 0.88.2, Node 24, pnpm 9.15.4. drf-spectacular does not declare Django 6.1 (spike S1; fallback Django 5.2 LTS).
- Phase 1 is strictly sequential milestones with PO gates (plan section 3). HTTP exposure of organization/people moved to P1-F.

## Update 2026-12-10 (revision 2, after PO review; supersedes the Administrator statement in the update above)
- Administrator = fixed installation-management baseline only (authorization-model.md 6a). Business/sensitive permissions (payroll, private HR) only via explicitly assigned roles; new permissions never auto-granted; no self-assignment; union model unchanged, no deny rules. Pending PO approval as DR-10f.
- Enforcement is four gates: API, service, job, consumer. Dependency list finalized in plan 2.4 (no zod, factory_boy, freezegun, pyright, TanStack Router, expo-camera; i18n without a library; Expo required peers, jest-preset 0.88, test-renderer, jsdom listed). Spikes S1..S8 in P1-A. Full Xcode (27.2 installed, not selected) is a prerequisite for iOS checks; Kiro never runs sudo.

## Update 2026-12-10 (P1-A implemented)
- Repo skeleton exists: backend (uv, Django 6.1.4, DRF 3.18, drf-spectacular), web (Vite 8.4, React 19.3.0), mobile (Expo SDK 58, RN 0.88.2, Android only), packages/api-client (@hey-api/openapi-ts generated). Commands in AGENTS.md.
- pnpm needs `auto-install-peers=false` or Expo Router pulls Reanimated/worklets/gesture-handler. TypeScript 6.0.3. MSW 3 uses `onUnhandledFrame`. RN debug builds request ACCESS_LOCAL_NETWORK (debug manifest only).
- Local dev DB roles orgflow_migrator/orgflow_app (no passwords) via scripts/dev-db.sh. `django.contrib.auth` intentionally not installed until the custom user model (P1-E).

## Update 2026-12-10 (iOS deferral and milestone order)
- iOS is outside Phase 1 (deferred, not removed); no Xcode requirement for Phase 1; Phase 1 mobile = Android (Expo SDK 58, emulator AVD present). Web and Android both mandatory; Android first: P1-I before P1-H. The statement above that Xcode is needed for local mobile builds in Phase 1 is superseded.

## Update 2026-12-12 (P1-B)
- backend/orgflow/common: config (fail-fast env), clock, uuid7 (stdlib), BaseModel (abstract), errors (single error shape + handler), logs (JSON, request ID, redaction), middleware (request ID, API headers, access log), pagination.
- backend/orgflow/modules/<key>/manifest.py for 6 platform + 3 core modules; framework in modules/modules (registry validation, InMemoryModuleStateProvider, four gates, route enforcement, DeclaredAutoSchema with x-orgflow-* extensions). Permission checker denies all until P1-F.
- Endpoints: /api/v1/health, /api/v1/system/info (public, throttled 60/min, minimal fields, no org name pending DR-06).
- P1-C: audit.AuditEntry (append-only; app role SELECT/INSERT only via migration audit.0002 and deploy/db-grants.sql), audit.interface.record() in caller's transaction, consumer-gated, masking + truncation, request ID/IP from middleware context.
- P1-D: organization (Organization singleton + DR-12 settings, Department tree with cycle trigger, Branch) and people (Employee with code, placement, manager + cycle trigger). Services audit every write; selectors exclude inactive by default; reports_of/subtree_ids are single recursive CTEs. seed_demo_data (dev/test only).
- P1-E: accounts.User (email login, optional employee link), AuthSession (web cookie or mobile family) + AuthToken (hashed), LoginEvent (history + throttle), PasswordResetToken (SMTP only). SessionService in accounts/sessions.py. Auth classes: session cookie (CSRF enforced) then bearer. GatePermission blocks must_change_password users except views allowing it. AppVersionMiddleware -> 426. Config: ORGFLOW_PUBLIC_URL, ORGFLOW_EMAIL_*.
- P1-F: accounts.Permission/Role/RolePermission/UserRole/RoleAssignmentTarget; authorization.resolve -> ScopeSet (union, sub-depts, targets per assignment, transitive reports, module gate first); ScopePermissionChecker installed into the API gate; Administrator = baseline.py allowlist (27, re-seeded on migrate). Per-method access declarations. 61 API operations (org, departments, branches, employees, users, roles, assignments, sensitive-access, audit-entries, login-events). bootstrap_organization (DR-36).
- P1-G: modules.ModuleState/FeatureState/StateVersion; DatabaseModuleStateProvider (per-process snapshot, token check every ORGFLOW_MODULE_STATE_TTL_SECONDS); toggle services lock + read committed state; /modules admin API; /me has roles, permissions->scopes, enabled modules/features, org basics. 14 optional modules registered as metadata (available=False, no permissions). In-process events (publish after commit; disabled subscribers skipped).
- P1-I: mobile/src/session.ts SessionManager (authFetch wraps generated client; single-flight refresh; wipe on SESSION_REVOKED; 426), serverUrl.ts, discovery.ts, secureStorage.ts (expo-secure-store only), strings.ts (i18n). Expo Router Stack.Protected guards by phase. E2E: Maestro 2.13.0 in ~/.cache/orgflow, flows in mobile/e2e, scripts/e2e-mobile.sh.

## 2026-12-12: Web client (P1-H)
- web/src: api.ts (CSRF header + one retry, ApiError, 401/426/503 events), session.tsx (/me is the session state), permissions.ts (visibility only), strings.ts (i18n, English), pages/ and components/. No tokens in web storage; session cookie is HttpOnly. CSP injected into the build (meta) and sent by vite preview; nginx must send the same header plus frame-ancestors 'none' (P1-K). ORGFLOW_PUBLIC_URL must equal the browser origin or logins fail CSRF.
- make e2e-web = scripts/e2e-web.sh (throwaway DB orgflow_e2e_web, API :8100 with tests.settings_with_dummies, preview :4173).

## 2026-12-12: CI and test tooling (P1-J)
- CI host undecided (DR-23): scripts/ci.sh is the pipeline; a hosted workflow should just call it. List endpoints use page(..., prepare=) to bulk-load related rows; tests/test_query_counts.py guards against N+1. *.log files are gitignored: keep evidence transcripts as .txt.

## 2026-12-12: Deployment layout (P1-K)
- /opt/orgflow/releases/<version>/{backend,web,deploy,venv}; /opt/orgflow/current symlink; /etc/orgflow/orgflow.env (0600 root:root; directory 0750 root:orgflow, superseded 2026-12-15); gunicorn on /run/orgflow/gunicorn.sock; nginx serves web/ and proxies /api. /api/v1/health is liveness only; use manage.py orgflow_verify_install for installation state. No worker unit and no media dir in Phase 1. Backups: age-encrypted pg_dump + manifest of exact row counts (deploy/bin). Upgrade switches back automatically on a failed smoke test; DB restore is never automatic. Only additive migrations are code-rollback safe.

## 2026-12-13: Emulator test harness
- scripts/e2e-mobile.sh and e2e-cross.sh set the emulator-only `hide_error_dialogs` setting and wait for the device to settle; Maestro flows tap "Wait" if a system dialog appears. Cleanup must not stop early under set -e (|| true on pkill/kill), or servers stay on ports 8000/8081.
