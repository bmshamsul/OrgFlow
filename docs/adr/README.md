# Architecture Decision Records

Status values: PROPOSED, ACCEPTED, REJECTED, SUPERSEDED. Only the Product Owner moves an ADR to ACCEPTED.
When a decision changes, add a new ADR that supersedes the old one; do not edit history.

| ADR | Title | Status | Open decision items |
|---|---|---|---|
| [001](ADR-001-backend-technology.md) | Backend technology | PROPOSED | DR-02, DR-24, DR-34 |
| [002](ADR-002-web-frontend-technology.md) | Web frontend technology | PROPOSED | DR-01, DR-34 |
| [003](ADR-003-mobile-technology.md) | Mobile technology | PROPOSED | DR-06, DR-07, DR-08, DR-34 |
| [004](ADR-004-database.md) | Database | PROPOSED | DR-39 |
| [005](ADR-005-application-architecture.md) | Application architecture (modular monolith, background jobs) | PROPOSED (acceptance scope limited to Decision 1, modular monolith; status change awaits PO confirmation) | DR-03, DR-04 (jobs, open), DR-07, DR-16, DR-17 (seams, open) |
| [006](ADR-006-repository-strategy.md) | Repository strategy | PROPOSED | DR-23, DR-34 |
| [007](ADR-007-authentication-and-authorization.md) | Authentication and authorization | PROPOSED | DR-05, DR-10 (a to f), DR-11, DR-18, DR-41 |
| [008](ADR-008-module-and-feature-management.md) | Module and feature management | **ACCEPTED** 2026-12-10 (scope limited to DR-40a, DR-40b and DR-09; see the ADR's "Scope of acceptance") | - |
| [009](ADR-009-deployment-model.md) | Deployment model | PROPOSED (model confirmed by PO in the master prompt; awaiting formal ACCEPTED) | DR-13, DR-14, DR-22, DR-43 |
| [010](ADR-010-api-strategy.md) | API strategy | PROPOSED | - |
| [011](ADR-011-phone-file-viewer-libraries.md) | Libraries for the in-app file viewer on Android | PROPOSED | Part H 2026-12-21 05:45 |
| [012](ADR-012-print-designs.md) | Print designs: the `printing` platform service and the PDF engine | PROPOSED | Part H 2026-12-21 13:13 |

ADRs 001 to 010 received revision notes on 2026-12-10 (Phase 0 final review and the review of the decision brief). No status changed. DR-40 (module taxonomy), DR-41 (refresh-token grace window) and DR-43 (installation, upgrade and support responsibility, a proposed entry) appear in the open-items column of the ADRs they affect. **DR-42** (milestone approval gates) governs how every ADR is implemented in Phase 1 and is therefore not tied to a single ADR.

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
