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
   Core modules (organization, accounts, people, modules, audit, files, notifications, approvals) are always on.
   Details: [module-architecture.md](../architecture/module-architecture.md).
2. **Jobs: option A**, behind a `JobQueue` interface. Redis is not in the baseline. Decision needed before Phase 2
   (DR-03, DR-04). Tasks declare their module and check enablement.
3. Infrastructure seams: `FileStorage`, `JobQueue`, `PushGateway`, `MailSender`, `PdfRenderer` interfaces, one
   implementation each.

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
| Core modules become a dumping ground | Core list is fixed here; additions need an ADR. |

## Related
ADR-008, ADR-001.
