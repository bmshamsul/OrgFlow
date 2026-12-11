# ADR-005: Application architecture

Status: PROPOSED
Date: 2026-12-10

## Context
Many business areas, one small team, per-client manual deployments, a need to enable/disable areas without breaking
others, and a possible (not planned) future SaaS.

## Problem
Define the overall structure, how modules stay independent, and how background work runs.

## Options considered
Structure:
1. Modular monolith with enforced boundaries.
2. Unstructured monolith.
3. Microservices.

Background jobs (sub-decision):
A. PostgreSQL-backed queue (Procrastinate candidate) + systemd timers.
B. Celery + Redis.
C. Django built-in tasks framework + DB backend.
D. Cron/timers only.

## Decision / recommendation
1. **Modular monolith** (one deployable, one database). Modules expose `interface.py`, never share models across
   optional modules, communicate by interface calls and in-process events, and are checked by import rules in CI.
   Three kinds (revised 2026-12-10): core business capabilities (organization, accounts, people), platform services (modules, audit, files, notifications,
   approvals, jobs; consumer-gated, no business function of their own) and optional modules. See module-architecture.md section 0.
   Details: [module-architecture.md](../architecture/module-architecture.md).
2. **Jobs: option A**, behind a `JobQueue` interface. Redis is not in the baseline. Decision needed before Phase 2
   (DR-03, DR-04). Tasks declare their module and check enablement.
3. Infrastructure seams: `FileStorage`, `JobQueue`, `PushGateway`, `MailSender`, `PdfRenderer` interfaces, one
   implementation each.

## Scope of acceptance (amended 2026-12-10 on the PO's instruction; the status is still PROPOSED)
When this ADR is accepted, the acceptance covers **Decision 1 only (modular monolith)**: one deployable and one database; modules expose `interface.py`, never share models across optional modules, communicate by interface calls and in-process events, and are checked by import rules in CI. It does **not** cover:
- the sentence about the module kinds (core business capabilities, platform services, optional modules): it is governed by DR-40a (approved 2026-12-10) and ADR-008 and is not decided again by this ADR;
- **Decision 2 (jobs: option A, `JobQueue`, no Redis)**, which stays open under DR-03 and DR-04 and the Phase 2 spike in background-jobs.md;
- **Decision 3 (infrastructure seams `FileStorage`, `JobQueue`, `PushGateway`, `MailSender`, `PdfRenderer`)**, which stays open (PushGateway under DR-07, PdfRenderer under DR-17, the others with the Phase 2 work).
The PO's instruction amends this scope. It does not state that the status changes now; the status change needs the PO's explicit confirmation (decision-register.md Part H).

## Consequences
- Simple operations: web process, worker process, PostgreSQL.
- Boundaries rely on tooling and review, not the network.
- A module can be extracted later because its interface already exists.
- Payroll independence from Attendance is structural (soft dependency via `AttendanceInputProvider`).

## Risks
| Risk | Mitigation |
|---|---|
| Boundary erosion | import-linter in CI; module test runs with other optional modules disabled. |
| Procrastinate fit or maturity concerns | Phase 2 spike; `JobQueue` interface lets Celery replace it. |
| Core/platform lists become a dumping ground | Both lists are fixed here; additions need an ADR. |

## Related
ADR-008, ADR-001.

## Revision history
- 2026-12-10: module kinds refined (platform services vs core business capabilities vs optional modules); job-queue analysis moved to [background-jobs.md](../architecture/background-jobs.md), which also narrows the sufficiency claim to a spike with acceptance tests. Status unchanged (PROPOSED).
- 2026-12-10 (decision recording): added the "Scope of acceptance" section above (PO instruction recorded in decision-register.md Part H). Status unchanged (PROPOSED).
- 2026-12-10 (final governance recording): the PO kept this ADR PROPOSED and preserved the amended scope (potential acceptance limited to the modular-monolith decision). DR-03, DR-04, DR-07 and DR-17 remain open. Only the reason for excluding the module-kinds sentence was updated now that DR-40a is approved.
