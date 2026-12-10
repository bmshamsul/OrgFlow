# ADR-008: Module and feature management

Status: PROPOSED
Date: 2026-12-10

## Context
The Organization Manager must enable/disable modules and individual features. Disabled functionality must be
unreachable by API, direct URL and background jobs. Availability is separate from user permissions. Disabling one module
must not break unrelated ones. Payroll must not require Attendance.

## Problem
Design where module definitions live, where state lives, and how enforcement works.

## Options considered
1. Registry in code (manifests) + enabled state in the database; enforcement via API/service/job gates.
2. Database-defined modules and dependencies (fully dynamic).
3. Build-time/compile-time inclusion of modules per client (different builds per install).
4. Feature-flag service (external).

## Decision / recommendation
**Option 1.** Manifests define key, hard requires, optional (soft) dependencies, features, permissions. Database stores
`ModuleState` and `FeatureState` only. Core business capabilities and platform services cannot be disabled; platform services are consumer-gated (see the fourth gate below), and `notifications.push` is a configurable feature (DR-40). Enabling requires hard dependencies;
disabling is blocked while an enabled module hard-depends on it. Data is retained on disable. Registry is validated
at startup. Enforcement uses **four gates** (the same four named everywhere in the documentation):
1. API gate (DRF permission class driven by view attributes; undeclared routes fail the meta-test/startup).
2. Service gate (decorator for non-HTTP entry points; event handlers of a disabled module are skipped by this gate).
3. Job gate (decorator for tasks and schedules).
4. Consumer gate (calls into a platform service are rejected when the consuming module/feature is disabled).
There is no fifth mechanism; skipping events is behavior of the service gate.
The response for a disabled module is `403` with error code `MODULE_DISABLED` / `FEATURE_DISABLED` (DR-09;
alternative: 404 to hide existence).
Rejected: option 2 (dependencies are code facts), option 3 (one artifact for all installs keeps support simple),
option 4 (extra infrastructure).

## Consequences
- One artifact serves every client; configuration differs by database state.
- Disabled-module tests are mandatory per module (testing-strategy.md).
- Adding a module means adding a manifest and declaring gates on every route.
- Features within a module may depend on other features of the same module; cross-module feature dependencies are
  expressed at module level only.

## Risks
| Risk | Mitigation |
|---|---|
| A route or task forgets its gate | Startup validation + meta-test over URL conf and task registry. |
| Stale cache lets a disabled module work briefly | Version counter in DB, short in-process TTL, per-request check on sensitive modules. |
| Hidden coupling via shared tables | Boundary rules (ADR-005); run each module's tests with other optional modules disabled. |
| Data orphaned after disable | Data retained; re-enable restores; documented. |

## Related
ADR-005, ADR-007, module-architecture.md.

## Revision history
- 2026-12-10: added consumer gating for platform services and the configurable feature `notifications.push` (DR-40). Status unchanged (PROPOSED).
- 2026-12-10 (wording): enforcement is named consistently as **four gates**: API, service, job, consumer. Skipping events of a disabled module is behavior of the service gate, not a fifth gate.
