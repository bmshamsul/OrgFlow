# AGENTS.md: OrgFlow project instructions

Read this file first in every session. It applies to Kiro and any other coding agent.

## Authority
- The **Product Owner (PO)** makes final product and architecture decisions. Recommendations in docs are
  not decisions until an ADR in `docs/adr/` has status ACCEPTED.
- Never mark an ADR ACCEPTED yourself. Never silently decide an item in `docs/planning/decision-register.md`.
- If a task depends on an open decision, state the assumption in your output and continue with unrelated work.

## Current phase
Phase 0 is documented and has had its final review (`docs/planning/phase-0-final-review.md`). PO approvals so far are logged only in `docs/planning/decision-register.md` Part H (2026-12-10: DR-24, 02, 01, 34, 42, dependency list). P1-A was executed on branch `feature/orgflow-phase1-p1a` and its report (`docs/planning/phase-1-milestone-reports/P1-A.md`) awaits the PO's G1 decision; P1-B must not start before that approval. The repository is documentation only until the PO
approves Phase 0 and the first Phase 1 milestone. Until then do NOT: scaffold apps, install application dependencies, create models/migrations,
implement auth or APIs, configure infrastructure, or deploy.

## Phase 1 milestone discipline (once the PO starts Phase 1)
- Follow `docs/planning/phase-1-implementation-plan.md` section 3: milestones P1-A to P1-L run strictly in order.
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
7. Web, Android and iOS are all first-class clients over one REST API.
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
Prerequisites: Python 3.12 via uv, Node 24, pnpm 9.15.4, a local PostgreSQL with the development roles (`make dev-db`, local only, no passwords created). The backend needs `ORGFLOW_SECRET_KEY`; the Makefile supplies a throwaway random value per run.
- `make setup`: frozen installs (`uv sync --frozen`, `pnpm install --frozen-lockfile`).
- `make lint`, `make typecheck`, `make check-boundaries`.
- `make test-backend`, `make test-web`, `make test-mobile`, `make e2e-web` (needs `pnpm exec playwright install chromium` once).
- `make test-contract` (schema and generated client drift) and `make schema` (regenerate them).
- `make check-security` (bandit, pip-audit, `pnpm audit --prod --audit-level=high`, secret scan) and `make check-lockfiles`.
- `make test-all` runs everything except `e2e-web`; `make pre-commit` runs the local hooks.
- Android (not in `test-all`): set `JAVA_HOME` to a JDK and `ANDROID_HOME`, then `cd mobile && npx expo prebuild --platform android --no-install` and `cd android && ./gradlew app:assembleDebug`; dev API URL via `EXPO_PUBLIC_API_URL`. `mobile/android/` is generated and ignored.
- iOS is out of the current delivery scope (PO instruction, decision-register Part H).
