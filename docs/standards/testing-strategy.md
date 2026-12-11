# Testing Strategy

Status: PROPOSED. Tools named are candidates approved with the Phase 1 plan. All tests run against local/test
databases only.

## 1. Principles
- Tests accompany every behavior change and bug fix.
- Authorization and module availability are tested as first-class behavior, not as an afterthought.
- Real command output is reported; "should pass" is not evidence.
- Prefer many fast tests at the service/API level; few, stable end-to-end tests for critical journeys.

## 2. Test layers
| Layer | Scope | Tools (candidates) | Runs |
|---|---|---|---|
| Unit | Pure functions, domain rules, calculators (payroll math, leave balance, approver resolution) | pytest | every commit |
| Integration | Services + DB (constraints, transactions, selectors, scope filters, jobs) | pytest-django + PostgreSQL test DB, factory_boy | every commit |
| API | Views, serializers, auth, errors, pagination, filters, OpenAPI conformance | DRF `APIClient`, pytest | every commit |
| Permission | Role/scope matrix, IDOR, escalation | pytest, generated from route registry | every commit |
| Module availability | Disabled module/feature behavior across API, services, jobs, events | pytest | every commit |
| Contract | Committed OpenAPI vs generated; api-client regenerated without diff | CI script | every PR |
| Web unit/component | Components, hooks, forms, permission-aware rendering | Vitest, React Testing Library, MSW | every commit |
| Web E2E | Critical journeys in a real browser against a seeded test backend | Playwright | PR + nightly |
| Mobile unit/component | Screens, hooks, secure storage wrapper | Jest (jest-expo), React Native Testing Library | every commit |
| Android E2E | Critical flows on emulator | Maestro (candidate; verify with Expo SDK 58 in Phase 1 spike) or Detox | nightly/pre-release |
| iOS E2E | Critical flows on simulator | Maestro/Detox | **Deferred beyond Phase 1** (not a Phase 1 requirement; needs a macOS runner when scheduled) |
| Security | Static + dynamic checks | bandit, pip-audit, npm audit, ESLint security rules, OWASP ZAP baseline | CI + pre-release |
| Install/upgrade | Fresh install and upgrade on a clean Ubuntu VM | scripted checklist | each release |
| Backup/restore | Restore drill | scripted checklist | each release + quarterly in production |

## 3. Permission tests (mandatory)
Generated from the route registry so a new endpoint cannot ship untested:
- Anonymous -> 401.
- Authenticated without permission -> 403 `PERMISSION_DENIED`.
- Deactivated user (existing session/token) -> 401.
- Permission with scope `own` / `department` / `branch` / `organization`: allowed in scope, 404 out of scope.
- IDOR: for each detail/action route, access an object in another department/branch/owner.
- Escalation: user cannot grant a role/permission they lack, cannot edit their own role, cannot deactivate the last admin.
- Write-reference scope: cannot reference an out-of-scope employee/department in payloads.
- Sensitive field exposure: responses for lower roles omit salary/private fields.

## 3a. Scope resolution and authentication tests (mandatory)
The scenarios are specified in [authorization-model.md section 9](../architecture/authorization-model.md) (resolver unit tests, union semantics, targets bound to assignments, escalation, audit events,
list/detail parity) and [security-architecture.md section 3a.9](../architecture/security-architecture.md) (web session and CSRF, mobile token rotation and reuse detection, deactivation, throttling, reset, storage and logging, server-URL validation, version compatibility).
They are implemented in P1-E and P1-F and gated by the milestone exit criteria in the Phase 1 plan.
Administrator separation (authorization-model.md section 6a, tests 12 and 16 to 23) is mandatory: the Administrator permission set equals the reviewed baseline and contains no business or sensitive permission; registering new permissions never changes any role's grants (upgrade snapshot test); a bootstrap administrator is denied on every business-data route in the authorization matrix; sensitive grants need `accounts.role.grant_sensitive`, are audited at security severity and cannot be self-assigned.

## 3b. Toolchain compatibility and reproducibility tests (P1-A)
Every compatibility claim that metadata does not prove is tested by a spike with a stated fallback (Phase 1 plan P1-A, spikes S1 to S8): pytest-django with the selected Django, drf-spectacular schema validation, django-stubs type checking, the OpenAPI generator under the pinned TypeScript, ESLint and typescript-eslint, Vitest with jsdom and Testing Library, Jest with jest-expo and the React Native test renderer, Metro with pnpm, Expo peer dependencies (`npx expo install --check`, `npx expo-doctor`) and the Android emulator. iOS simulator and build checks are not part of Phase 1 (deferred); they are reported NOT RUN / DEFERRED, never as passed. `make check-lockfiles` proves frozen installs reproduce the committed lockfile baselines.

## 4. Module and feature availability tests (mandatory)
1. **Meta-test**: every URL pattern, task and event handler declares a module (and feature if applicable); failure
   lists the offenders.
2. **Per-module disabled test**: for every route of module M with M disabled: authenticated user with full
   permissions receives `403 MODULE_DISABLED` for list, detail, create, update, action and file download routes. Same for
   disabled features (`FEATURE_DISABLED`) while the module stays enabled.
3. **Direct URL / API**: requests by URL and by API client with a valid token and CSRF token are blocked identically;
   a user who is an administrator is still blocked (permissions do not override availability).
4. **Background work**: a queued task of a disabled module is skipped and recorded; scheduled jobs do not run; events do not invoke disabled-module handlers.
5. **Isolation**: with each single optional module disabled, the test suites of all other modules still pass
   (matrix run; at minimum each module disabled alone, and "all optional modules disabled").
6. **Dependency rules**: enabling a module without its hard dependency fails; disabling a module that others require fails; soft dependency
   toggles do not block.
7. **Payroll without Attendance**: complete payroll run using manual, CSV and Excel sources with Attendance disabled; the `attendance-module` source is unavailable and hidden but not an error elsewhere.
8. **Re-enable**: data from before disabling is intact and accessible.
9. **Notifications**: none created for disabled modules.
10. **Cache**: state change takes effect for all workers within the stated TTL; tested with two processes.
11. **Consumer gate (platform services)**: `POST /files/` with a purpose belonging to a disabled module is rejected; with all file-using modules disabled no upload succeeds;
    approvals workflow configuration for a disabled module's subject type is rejected; the approver inbox and notification list omit items of disabled modules; notifications are not created for a disabled source;
    with `notifications.push` off nothing is sent and device registration returns `FEATURE_DISABLED`. Enabling Leave alone never enables Requisitions, Finance or Forms.
12. **Platform services stay available**: with every optional module disabled the application still starts, authenticates, audits and serves core capabilities.
13. **Background jobs** (Phase 2, see background-jobs.md section 7): idempotent double execution of every task, skip-and-record for disabled modules, crash recovery with `kill -9`, reconciler re-enqueue of `queued` rows.

## 5. Critical workflow tests (API-level and E2E)
- Login (web session, mobile token), refresh rotation and reuse detection, logout, deactivation revokes sessions.
- Create department/branch/employee/user, assign role, scope enforcement.
- Enable/disable module and observe clients' navigation change and API blocks.
- (Later phases) leave application -> multi-level approval -> balance update; attendance check-in/correction; payroll import -> preview -> commit -> run -> payslip; expense claim -> approval; quotation -> invoice PDF; announcement read status; message delivery.

## 6. Web tests
Component and hook tests with MSW mocking the OpenAPI-typed API; accessibility checks (axe) on key screens;
Playwright journeys: login, directory search, role assignment, module toggle. Visual regression is not required initially.

## 7. Android tests (iOS tests are deferred beyond Phase 1)
- Unit/component via Jest.
- E2E smoke on the Android emulator: install, enter server URL, login, directory, role-aware navigation,
  logout, forced re-login on 401 `SESSION_REVOKED`, update-required screen on 426.
- Manual device test checklist per release: push receipt (real devices), location permission flows, background/foreground token refresh, poor network and offline retry (idempotent calls), file upload from camera/gallery.
- Android builds run in CI/pre-release and failures block release. iOS builds and tests are added when the PO schedules iOS; they are not part of Phase 1 gates.

## 8. Data and fixtures
- Synthetic data only. A seed command creates a demo organization with departments, branches, roles and users for
  tests and demos (Phase 1).
- Factories per module; no shared mutable fixtures.

## 9. Quality gates
- Backend coverage target 85% for services/selectors, 100% of permission-matrix and module-gate tests green.
  (Targets proposed.)
- Zero high/critical findings from `pip-audit`/`npm audit` at release (waivers recorded).
- Lint, format and type checks pass.
- No test depends on wall-clock time or network (freeze time, mock gateways).

## 10. Performance checks
- Query-count assertions on list endpoints (no N+1).
- Seeded dataset of 500 employees/2 years: key list endpoints and payroll run timed against targets (architecture overview).
