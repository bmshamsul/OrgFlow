# OrgFlow

Business Management & Employee Collaboration Platform. A modular system for managing employees,
organizational structure, HR, payroll, approvals, finance, sales records, tasks and internal
communication.

**Deployment model (confirmed):** one independent, self-hosted installation per client organization.
Each installation has its own application, PostgreSQL database, configuration, users, files and backups.
This is not a multi-tenant SaaS product.

## Status

**Phase 0 (discovery, architecture, planning): documentation complete, awaiting Product Owner review.**
No application code exists yet. No stack decision is ACCEPTED until the Product Owner approves it.

Start with: [`docs/planning/phase-0-report.md`](docs/planning/phase-0-report.md), then
[`docs/planning/decision-register.md`](docs/planning/decision-register.md).

## Documentation map

| Area | Documents |
|---|---|
| Product | [charter](docs/product/product-charter.md), [feature catalogue](docs/product/feature-catalogue.md), [business rules](docs/product/business-rules.md), [glossary](docs/product/glossary.md), [roadmap](docs/product/product-roadmap.md) |
| Architecture | [overview](docs/architecture/architecture-overview.md), [technology evaluation](docs/architecture/technology-evaluation.md), [repository strategy](docs/architecture/repository-strategy.md), [deployment architecture](docs/architecture/deployment-architecture.md), [conceptual data model](docs/architecture/conceptual-data-model.md), [module architecture](docs/architecture/module-architecture.md), [security architecture](docs/architecture/security-architecture.md) |
| Decisions | [ADR index](docs/adr/README.md) |
| Standards | [coding](docs/standards/coding-standards.md), [API](docs/standards/api-standards.md), [database](docs/standards/database-standards.md), [testing](docs/standards/testing-strategy.md), [git workflow](docs/standards/git-workflow.md) |
| Operations | [deployment guide](docs/operations/deployment-guide.md), [backup and restore](docs/operations/backup-and-restore.md), [maintenance](docs/operations/maintenance-guide.md) |
| Planning | [Phase 0 report](docs/planning/phase-0-report.md), [decision register](docs/planning/decision-register.md), [Phase 1 plan](docs/planning/phase-1-implementation-plan.md) |

Agent instructions for this repository are in [`AGENTS.md`](AGENTS.md). Durable project memory is in `.kiro/memory/`.
