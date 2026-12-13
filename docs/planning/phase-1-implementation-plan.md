# Phase 1 Implementation Plan: Core Organization Platform

Status: ACTIVE. Revised 2026-12-10 after the Phase 0 final review, after the PO's review of the decision brief (revision 2) and after the P1-A G1 approval (revision 3). **Phase 1 is under way: P1-A is approved at G1. On 2026-12-11 the PO authorized P1-B and the remaining Phase 1 milestones (decision-register.md Part H, "Phase 1 implementation authorization"), with gate reviews in a comprehensive review after Phase 1; nothing is merged into `main` without PO approval.** *(Status sentence updated 2026-12-12; it previously said no milestone after P1-A was authorized.)*

**Revision 3 (2026-12-10, after the P1-A G1 approval):** P1-A is approved at G1 with a conditional exit for the unexecuted iOS checks. iOS is deferred beyond Phase 1 (not removed from the product direction); Phase 1 mobile means Android. Web and Android are both mandatory Phase 1 clients and Android has the higher implementation priority, so milestone P1-I (Android) now precedes P1-H (Web) (section 3.3). Nothing else in scope changed.

| Milestone | Status (2026-12-10) |
|---|---|
| P1-A | **APPROVED at G1** (conditional exit: S5-iOS NOT RUN / DEFERRED). Report: phase-1-milestone-reports/P1-A.md |
| P1-B | **Authorized by the PO on 2026-12-11 (decision-register.md Part H, "Phase 1 implementation authorization").** Implemented on branch `feature/orgflow-phase1-p1b`; report phase-1-milestone-reports/P1-B.md; awaiting PO review (not merged). |
| P1-C | Implemented 2026-12-12 on `feature/orgflow-phase1-p1c` (stacked on P1-B); report phase-1-milestone-reports/P1-C.md; awaiting PO review. |
| P1-D | DR-12, DR-20, DR-21 and DR-11 approved 2026-12-12 (Part H). Implemented on `feature/orgflow-phase1-p1d` (stacked); report phase-1-milestone-reports/P1-D.md; awaiting PO review. |
| P1-E | Implemented on `feature/orgflow-phase1-p1e` (stacked); report phase-1-milestone-reports/P1-E.md; G2 demonstration pending. |
| P1-F | F.1 and F.2 implemented on `feature/orgflow-phase1-p1f` (stacked); report phase-1-milestone-reports/P1-F.md; two G2 reviews pending (example roles). |
| P1-G | Implemented on `feature/orgflow-phase1-p1g` (stacked); report phase-1-milestone-reports/P1-G.md; G2 demonstration pending. |
| P1-I (Android) | Implemented on `feature/orgflow-phase1-p1i` (stacked); report phase-1-milestone-reports/P1-I.md; G2 (PO runs the app) pending. |
| P1-H (Web) | Implemented on `feature/orgflow-phase1-p1h` (stacked on P1-I); report phase-1-milestone-reports/P1-H.md; G2 (PO runs the web app) pending. |
| P1-J (Cross-client tests and CI) | Implemented on `feature/orgflow-phase1-p1j` (stacked on P1-H); report phase-1-milestone-reports/P1-J.md; started before the G2 approvals of P1-H and P1-I under the 2026-12-11 authorization (assumption flagged to the PO); G1 pending. |
| P1-K (Installation and operations validation) | Built and rehearsed **locally** on `feature/orgflow-phase1-p1k` (stacked on P1-J); report phase-1-milestone-reports/P1-K.md. **Not complete:** the Ubuntu 24.04 VM run needs a PO-provided VM. |
| P1-L (Review and sign-off) | Review done on `feature/orgflow-phase1-p1l` (stacked on P1-K); report phase-1-milestone-reports/P1-L.md and phase-1-security-review.md. **Phase 1 is not ready for sign-off**: criterion 11 (VM install) is unmet and the human review is pending. |

**Approval record (2026-12-10, details in decision-register.md Part H, which is the authoritative record):** the PO approved DR-24, DR-02 (with the Django 5.2 LTS fallback if spike S1 fails), DR-01, DR-34, DR-42 and the section 2.4 dependency list (revision 2); authorized P1-A execution; and approved **P1-A at G1 ("Approve all")** with the conditional exit: **S5-iOS is NOT RUN / DEFERRED, not passed**. iOS is deferred beyond Phase 1, not removed from the long-term product direction, and **Xcode selection is not required for Phase 1**. The approvals above do not authorize P1-B or any later milestone.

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
4. Android mobile application foundation (Expo app, server URL configuration, auth, secure storage, role-aware navigation). **Android is the highest implementation priority; the web application is also mandatory in Phase 1 and its approved scope is not reduced.**
5. Authentication (web session, mobile tokens, deactivation/revocation, throttling, password reset by administrator, login history).
6. Organization profile and settings.
7. Departments, branches, hierarchy.
8. Employee directory foundation (basic employee record; HR detail is Phase 2).
9. User management foundation.
10. Roles and permissions foundation (scoped grants, union resolution, role-assignment access targets, installation-management-only Administrator role, explicit assignment of sensitive permissions).
11. Module and feature configuration foundation (registry with platform/core/optional kinds, state, four gates, admin UI).
12. Audit foundation (append-only audit service, login history, administrative-action audit).

Catalogue items covered: ORG-01..06, MOD-01..06, USR-01..08, SEC-01..08 (SEC-09 partly), INT-01, INT-02, INT-04, RPT-01 (basic).

Out of Phase 1: **iOS (all iOS implementation, native builds, simulators and tests; deferred, not removed from the long-term product direction)**, files, notifications/push, approvals engine, jobs, HR detail, any optional business module, PDF, import/export (except a CSV export of the directory only if the PO adds it),
additional work assignments (unless DR-21 approves them), delegated (non-organization) role administration, MFA, self-service password reset by email (unless DR-18 selects it and SMTP is in scope).
Test-only dummy modules (`dummy_a`, `dummy_b`, `dummy_platform`) exist solely to prove gates and are excluded from production registries.

## 2. Dependencies
### 2.1 Decisions that block starting (full text in [decision-register.md](decision-register.md))
Each is a recommendation until the PO approves it. Kiro must not start the milestone listed under "needed by" without the PO's recorded answer.

| DR | Topic | Needed by | PO input or approval |
|---|---|---|---|
| DR-24 | Python version (rec. 3.12) | P1-A | **APPROVED by the PO 2026-12-10** |
| DR-02 | Django line (rec. 6.1, then 6.2 LTS) | P1-A | **APPROVED by the PO 2026-12-10** |
| DR-01 | Web framework (rec. Vite SPA) | P1-A | **APPROVED by the PO 2026-12-10** |
| DR-34 | JS tool pins (TypeScript ~6.0.3, React 19.3.0, ...) | P1-A | **APPROVED by the PO 2026-12-10** |
| DR-40 | Platform/core taxonomy (DR-40a) and `notifications.push` configurable (DR-40b) | P1-B | **APPROVED by the PO 2026-12-10** |
| DR-09 | Disabled-module response (403 `MODULE_DISABLED` / `FEATURE_DISABLED`; order: authentication, module gate, feature gate, permission) | P1-B | **APPROVED by the PO 2026-12-10** |
| DR-12 | Locale, currency, timezone, language | P1-D | **PO input** |
| DR-20 | Hierarchy model | P1-D | Approval |
| DR-21 | Branch/department semantics and additional work assignments | P1-D | **PO input** |
| DR-11 | Employee/user relation | P1-D | Approval |
| DR-05 | Auth scheme | P1-E | Approval |
| DR-18 | Login identifier, email availability, reset | P1-E | **PO input** |
| DR-10 (a to f) | Permission and scope model, including the revised Administrator design (f) | P1-F | Approval (use real example roles) |
| DR-36 | First-administrator bootstrap | P1-F | Approval |
| DR-06 | Mobile distribution and server URL model; store account ownership (Google Play for Phase 1; Apple account ownership is deferred with iOS) | P1-I (Android) | **PO input** |
| DR-42 | Milestone approval gates (this plan) | P1-A | **APPROVED by the PO 2026-12-10** |

### 2.2 Decisions that do not block Phase 1
DR-03/04 (jobs, Redis; before Phase 2), DR-07/08 (push, mobile build pipeline; before Phase 2), DR-13/14 (OS and proxy: Ubuntu 24.04 + nginx assumed), DR-15..17, DR-19, DR-22, DR-23, DR-25..33, DR-35, DR-37..39, DR-41, DR-43 (responsibility for client-server installation, upgrades, maintenance and support; needed by P1-K, not by P1-A).

### 2.3 External dependencies and machine prerequisites
Read-only inspection of the developer machine on 2026-12-10 (nothing was changed): Python 3.12.13 (3.13 and 3.14 also installed; 3.14 is the default), uv, Node 24.15.0, pnpm 9.15.4, PostgreSQL 18.3 (running), Android Studio with Android SDK, emulator and an AVD named `Medium_Phone_API_37.0`.

**Android prerequisites (used in P1-A, needed again in P1-I):** a JDK (Android Studio's bundled JDK works; `JAVA_HOME` is set per command, never as machine configuration), `ANDROID_HOME`, the emulator and AVD above. Gradle and Android dependencies download on first build.

**iOS is deferred beyond Phase 1 (PO decision at the P1-A G1 gate, decision-register.md Part H).** No iOS implementation, native build, simulator, `xcrun`/`xcodebuild` use, iOS E2E or iOS acceptance requirement exists in Phase 1, and **selecting the full Xcode developer directory is not a prerequisite for any Phase 1 milestone**. The earlier "BLOCKED without Xcode" table is withdrawn. iOS remains a future first-class OrgFlow client; when the PO schedules it, a plan revision will add the iOS tooling prerequisites back.

Other prerequisites: a Linux VM running Ubuntu 24.04 for P1-K, provided by the PO (local VM or a VPS the PO controls); Kiro does not provision servers or request credentials; if none is available P1-K cannot complete. Google Play developer account ownership is part of DR-06; no store account is needed for Phase 1 emulator builds.

### 2.4 Dependency list (revision 2): APPROVED by the PO on 2026-12-10
Versions are the registry values found on 2026-12-10 turned into constraints; the **lockfiles** hold the exact resolved versions. Nothing is installed. Anything not listed (other than transitive packages recorded in the lockfiles) needs a separate request. Retained removals from the decision brief: zod, factory_boy, pyright, TanStack Router, a second axe wrapper, expo-camera/QR, and (new, justified below) freezegun.

**Lockfile and exact-version rules**
1. `uv.lock` and `pnpm-lock.yaml` are committed. They record exact versions and integrity hashes of every direct and transitive package.
2. JavaScript top-level packages are saved exactly (`save-exact=true` in `.npmrc`); Expo-managed packages use the versions `npx expo install` selects for SDK 58; the `packageManager` field pins pnpm 9.15.4; `engines` pin Node (`>=24.3 <25`).
3. All installs in scripts and CI use frozen modes: `uv sync --frozen` and `pnpm install --frozen-lockfile`. For servers, the release artifact carries a hash-pinned requirements export (`uv export --frozen --format requirements-txt --hashes`) installed with `pip install --require-hashes`.
4. P1-A test (`make check-lockfiles`): from a clean clone, frozen install, then `pnpm list --recursive --depth 0 --json` and `uv pip freeze` must equal the baselines stored in the milestone report; any drift fails the check. `npx expo install --check` must report nothing to fix.
5. P1-A produces a **dependency report** (direct and transitive counts, licenses via `pnpm licenses list` and package metadata, audit results) attached to the milestone report.

**Backend runtime**
| Package | Constraint | Notes |
|---|---|---|
| Django | `>=6.1,<6.2` (DR-02) | Fallback 5.2 LTS (PO decides) |
| djangorestframework | `>=3.18,<3.19` | |
| drf-spectacular | `>=0.30,<0.31` | Spike S1 |
| psycopg | `>=3.3,<3.4` | Development: extra `binary`. Production: `binary` or `c`, decided by S1 and P1-K |
| argon2-cffi | `>=25.1,<26` | Required by Django's Argon2 hasher |
| gunicorn | `>=27.0,<28` | |

**Backend development**
| Package | Constraint | Notes |
|---|---|---|
| pytest | `>=9.2,<10` | |
| pytest-django | `>=4.14,<5` | **Declares Django only up to 6.0. Explicit test in S1** |
| ruff | `>=0.17,<0.18` | |
| mypy | `>=2.4,<3` | The single type checker (pyright dropped) |
| django-stubs | `>=6.1,<6.2` (with its `compatible-mypy` extra) | Needed for useful Django type checking; declares Django 6.1 |
| djangorestframework-stubs | `>=3.18,<3.19` | |
| import-linter | `>=2.17,<3` | |
| bandit | `>=1.9,<2` | |
| pip-audit | `>=2.10,<3` | |
| pre-commit | `>=4.7,<5` | Hook runner |
Removed: factory_boy (declares Django only to 5.1; tests use small helper functions), freezegun (no documented requirement justifies it: time-dependent behavior is tested through one injectable clock function `common.clock.now()` used by services, which also makes expiry and throttling logic explicit), pyright (one checker is enough).

**Web runtime**
| Package | Constraint | Notes |
|---|---|---|
| react, react-dom | `19.3.0` exact | Same as Expo SDK 58 |
| react-router | `>=8.5,<9` | Chosen router (TanStack Router dropped) |
| @tanstack/react-query | `>=5.108,<6` | |
| react-hook-form | `>=7.93,<8` | |
Removed: zod. Internationalization: no library; a typed message dictionary and the built-in `Intl` APIs (revisit only if DR-12 needs more).

**Web development**
| Package | Constraint | Notes |
|---|---|---|
| typescript | `~6.0.3` | 7.x excluded |
| @types/react, @types/react-dom | `~19.3.0` | Required companions |
| vite | `>=8.4,<8.5` | |
| @vitejs/plugin-react | `>=6.3,<7` | |
| vitest | `>=5.1,<6` | |
| jsdom | `>=31,<32` | **Web DOM test environment** (chosen over happy-dom; S6 confirms; happy-dom is the fallback) |
| @testing-library/react | `>=16.3,<17` | |
| @testing-library/dom | `>=10.4,<11` | Required peer of @testing-library/react 16 |
| msw | `>=3.0,<4` | |
| @playwright/test | `>=1.65,<2` | Browser binaries downloaded by `playwright install chromium` into a cache outside the repo |
| @axe-core/playwright | `>=4.14,<5` | Only axe wrapper |
| eslint | `>=10.16,<11` | |
| @eslint/js | `>=10,<11` | ESLint 10 flat config base |
| typescript-eslint | `>=8.75,<9` | |
| eslint-plugin-react-hooks | `>=7.1,<8` | Justification: hook-correctness lint is a documented standard (react rules); a missing dependency array is a security-relevant stale-data bug class here |
| prettier | `>=3.10,<4` | |
| globals | only if the ESLint config needs it (S4) | Reported if added |

**Mobile runtime** (Expo SDK 58 managed set; exact versions come from `npx expo install` and the lockfile)
| Package | Version per SDK 58 | Notes |
|---|---|---|
| expo | `~58.1.2` | |
| react | `19.3.0` | Same as web |
| react-native | `0.88.2` | |
| expo-router | `~58.0.35` | |
| expo-secure-store | `~58.0.4` | Token storage |
| expo-linking | `~58.0.17` | **Required peer of expo-router**; also used for invite links |
| expo-constants | `~58.0.16` | **Required peer of expo-router** |
| react-native-screens | `~4.31.0` | **Required peer of expo-router** |
| react-native-safe-area-context | `~5.11.1` | **Required peer of expo-router** |
| @expo/metro-runtime, @expo/log-box | as resolved by `expo install` | **Required peers of expo-router** per registry metadata |
Peers declared **optional** by expo-router and left out of Phase 1: react-native-reanimated, react-native-worklets, react-native-gesture-handler, @react-native-masked-view/masked-view, expo-symbols, @expo/ui, react-native-web, mobile react-dom, expo-camera. The Expo default template includes some of these (reanimated 4.7.1, worklets 0.13.0, gesture-handler ~3.3.0, and others). If S5 shows the minimal set does not work, Kiro requests approval for exactly the additional packages; it does not add them silently.

**Mobile development**
| Package | Constraint | Notes |
|---|---|---|
| jest-expo | `~58.0.16` | |
| jest | `>=30,<31` | jest-expo accepts 29 or 30; fallback 29 (S7) |
| @react-native/jest-preset | `~0.88.1` | **Required peer of jest-expo**; npm `latest` is 0.89.0, which is the wrong line for RN 0.88 |
| @testing-library/react-native | `>=14.1,<15` | |
| test-renderer | `>=1.3,<2` | **React Native test renderer: required peer of @testing-library/react-native 14** |
| typescript, @types/react | same as web | One version across the workspace |
| E2E tool | Maestro (command-line program) or Detox, decided in P1-I | Fallback if neither works on the Android emulator: a scripted manual smoke checklist executed on the Android emulator with recorded evidence (PO must approve this fallback) |

**Shared and tooling**
| Item | Constraint | Notes |
|---|---|---|
| OpenAPI to TypeScript generator | Try `@hey-api/openapi-ts` `>=0.99,<1` first (declares TypeScript >=6.0, Node >=22.18); alternatives `openapi-typescript` 7.13 (declares TypeScript ^5 only) or `orval` 8.52 | S3 keeps exactly one |
| pnpm | 9.15.4 (installed) | |
| uv | installed version recorded in the report | |
| Secret scanner | gitleaks (standalone program, install needs PO approval); fallback: a minimal pre-commit regex hook written in the repo (no new package) | |

## 3. Implementation order and milestone governance

### 3.1 Rules (binding for Kiro)
1. Milestones run **strictly in order**: A, B, C, D, E, F, G, **I (Android), H (Web)**, J, K, L. No work for milestone N+1 starts before milestone N has passed its exit criteria **and** the PO has approved its gate. Parallel work needs the PO's explicit written permission at a gate.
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

**Order change 2 (Android-first, 2026-12-10).** The PO approved Android as the highest implementation priority, with web also mandatory in Phase 1. The original order placed P1-H (Web) before P1-I (Mobile), and P1-I listed "P1-H approved" as a dependency. The dependency graph was examined:
- P1-I's technical needs are the backend contract only: `GET /system/info` (P1-B), authentication and token endpoints and password change (P1-E), directory, profile and user APIs (P1-F.2), `/me` with enabled modules and effective permissions (P1-G), the committed OpenAPI schema and generated client (`packages/api-client`, P1-A onward) and the server-URL and distribution decision DR-06. None of these is produced by P1-H. The web milestone delivers web screens only; it creates no shared package, API or configuration used by the mobile app. Test data for Android E2E comes from the seed and bootstrap commands (P1-D, P1-F) and API calls, not from the web admin screens.
- Therefore **P1-I depends on P1-G and DR-06, not on P1-H**. The "P1-H approved" dependency was an ordering preference, not a technical need, and is removed. No acceptance criterion was weakened by this.
- The web application keeps its full approved scope and both G2 gates. P1-H follows P1-I and needs P1-G (technical) and P1-I approved (sequence rule 3.1.1). **P1-J requires both P1-H and P1-I approved.**
- Sequencing effect: web delivery moves after Android; if the PO wants web work to run in parallel with Android, that needs the PO's written permission under rule 3.1.1.
- One watch item: the Android milestone is the first to use the generated client against the full authenticated API. If it exposes a contract gap, the fix is made in the owning backend milestone's area under a PO-approved change, not by pulling web work forward.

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
`make setup`, `make lint` (ruff, ESLint, Prettier check), `make typecheck` (mypy with django-stubs, `tsc --noEmit` per package), `make check-boundaries` (`lint-imports`), `make test-backend` (`uv run pytest backend`),
`make test-web` (`pnpm --filter web test`), `make test-mobile` (`pnpm --filter mobile test`), `make test-contract` (runs `scripts/check_contract.sh`: validates the schema with warnings as errors, exports the schema and generates the client into a temporary directory, never writing the committed files, fails if either differs from the committed copy, if the generator or the export fails or produces no output, or if the client does not type-check, then removes the temporary directory; `make schema` is the only command that regenerates the committed files; revised 2026-12-11 for findings F-02 and F-03),
`make check-security` (`bandit`, `pip-audit`, `pnpm audit --prod`), `make e2e-web`, `make e2e-mobile` (Android emulator only in Phase 1), `make test-all`. Each card lists the subset that applies.

### 3.6 Milestones

#### P1-A Repository, tooling and compatibility spikes (relative size: small to medium)
| Field | Content |
|---|---|
| Status | **APPROVED at G1 on 2026-12-10** (decision-register.md Part H). **Conditional exit:** the iOS part of S5 was NOT RUN / DEFERRED because iOS is outside Phase 1; it is recorded as deferred, not as passed. The text below is the original card; iOS items in it no longer apply to Phase 1. Report: phase-1-milestone-reports/P1-A.md |
| Scope | Create the monorepo layout from repository-strategy.md (empty packages only). uv project and pnpm workspace. Lint/format/type configs, Makefile, pre-commit with secret scan, `.python-version` (3.12), `engines` pins, `.npmrc` with `save-exact`, lockfiles. Local CI scripts. **Spikes** (results and pinned versions go in the report; each spike states its fallback): **S1 backend stack**: Django 6.1 + DRF + drf-spectacular + psycopg + argon2-cffi + gunicorn on Python 3.12 against PostgreSQL 18, with the migrator/app role split: (i) schema generated and validated with warnings as errors; (ii) **pytest + pytest-django with the selected Django version**: test database creation on PostgreSQL 18, `django_db` and `transaction=True` tests, `--reuse-db`/`--create-db`, the `client` and `rf` fixtures, DRF `APIClient`, the `settings` fixture, and a failing test that must fail for the right reason; (iii) Django `Argon2PasswordHasher` hash/verify; (iv) gunicorn serves the skeleton's `/health`; (v) psycopg `binary` works on this machine (the source-built `c` variant is tested on Ubuntu in P1-K); (vi) mypy with django-stubs and djangorestframework-stubs type-checks the skeleton. Fallbacks: drf-spectacular or pytest-django fail on 6.1: Django 5.2 LTS (pytest-django declares 5.2; **pre-approved by the PO under DR-02**, reported in the milestone report); stubs fail: strict typing only for non-Django modules, PO informed. **S2 JavaScript workspace**: pnpm 9.15.4 workspace with a Vite web app and an Expo SDK 58 app, a single React 19.3.0 (`pnpm why react`), Metro resolving a workspace package; fallback `node-linker=hoisted`. **S3 API client generation**: generator (first candidate @hey-api/openapi-ts) turns the S1 schema into types and a client that type-checks under TypeScript ~6.0.3 and is imported by both web and mobile; fallback chain openapi-typescript, then orval. **S4 lint**: ESLint 10, typescript-eslint, react-hooks plugin and Prettier run on web, mobile and packages under TypeScript ~6.0.3; fallback ESLint 9. **S5 mobile**: minimal Expo Router app (required peers only) launches on the Android emulator (AVD present); `npx expo install --check` and `npx expo-doctor` are clean. (Original card also required the iOS simulator and an iOS JavaScript export: NOT RUN / DEFERRED, iOS is outside Phase 1.) Fallback for missing peers: request approval for exactly the extra packages. **S6 web test stack**: Vitest + jsdom + React Testing Library + @testing-library/dom + MSW render a component using react-router, TanStack Query and react-hook-form under React 19.3.0; Playwright (chromium) with @axe-core/playwright runs against the built page; fallback happy-dom. **S7 mobile test stack**: Jest 30 + jest-expo + @react-native/jest-preset 0.88 + @testing-library/react-native + test-renderer render a component and mock expo-secure-store; fallback Jest 29. **S8 repo tooling**: import-linter fails on a deliberate violation; pre-commit hooks run; the secret scanner blocks a planted fake secret; bandit, pip-audit and `pnpm audit` run. |
| Not covered by any spike in P1-A (explicitly deferred, each with an owner milestone) | psycopg `c` build and Argon2 timing on Ubuntu, gunicorn behind nginx (P1-K); Procrastinate on Django 6.1 and transactional enqueue (Phase 2 queue spike, background-jobs.md section 7); Maestro/Detox on both platforms and Java requirement (P1-I, fallback in 2.4); generator behavior on the full production schema (re-run in P1-F and P1-J); Playwright and Expo upgrades beyond the pinned versions (not in scope). |
| Dependencies | PO decisions DR-24, DR-02, DR-01, DR-34, DR-42; approval of section 2.4; (original card: for S5-iOS the full Xcode had to be selected by the PO; no longer applicable, iOS is deferred). |
| Deliverables | Repo skeleton; `Makefile` (including `make check-lockfiles`); configs; `docs/planning/phase-1-milestone-reports/P1-A.md` containing every spike result, the **final pinned version list**, the dependency report and lockfile baselines; AGENTS.md "Commands" section filled with verified commands. |
| Automated tests | One trivial passing test per runner (pytest with pytest-django, Vitest, Jest); the S1 pytest-django scenarios above as real tests; `manage.py check` and `makemigrations --check` clean; boundary linter runs on the skeleton and fails on a violating fixture; `make check-lockfiles` passes from a clean clone and fails after a deliberate lockfile edit (demonstrated). |
| Security | Lockfiles with hashes committed; frozen installs only; secret scanner blocks a planted fake secret (demonstrated, then removed); `.env*` ignored; `make check-security` runs (waivers recorded); no dependency outside 2.4. |
| Verification commands | `make setup && make lint && make typecheck && make test-all && make check-lockfiles`; `git ls-files \| grep -Ei 'docker\|compose'` (must be empty); `grep -R "tenant_id" backend web mobile packages` (must be empty); `uv run python -c "import sys;print(sys.version)"` shows 3.12; `npx expo install --check`; `npx expo-doctor`; (original card also listed the read-only `xcode-select -p` check for iOS evidence; not applicable). |
| Exit criteria | All commands pass; every spike passes or has a PO-approved fallback; **S5-iOS passes, or the PO has approved in writing a conditional exit** (approved at G1 on 2026-12-10 as NOT RUN / DEFERRED; the former hard stop before P1-I no longer applies because iOS is outside Phase 1); pins listed; lockfile determinism demonstrated; AGENTS.md commands verified from a clean clone. |
| Gate | **G1**. PO approves the pinned versions, the dependency report and any spike fallback or conditional exit. |

#### P1-B Backend foundation and module framework (medium)
| Field | Content |
|---|---|
| Status | **Authorized 2026-12-11; implemented 2026-12-12** on `feature/orgflow-phase1-p1b` (report P1-B.md). Gate G1 open for the PO. |
| Scope | Django project; settings from environment with fail-fast validation; PostgreSQL connection (`orgflow_app`/`orgflow_migrator` split also in dev); structured logging with request ID and secret redaction; uniform error handler and error codes; pagination classes; UUIDv7 helper and base model; `GET /health`; `GET /system/info`; OpenAPI export. **Module framework**: manifests with `kind` (platform/core/optional), `requires`, `optional`, `consumes`, features, permissions (with `sensitive`); registry validation at startup; gate decorators and DRF permission class (API gate, service gate, job gate, consumer gate) driven by a `ModuleStateProvider` interface with an in-memory/test provider; route-declaration enforcement (every route declares module/feature and a permission or an explicit `public`/`authenticated` marker). Test-only dummy modules. |
| Dependencies | P1-A approved; DR-40, DR-09. |
| Deliverables | Backend skeleton and `common/` package; module framework package; manifests for platform and core modules (metadata only); `/health`, `/system/info`; committed OpenAPI file; module README. |
| Automated tests | Registry validation (cycle, unknown key, platform in `requires`, duplicate purpose, optional-to-optional hard dependency); gate decorators for API/service/job/consumer with dummy modules including "enabling `dummy_a` does not enable `dummy_b`"; route-declaration meta-test fails on an undeclared route (demonstrated); error-shape contract tests; config validation (missing secret, DEBUG true in production mode rejected); redaction test; health and system-info shape; import-linter contract (boundary violation fails). |
| Security | `DEBUG` false by default; secret key and allowed hosts required; security headers; no stack traces in responses; request logs carry no bodies for auth routes; `/system/info` exposes only the minimal fields; app DB role has no DDL. |
| Verification commands | `make lint typecheck check-boundaries test-backend test-contract check-security`; `curl -s localhost:8000/api/v1/health` and `/system/info` against the dev server; run the app with a bad env and confirm it refuses to start. |
| Exit criteria | All tests pass; meta-test proven to fail on a bad route; schema validates with zero warnings; no model beyond base infrastructure yet. |
| Gate | **G1**. |
| PO scope clarification (decisions D-5 and D-6, recorded 2026-12-11 in decision-register.md Part H; **P1-B is still not started and not authorized**) | **This card authorizes, for P1-B:** the module manifest; registry validation; the `ModuleStateProvider` interface; the in-memory/test provider; the four module/feature gates (API, service, job, consumer); route-declaration enforcement. **Excluded from P1-B (they stay in P1-G, card below):** database `ModuleState` and `FeatureState` tables; a database-backed module-state provider; enable/disable services and dependency rules; organization-level module configuration; a module-toggle administration API. ADR-008 stays ACCEPTED with its existing limited scope (DR-40a, DR-40b, DR-09); this clarification does not broaden it. **UUIDv7 helper (approved design):** a small helper in `common/` using only the Python standard library; no new dependency (Python 3.12 has no `uuid.uuid7`); RFC 9562 layout (48-bit big-endian Unix millisecond timestamp, version 7, 12 random bits, variant `10`, 62 random bits); no strict monotonic ordering within the same millisecond; clock and random source are injectable; keeps the application-generated UUID architecture (database-standards.md, ADR-004). **Required tests (written and passing before broader use):** version and variant bits; timestamp round trip; uniqueness over a large batch; ordering across milliseconds; injected clock and random source; behavior when the clock moves backwards; a PostgreSQL UUID column round trip. |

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
| Scope | **F.1 Authorization engine**: permission registry sync from manifests; `Role`, `RolePermission` (scope), `UserRole` (role assignment), `RoleAssignmentTarget`; scope resolver implementing authorization-model.md sections 2 to 4; scope-aware selector helpers and DRF permission class; `Administrator` system role limited to the **installation-management baseline** (authorization-model.md 6a: explicit allowlist, never "all permissions", new permissions never auto-granted, sensitive/business permissions only through explicitly assigned roles); permission `category` and `sensitive` attributes and the management-list check; no-self-assignment, last-administrator and sensitive-grant rules; audit events (section 7); effective-access preview service; default seed roles (names agreed with the PO using real examples). **F.2 HTTP exposure**: endpoints for organization, departments, branches, employees, users (create, activate/deactivate, reset password, link employee), roles, permissions, role assignments and targets, audit log (cursor), login history; **bootstrap command** (DR-36) creating the organization and the first administrator with the baseline Administrator role only (DR-10f f3); `GET /sensitive-access` report; authorization matrix test generated from the route registry. |
| Dependencies | P1-E approved; DR-10 (a to f), DR-36. |
| Deliverables | `accounts` (authorization part), HTTP APIs for D and E domains, bootstrap command, seed roles, generated authorization matrix test. |
| Automated tests | F.1: all 23 scenarios in authorization-model.md section 9 (resolver property tests over role-order permutations, targets bound to assignments, escalation rules, concurrent last-admin removal, audit events, Administrator baseline equals the allowlist and contains no business or sensitive permission, new-permission upgrade snapshot test, sensitive-grant control, no self-assignment, baseline edit protection, management-list registry check); F.2: authorization matrix for every route (anonymous, no permission, wrong scope, in scope, deactivated, module disabled via the test provider), IDOR tests for every detail route, write-reference scope tests, list/detail/search/count parity, sensitive-field omission by role, an Administrator row denied on every business-data route, bootstrap admin has no business access, bootstrap idempotency and refusal on a non-empty installation. |
| Security | Sections 4 to 7 of security-architecture.md; out-of-scope returns 404; serializers list writable fields; role administration organization-scope only; `Administrator` baseline immutable and limited to installation management; sensitive permissions never granted automatically; grants of sensitive permissions audited at security severity; denied sensitive access logged to the security log with rate limiting. |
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

#### P1-I Android mobile foundation and screens (medium to large; implementation priority 1 of the two client milestones)
| Field | Content |
|---|---|
| Scope | **Android** Expo SDK 58 app (TypeScript, Expo Router), full approved Phase 1 mobile scope (not a companion or demonstration): server connection per DR-06 and security-architecture.md 3a.6 (manual address entry, or opening a valid OrgFlow invite/server-connection link through operating-system link handling; a QR code may encode the same link and be opened by the phone's built-in camera, and **OrgFlow implements no in-app QR scanning in Phase 1 and adds no camera dependency**; explicit confirmation of the resolved server and `/system/info` validation remain required); login via token endpoint; secure token storage; single-flight refresh with rotation; forced logout on `SESSION_REVOKED`; update-required (426) and server-too-old screens; forced password change; role-aware navigation from `/me`; screens: home, employee directory (search, read-only detail per permission), profile/settings, server info and logout. No push code (DR-07). Internal Android builds only. **No iOS code, configuration, build or test.** E2E tool decided by a short spike inside this milestone (Android emulator). |
| Dependencies | **P1-G approved** (and therefore P1-B to P1-F); DR-06 decided; JDK, Android SDK and emulator (section 2.3). **Does not depend on P1-H** (section 3.3). Backend contract required before start: `/system/info`, auth and token endpoints, password change, directory/profile/users APIs, `/me` with modules and permissions, committed schema and generated client. |
| Deliverables | `mobile/` app; Jest suite; E2E smoke flows; build instructions verified on this machine. |
| Automated tests | Jest/RNTL tests for URL validator (rejects http, userinfo, invalid certificate behavior mocked, non-OrgFlow response), token storage only via secure store, refresh single-flight under concurrent calls, wipe on `SESSION_REVOKED`, 426 and server-too-old screens, permission-aware navigation; E2E smoke on the Android emulator: connect, login, directory, logout, forced re-login after server-side deactivation. |
| Security | Items in security-architecture.md 3a.2, 3a.6, section 9: tokens never in AsyncStorage/logs, no cleartext traffic (config verified), no cookie use, minimal permissions requested, no third-party analytics. |
| Verification commands | `make lint typecheck test-mobile test-contract e2e-mobile`; `npx expo-doctor` (or the SDK 58 equivalent); Android build commands (`expo prebuild --platform android`, `./gradlew app:assembleDebug`, and a release build check for permissions) with output pasted. |
| Exit criteria | The Android smoke flow passes; security tests pass; the release build's merged manifest contains no unexpected permissions (the debug-only `ACCESS_LOCAL_NETWORK` from React Native's debug manifest is checked here); no blocking `expo-doctor` findings. |
| Gate | **G2** (PO runs the app on the Android emulator). After approval, the next milestone is P1-H (Web). |

#### P1-H Web foundation and screens (large)
| Field | Content |
|---|---|
| Scope | Vite React SPA per DR-01 (or the PO's alternative): shell, routing, `/me`-driven navigation and route guards (cosmetic), login/logout/session expiry/CSRF handling/forced password change, change password; generated API client; screens: organization profile and settings, departments (tree), branches, employee directory (search, filters, pagination), employee create/edit/deactivate, users, roles and permission editor with effective-access preview, role assignments with access targets, module and feature configuration, audit log, login history; i18n scaffolding per DR-12; error mapping per error code; 403/404/update/maintenance pages. |
| Dependencies | **P1-I approved** (sequence rule 3.1.1; Android has priority) and P1-G approved (the only technical dependency). The web application is mandatory in Phase 1 and its approved scope is unchanged. |
| Deliverables | `web/` application; component library basics; Playwright suite. |
| Automated tests | Vitest + RTL component/hook tests with MSW built from the OpenAPI schema; axe checks on key screens; Playwright journeys: login and logout, session expiry, directory search, create employee, create role and assign with a target, deactivated user is rejected, module toggle changes navigation and API result; contract check passes. |
| Security | No tokens in `localStorage`/`sessionStorage` (test); strict CSP present in the served build; `dangerouslySetInnerHTML` banned by lint; CSRF header sent on unsafe calls (test); no secrets in bundle; `pnpm audit --prod` clean or waived. |
| Verification commands | `make lint typecheck test-web test-contract e2e-web check-security`; `pnpm --filter web build` and bundle size report. |
| Exit criteria | All journeys pass against a seeded backend; accessibility checks pass; no console errors in journeys. |
| Gate | **G2** (PO uses the web app). After approval, the next milestone is P1-J, which also requires P1-I approved. |

#### P1-J Cross-client tests and CI consolidation (medium)
| Field | Content |
|---|---|
| Scope | Consolidate local scripts into the chosen CI (DR-23) or a documented local pipeline: path-scoped jobs, contract-drift check, authorization matrix and module meta-tests in the required set, static security tools, seeded performance test (500 employees, two years of audit data) with timings against architecture targets, cross-client E2E (web action visible on Android, deactivation ends web and Android sessions), flake review. |
| Dependencies | **Both P1-H (Web) and P1-I (Android) approved.** P1-J cannot start while either is unapproved. |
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
| Scope | Phase 1 acceptance covers the backend, **web and Android**; iOS is not part of Phase 1 acceptance. Independent review (a separate reviewer agent plus a human reviewer chosen by the PO) of authentication, authorization, audit, module gates and operations; acceptance matrix against section 9 with evidence links; documentation, ADR proposals and memory updated; Phase 2 readiness list and blocking decisions. |
| Dependencies | P1-K approved. |
| Deliverables | Phase 1 completion report; security review report; updated risk register and decision register. |
| Automated tests | Re-run of the entire suite and the install on a fresh VM snapshot. |
| Security | No open high-severity finding; medium findings tracked with owners. |
| Verification commands | `make test-all`, `make check-security`, install checklist re-run. |
| Exit criteria | All 13 acceptance criteria in section 9 evidenced. |
| Gate | **G2** and the PO's explicit start of Phase 2 planning. |

Relative sizing (no calendar commitments until team size is known, DR-25): A small, B medium, C small, D medium, E medium-large, F large, G medium, I medium-large, H large, J medium, K medium, L small (execution order A to G, I, H, J, K, L).

## 4. Database design considerations
- Phase 1 entities only: Organization, Department, Branch, Employee (basic; plus EmployeeAssignment only if DR-21 approves), User, Role, RolePermission, UserRole (role assignment), RoleAssignmentTarget, session and token tables (hashed, family ID, expiry, revoked_at), LoginEvent, ModuleState, FeatureState, AuditEntry.
- Organization singleton by constraint and service guard. No `tenant_id` anywhere.
- Constraints: acyclic department tree and manager chain; unique employee code; one user per employee; unique role name; unique (role, permission, scope); unique (assignment, target kind, target id); at most one active session family per token hash; token hashes unique.
- Indexes: employee(department_id, branch_id, manager_id, status), trigram search on name/code (assess `pg_trgm`), audit(entity_type, entity_id, at DESC), audit(actor, at DESC), login events(identifier hash, ip, at) for throttling, token hash unique.
- Custom user model from the first migration. Login identifier per DR-18.
- Default roles are seed data, editable except system roles. The `Administrator` system role is seeded from a versioned allowlist of installation-management permissions; registering new permissions never changes any role's grants. Permission rows carry `category` and `sensitive` attributes.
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

## 7. Android requirements (iOS is deferred beyond Phase 1)
- Per card P1-I. Android is the higher implementation priority and must deliver the full approved Phase 1 mobile scope. Expo SDK 58, TypeScript, Expo Router, builds on the Android emulator, HTTPS-only server connection with confirmation, secure token storage, single-flight refresh, forced logout on revocation, update-required handling, role-aware navigation, directory read-only.
- Push registration code is not written in Phase 1 (DR-07).
- No iOS implementation, configuration, native build, simulator or test in Phase 1. iOS remains a future first-class client (constraint C-11 is a long-term direction); a later plan revision schedules it.

## 8. Testing requirements
Per card, plus the cross-cutting rules in [testing-strategy.md](../standards/testing-strategy.md) (sections 3, 3a, 4). Authorization scenarios: authorization-model.md section 9. Authentication scenarios: security-architecture.md section 3a.9.
Seed command with synthetic data only.

## 9. Acceptance criteria (Phase 1 as a whole)
Phase 1 is accepted when ALL hold, each with recorded evidence:
1. A clean checkout builds and passes all tests with the documented commands (listed in AGENTS.md).
2. An administrator can log in on web and mobile and log out; a deactivated user's existing web session and mobile token family stop working on the next request; refresh-token reuse revokes the family.
3. Organization profile, departments (tree), branches and employees can be created, edited, deactivated, listed and searched through API and web; directory and profile are viewable on Android (iOS is deferred beyond Phase 1).
4. Roles with scoped permissions can be created and assigned. With multiple roles the effective scope is the union as specified in authorization-model.md, access targets apply only to their own role assignment, and a user limited to department A or branch B cannot read or write records outside it (automated, including IDOR and write-reference cases).
5. A user cannot escalate privileges (no self-assignment; sensitive permissions only through explicitly assigned roles and only with `accounts.role.grant_sensitive`; the Administrator role holds the installation-management baseline only and gains no business-data permission, including permissions registered later) and the last administrator cannot be removed or deactivated, including under concurrency.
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
| iOS expectations creep back into Phase 1 acceptance | Extra scope, tooling and delay | iOS is deferred by PO decision (Part H); no iOS requirement exists in Phase 1 gates; any change needs a PO decision recorded in the register. |
| Web delivered after Android | Web scope could be squeezed | Web keeps its full approved scope and both G2 gates; P1-J needs both client milestones approved; reordering is documented in 3.3. |
| Permission/scope model too complex for admins | Poor usability, errors | G2 review at F.1 with real roles; effective-access preview in the UI. |
| Administrator access to business data by accident (permissions auto-granted at upgrade) | Data exposure | Explicit baseline allowlist, snapshot upgrade test, registry check (authorization-model.md 6a, tests 12 and 16 to 23). |
| Unverified compatibility claims (pytest-django, drf-spectacular, stubs, test stacks) | Late tooling failures | Spikes S1 to S8 each with fallback; items not covered are listed in the P1-A card with an owner milestone. |
| Custom token auth bugs | Security | Narrow implementation, tests in 3a.9, independent review in P1-L. |
| P1-F too large | Slippage, shallow testing | Two sub-gates (F.1, F.2); no HTTP work before the resolver passes. |
| No Linux VM available for P1-K | Operations unverified | PO provides a VM before P1-J ends; otherwise Phase 1 cannot close (criterion 11). |
| Scope creep into HR/features | Delay | Anything not on a card is out of scope unless the PO adds it (rule 3.1.4). |
| Team size unknown | Unreliable estimates | DR-25; sizing stays relative. |
| **Realized (P1-K, P1-L):** no Ubuntu VM was provided | Install criterion 11 is unmet; the scripts and documents are only rehearsed on a Mac | The PO provides a VM and access arrangement; until then Phase 1 cannot be signed off (P1-L report). |
| Escalation gaps in account administration (found in the P1-L review) | A helpdesk role could take over an Administrator | Fixed (Z-01, Z-03, Z-04) with tests; policy items Z-02 and Z-05 await the PO. |
| Upgrade restarts old code on a migrated schema | Data written by old code on an incompatible schema | Additive-only migrations declared in release notes (O-04, PO decision); the backup is taken before every upgrade. |
| Singleton Organization assumptions leak into code | Harder SaaS conversion later | Access through the `organization` interface only; no global reads scattered across modules. |
