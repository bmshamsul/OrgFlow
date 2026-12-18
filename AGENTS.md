# AGENTS.md: OrgFlow project instructions

Read this file first in every session. It applies to Kiro and any other coding agent.

## Authority
- The **Product Owner (PO)** makes final product and architecture decisions. Recommendations in docs are
  not decisions until an ADR in `docs/adr/` has status ACCEPTED.
- Never mark an ADR ACCEPTED yourself. Never silently decide an item in `docs/planning/decision-register.md`.
- If a task depends on an open decision, state the assumption in your output and continue with unrelated work.

## Current phase
- **Phase 8 (reports consolidation and release hardening) is in progress on `feature/orgflow-phase8-hardening`** (stacked on Phase 7). Part 1 (reports hub, employee report RPT-01, department report RPT-10) is built on backend, web and Android: a module describes its reports with `modules.interface.register_report` and offers a department section with `register_department_provider` (asked only while its module and feature are on; Payroll's only for a holder of `payroll.report.view`); HR adds the employment-type grouping with `people.interface.register_dimension`. New permissions `people.report.view` and `organization.report.view` are scoped and not in the Administrator baseline. The one Phase 8 test-case document is `docs/testing/test-cases-phase-8-hardening.md` (each part adds a section). Web journeys must use `E2E_WEB_PORT=4273` while the PO's server holds 4173.
- **Phase 7 (Announcements, Messaging, Documents, Calendar) is built on `feature/orgflow-phase7-communication`** (stacked on Phase 6; backend, web and Android; review round 1 fixed 2026-12-18): plan and assumptions in `docs/planning/phase-7-implementation-plan.md`, test cases per role (with setup commands for an existing demo database) in `docs/testing/test-cases-phase-7-communication.md`. The four modules never import each other, and Calendar never imports Leave or Tasks (they register providers with `calendar.interface`). Messaging is polling plus push (DR-16): message `seq`/`rev` are assigned under the conversation lock, so clients ask `after`, `changed_since` (also `0`, for a thread that started empty) and `since`; a push never carries message text. A reply quote of a message at or before the reader's join mark is returned as `unavailable`; the conversation list, summary and search keep to the messaging features that are on; closed reports show no text. On the phone `mobile/src/comm/*` holds the screens (`usePolling` polls only while the app is in the foreground: thread 5 s, list and counts 15 s, `CommSummaryProvider` in the signed-in layout), `strings.comm.ts` the texts and `routeForLink` maps the notification links. The tables of read and acknowledgement records, message edits and document versions are append-only for the runtime role (never `select_for_update` them). Calendar reminders read events in keyset batches and skip ended repeating events. A demo database made before Phase 7 needs, after migrating (as `orgflow_migrator`), the four `seed_demo_*` commands and `manage.py seed_demo_access_levels --prefix announcements.|messaging.|documents.|calendar.`; `~/.cache/orgflow/testenv/run-check.sh announcements|calendar` runs the scheduled publishing and the due reminders on the test server. A move of a document out of a confidential folder (also one confidential only through the folder above) and a change of a folder's department are security audit entries; `send_due_reminders` returns 0 and remembers nothing while Calendar or its Events feature is off. The Maestro `message-exchange` flow signs in as the colleague over the API (`mobile/e2e/scripts/send-message.js`, env `API`) to check that an open, empty thread receives a message.
- **Phase 6 (Sales) is built on `feature/orgflow-phase6-sales`** (stacked on Phase 5; backend, web and Android, reviewed once and fixed): plan and assumptions in `docs/planning/phase-6-implementation-plan.md`, one test-case document per role in `docs/testing/test-cases-phase-6-sales.md`. Sales never imports Finance or Payroll and they never import it. An issued invoice is immutable in the database too (migrations sales.0002 and 0003; a void invoice is frozen completely). Payments and notes are append-only for the runtime role, so no service may `select_for_update` them (the invoice row is the lock). A refusal that belongs to no input (for example an inactive customer on Revise or Copy) is a validation detail with an empty field, so both clients show its message. The test server's `~/.cache/orgflow/testenv/run-check.sh quotations` runs the expiry check now. A demo database made before Sales needs, after migrating, `manage.py seed_demo_sales` and then `manage.py seed_demo_access_levels` (adds the Sales grants and the Sales Executive level; `seed_demo_sales` does not touch access levels).
- **Phase 5 (Finance) is built on `feature/orgflow-phase5-finance`** (stacked on Phase 4; backend, web and Android, reviewed): plan and assumptions in `docs/planning/phase-5-implementation-plan.md`, one test-case document per role in `docs/testing/test-cases-phase-5-finance.md`. Finance and Payroll never import each other (import-linter contracts). An approval subject handler may define `adjust_levels` (the engine applies it at submit and when a blocked request is retried).
- **Phase 4 (Requisitions, Tasks, Projects, Forms) is built on `feature/orgflow-phase4-work`** (stacked on Phase 3): plan and assumptions in `docs/planning/phase-4-implementation-plan.md`, test cases in `docs/testing/test-cases-phase-4.md`. Tasks never imports Projects (contexts registered through `tasks.interface`).
- **Phase 3 (Payroll) is in progress on `feature/orgflow-phase3-payroll`**: plan and working assumptions in `docs/planning/phase-3-implementation-plan.md`; the backend (module `payroll`), the web pages and the Android screens are built; the Phase 3 review fixes are in. Open for the PO: DR-17 and the own-pay rule (plan sections 3 and 8). Payroll asks Attendance and Leave through providers they register in `payroll.interface` and never imports them.
- **Phase 1 is complete (PO, 2026-12-14) and merged into `main`. Phase 2 (HR and Workflow Foundations) is in progress**: working plan `docs/planning/phase-2-implementation-plan.md`, milestones P2-A to P2-F, open decisions DR-07, DR-15, DR-27, DR-44 to DR-47. The Phase 1 notes below are kept as history.
Phase 1 is in progress under strict milestone gates (`docs/planning/phase-1-implementation-plan.md` section 3). PO approvals are logged only in `docs/planning/decision-register.md` Part H.
- **P1-A (repository, tooling, compatibility spikes) is APPROVED at G1** (2026-12-10), with a conditional exit: the iOS spike was NOT RUN / DEFERRED. Report: `docs/planning/phase-1-milestone-reports/P1-A.md`.
- **P1-A was merged into `main` by PR #1 (merge commit `9d02342`, 2026-12-11).** The Part H record is the PO approval of record for P1-A.
- **P1-B and the remaining Phase 1 milestones were authorized by the PO on 2026-12-11** (decision-register.md Part H, "Phase 1 implementation authorization"). Each milestone still meets its exit criteria and gets a report; the PO reviews the gates in a comprehensive Phase 1 review. **Do not merge into `main` without the PO's approval**; build later milestones on stacked branches. Production deployment, DNS, production migrations, production secrets, external costs and signing or distribution credentials are **not** authorized. Open PO decisions (DR-12, DR-20, DR-21, DR-11, DR-05, DR-18, DR-10, DR-36, DR-06, DR-43) still gate their milestones. P1-B scope clarification D-5/D-6: database module-state tables, enable/disable services and organization-level module configuration stay in P1-G.
- Phase 1 review: `docs/planning/phase-1-security-review.md` and `phase-1-milestone-reports/P1-L.md` (not signed off: VM install and human review pending).
- Milestone order: P1-A, B, C, D, E, F, G, **I (Android), then H (Web)**, J, K, L. P1-J needs both P1-H and P1-I approved.
- **Web and Android are both mandatory Phase 1 clients. Android has the higher implementation priority**; this never permits omitting or reducing the web application's approved scope.
- **iOS remains a future first-class client but is outside Phase 1.** Do not install, configure, build, test or otherwise begin iOS development in Phase 1; do not require Xcode selection for any Phase 1 milestone.
- Implement only approved Phase 1 scope (plan section 1); capabilities the roadmap places in later phases need a PO decision. Do not pull later-milestone work (authentication is P1-E, authorization is P1-F, organization and people domain is P1-D) into an earlier one.

## Phase 1 milestone discipline
- Follow `docs/planning/phase-1-implementation-plan.md` section 3: milestones run strictly in the order listed under "Current phase" (A to G, then I, then H, then J, K, L).
- Do not start milestone N+1 until N meets its exit criteria AND the PO has approved its gate in writing. Stop after each milestone and deliver the report
  (`docs/planning/phase-1-milestone-reports/`, template in the plan). Never write the PO approval line yourself.
- A failing exit criterion is fixed or reported, never edited away. Scope changes need a PO decision recorded in the decision register.
- Do not commit, push, tag or open pull requests without the PO's explicit permission.

## Non-negotiable product constraints
1. **Single client per installation, self-hosted.** No shared multi-tenancy: no `tenant_id`, no tenant switching,
   provisioning, subscriptions or cross-tenant authorization. SaaS is documentation-only
   (see `docs/architecture/architecture-overview.md` "Future SaaS notes").
2. **No Docker. No microservices.** Deployment is direct installation on a VPS/server (systemd + nginx).
3. **Modular monolith.** Modules have clear boundaries and talk through defined interfaces, never by importing
   each other's models or internals.
4. **Payroll must not depend on Attendance.** Attendance is one optional data source among four.
5. **Module availability is separate from user permissions.** A request must pass both checks.
   Disabled modules/features are blocked in API, direct URLs and background jobs.
6. **Security is enforced on the backend.** Frontend checks are usability only.
7. Web, Android and iOS are all first-class clients over one REST API (long-term direction). Phase 1 delivers web and Android only; iOS is deferred, not removed.
8. Do not invent business requirements. Record assumptions and open questions.

## Working rules
- Match the existing conventions in this repo and the standards in `docs/standards/`.
- Do not add dependencies unless the spec or an ACCEPTED ADR calls for them.
- Never write to `.env*`, key files or credential stores. Never print or commit secrets.
- No destructive commands (`rm -rf`, DB drops, `migrate` resets, force push) without explicit human confirmation.
- Run builds and tests against local/test databases only. Report real command output.
- Add tests for new behavior and for fixed bugs.
- After meaningful work, update `.kiro/memory/` (append, never delete history; supersede with a new dated ADR).

9. **Platform services are consumer-gated.** Files, notifications, approvals, audit, jobs and the module registry are infrastructure with no business
   function of their own; they are usable only on behalf of an enabled consuming module/feature (`docs/architecture/module-architecture.md` section 0).
10. **Organizational assignment is not access.** Where an employee works never grants access. Access comes only from roles, scopes and role-assignment
    access targets; scopes of multiple roles combine by union (`docs/architecture/authorization-model.md`).
11. **Administrator is not a data viewer.** The built-in Administrator holds only installation-management permissions. Business-data and sensitive permissions (payroll, private HR) are never granted automatically, including newly registered ones; they reach users only through explicitly assigned roles (`docs/architecture/authorization-model.md` section 6a).

## Where things are
- Product scope: `docs/product/feature-catalogue.md` (initial) and `docs/product/product-roadmap.md` (future).
- Architecture: `docs/architecture/`. Decisions: `docs/adr/`. Open questions: `docs/planning/decision-register.md`.
- Phase 1 plan: `docs/planning/phase-1-implementation-plan.md`. Authorization semantics: `docs/architecture/authorization-model.md`. Authentication requirements and tests: `docs/architecture/security-architecture.md` section 3a. Background jobs: `docs/architecture/background-jobs.md`. Review report: `docs/planning/phase-0-final-review.md`.

## Proposed stack (PROPOSED, not approved; see ADR-001..004)
Python 3.12 / Django / DRF / PostgreSQL 18; React 19.3.0 + TypeScript ~6.0.3 (not TypeScript 7) + Vite web client; React Native + Expo SDK 58
mobile client; nginx + systemd on Ubuntu 24.04 LTS. Versions are verified in `docs/architecture/technology-evaluation.md` section 2a and are confirmed at P1-A.
Final choices live in the ADRs.

## Commands (verified in P1-A, run from the repository root)
Prerequisites: Python 3.12 via uv, Node 24, pnpm 9.15.4, a local PostgreSQL with the development roles (`make dev-db`, local only, no passwords created). The backend needs `ORGFLOW_SECRET_KEY` and defaults to `ORGFLOW_ENV=production` (refusing to start without production settings); the Makefile supplies a throwaway random key and `ORGFLOW_ENV=development` per run. Tests use `backend/tests/settings.py`.
- `make migrate` (migrations as `orgflow_migrator`) and `make dev-server` (API on 127.0.0.1:8000 as `orgflow_app`).
- Synthetic data (development or test database only, refuses otherwise): `cd backend && ORGFLOW_ENV=development uv run python manage.py seed_demo_data`. Grants report: `scripts/show-db-grants.sh [db] [role]`.
- Auth demo against a local dev server: `scripts/demo-auth.sh` (creates a throwaway user with `create_dev_user`, development only).
- First administrator on an empty installation: `cd backend && uv run python manage.py bootstrap_organization --organization-name ... --admin-email ...` (DR-36). Route access list: `manage.py show_authorization_matrix`. Authorization walkthrough on a new scratch database: `scripts/demo-admin.sh orgflow_demo_<name>`. Module toggling across two gunicorn workers: `scripts/demo-modules.sh orgflow_demo_<name>`.
- `make setup`: frozen installs (`uv sync --frozen`, `pnpm install --frozen-lockfile`).
- `make lint`, `make typecheck`, `make check-boundaries`.
- `make test-backend`, `make test-web`, `make test-mobile`, `make e2e-web` (needs `pnpm exec playwright install chromium` once).
- `make test-contract` (schema and generated client drift) and `make schema` (regenerate them).
- `make check-security` (bandit, pip-audit, `scripts/audit_policy.py`: production and development audits reported separately, high/critical fail unless waived in `scripts/audit-waivers.json`, moderates reported; secret scan) and `make check-lockfiles`.
- `make e2e-web`: Playwright journeys (with axe checks and a console-error check) against a throwaway database `orgflow_e2e_web`, the API on port 8100 (test settings with dummy modules) and `vite preview` on 4173 (`scripts/e2e-web.sh`; set `E2E_SCREENSHOTS=<dir>` and pass `screenshots` to capture images). Web development: run the API (`make dev-server`), then `pnpm --filter @orgflow/web dev` (proxies `/api`).
- `scripts/ci.sh [--base REF] [--all] [--e2e] [JOB...]`: the local pipeline (P1-J, while DR-23 is open): path-scoped jobs, pass/fail table with timings. `scripts/gate-proofs.sh` (clean tree required) proves that deliberate breaks fail their gates. `scripts/perf.sh` seeds 500 employees and about 120k audit entries in `orgflow_perf` and times the API. `scripts/e2e-cross.sh` runs web and Android steps against one backend (needs the emulator).
- Operations (P1-K): `scripts/build-release.sh` (release tarball in `dist/release/`), `scripts/rehearse-install.sh` (local install, upgrade, rollback, nginx and failure rehearsal; needs age, nginx, PyPI access), `scripts/drill-backup-restore.sh`, `deploy/` (units, nginx, `bin/` scripts, `upgrade.sh`, `rollback.sh`), `manage.py orgflow_verify_install`. Not yet run on Ubuntu 24.04 (needs the PO's VM).
- Background jobs (P2-E): `cd backend && uv run python manage.py jobs_worker` runs the queue and periodic tasks (`--once` to run what is due and exit); in production it is `orgflow-worker.service`. A module declares tasks in `orgflow/modules/<key>/jobs.py` with `@periodic` above `@task` and declares `"jobs": ()` in `consumes`.
- `make test-all` runs everything except `e2e-web` and `e2e-mobile`; `make pre-commit` runs the local hooks.
- Android (not in `test-all`): set `JAVA_HOME` to a JDK (Android Studio's JBR) and `ANDROID_HOME`, then `cd mobile && npx expo prebuild --platform android --no-install` and `cd android && ./gradlew app:assembleDebug app:processReleaseMainManifest` (release manifest permissions check), then `scripts/check-android-permissions.sh` (the merged release manifest may request only INTERNET, ACCESS_NETWORK_STATE, foreground location, POST_NOTIFICATIONS, WAKE_LOCK and the FCM receive permission; no background location). Push is sent by the server through FCM HTTP v1 (DR-07, 2026-12-15 16:24; `ORGFLOW_FCM_CREDENTIALS_FILE`, Expo is the optional `ORGFLOW_PUSH_PROVIDER=expo`). The build slot is `mobile/credentials/google-services.json` (or `ORGFLOW_GOOGLE_SERVICES_JSON`), read by `mobile/app.config.ts`; without it the build has no push (docs/operations/push-notifications.md). The app asks for the server address on first start; debug builds accept `http://localhost:8000` (with `adb reverse tcp:8000 tcp:8000`), release builds only https. `mobile/android/` is generated and ignored.
- `make e2e-mobile`: Maestro smoke flows on the emulator against a dedicated throwaway database `orgflow_e2e_mobile` (recreated each run). Needs the debug APK and the Maestro CLI at `~/.cache/orgflow/maestro-2.13.0` (override `ORGFLOW_MAESTRO`).
- iOS is deferred beyond Phase 1 (PO decision at the P1-A G1 gate, decision-register Part H); there are no iOS commands.
