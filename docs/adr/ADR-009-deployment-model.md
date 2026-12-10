# ADR-009: Deployment model

Status: PROPOSED (the single-client, self-hosted model below was CONFIRMED by the Product Owner in the Phase 0
master prompt. Kiro cannot set ACCEPTED; the PO should change this status.)
Date: 2026-12-10

## Context
Each client organization gets an independent installation on its own server or purchased VPS: own application,
PostgreSQL database, environment configuration, users, employees, departments, branches, roles, module
configuration, file storage and backup process.

## Problem
Record the deployment model, its restrictions and how installations are built and operated.

## Options considered
1. Single-client, self-hosted, direct installation (systemd + nginx), no containers. **(confirmed model)**
2. Shared multi-tenant SaaS (rejected for now by PO).
3. Containerized self-hosting (rejected by PO: no Docker).
4. Managed hosting run by the vendor per client (not requested).

## Decision / recommendation
Option 1.
- No shared multi-tenancy; no `tenant_id`; no tenant switching, provisioning, subscriptions or cross-tenant authorization.
- No Docker, no microservices.
- Proposed operating details (these parts are recommendations): Ubuntu 24.04 LTS, nginx, gunicorn + worker under
  systemd, PostgreSQL 18, Let's Encrypt, release tarball with versioned directories and a `current` symlink,
  encrypted nightly backups with off-server copy, scripted upgrade and documented rollback.
- Environment-based configuration; no client constants in code; `FileStorage`/`JobQueue` interfaces.
- Future SaaS considerations are documented only (architecture-overview.md "Future SaaS notes").

## Consequences
- Isolation between clients by construction; simpler authorization (no tenant dimension).
- Operations burden per client: install, patch, back up, upgrade. Needs strong runbooks and scripts.
- Mobile distribution needs a deliberate model (DR-06).
- A SaaS conversion later is a significant but bounded project (see Future SaaS notes).

## Risks
| Risk | Mitigation |
|---|---|
| Inconsistent server setups | Single documented procedure, install verification script. |
| Upgrade failures at client sites | Backup-first scripted upgrade, rollback procedure, staging rehearsal. |
| Credentials mishandled during installation | Admin creates secrets on the server; no secrets in chat/repo. |
| Version skew between server and mobile app | Server enforces minimum app version; API versioning. |

## Related
deployment-architecture.md, operations docs, ADR-005.

## Revision history
- 2026-12-10 (review): deployment model unchanged (Ubuntu VPS, nginx, systemd, PostgreSQL, no Docker, no microservices). Status unchanged (PROPOSED, awaiting PO sign-off).
- 2026-12-10 (review of the decision brief): who installs, upgrades, maintains and supports client servers is not decided by this ADR; proposed register entry DR-43 (no recommendation made). Status unchanged (PROPOSED).
