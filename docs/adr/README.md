# Architecture Decision Records

Status values: PROPOSED, ACCEPTED, REJECTED, SUPERSEDED. Only the Product Owner moves an ADR to ACCEPTED.
When a decision changes, add a new ADR that supersedes the old one; do not edit history.

| ADR | Title | Status | Open decision items |
|---|---|---|---|
| [001](ADR-001-backend-technology.md) | Backend technology | PROPOSED | DR-02, DR-24 |
| [002](ADR-002-web-frontend-technology.md) | Web frontend technology | PROPOSED | DR-01, DR-34 |
| [003](ADR-003-mobile-technology.md) | Mobile technology | PROPOSED | DR-06, DR-07, DR-08 |
| [004](ADR-004-database.md) | Database | PROPOSED | DR-39 |
| [005](ADR-005-application-architecture.md) | Application architecture (modular monolith, background jobs) | PROPOSED | DR-03, DR-04, DR-16 |
| [006](ADR-006-repository-strategy.md) | Repository strategy | PROPOSED | DR-23 |
| [007](ADR-007-authentication-and-authorization.md) | Authentication and authorization | PROPOSED | DR-05, DR-10, DR-11, DR-18 |
| [008](ADR-008-module-and-feature-management.md) | Module and feature management | PROPOSED | DR-09 |
| [009](ADR-009-deployment-model.md) | Deployment model | PROPOSED (model confirmed by PO in the master prompt; awaiting formal ACCEPTED) | DR-13, DR-14, DR-22 |
| [010](ADR-010-api-strategy.md) | API strategy | PROPOSED | - |

ADRs 001 to 010 received revision notes on 2026-12-10 (Phase 0 final review). No status changed. Decision items DR-40 (taxonomy), DR-41 (refresh grace), DR-42 (milestone gates) were added; see the decision register.

## Template
```
# ADR-NNN: Title
Status: PROPOSED | ACCEPTED | REJECTED | SUPERSEDED (by ADR-NNN)
Date: YYYY-MM-DD
## Context
## Problem
## Options considered
## Decision / recommendation
## Consequences
## Risks
## Related
```
