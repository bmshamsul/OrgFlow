# AGENTS.md: OrgFlow project instructions

Read this file first in every session. It applies to Kiro and any other coding agent.

## Authority
- The **Product Owner (PO)** makes final product and architecture decisions. Recommendations in docs are
  not decisions until an ADR in `docs/adr/` has status ACCEPTED.
- Never mark an ADR ACCEPTED yourself. Never silently decide an item in `docs/planning/decision-register.md`.
- If a task depends on an open decision, state the assumption in your output and continue with unrelated work.

## Current phase
Phase 0 (documentation only). Until the PO approves Phase 0 and starts Phase 1, do NOT:
scaffold apps, install application dependencies, create models/migrations, implement auth or APIs,
configure infrastructure, or deploy.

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

## Where things are
- Product scope: `docs/product/feature-catalogue.md` (initial) and `docs/product/product-roadmap.md` (future).
- Architecture: `docs/architecture/`. Decisions: `docs/adr/`. Open questions: `docs/planning/decision-register.md`.
- Phase 1 plan: `docs/planning/phase-1-implementation-plan.md`.

## Proposed stack (PROPOSED, not approved; see ADR-001..004)
Python 3.12 / Django / DRF / PostgreSQL; React web client; React Native + Expo mobile client; nginx + systemd
on Ubuntu LTS. Final choices live in the ADRs.

## Commands
None yet. Phase 1 will add the verified build, test and lint commands here.
