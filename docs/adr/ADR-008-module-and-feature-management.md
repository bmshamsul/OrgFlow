# ADR-008: Module and feature management

Status: ACCEPTED (2026-12-10, by the Product Owner; scope limited as stated in "Scope of acceptance")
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
`ModuleState` and `FeatureState` only. Core business capabilities and platform services cannot be disabled; platform services are consumer-gated (see the fourth gate below), and `notifications.push` is a configurable feature (DR-40b, approved by the PO on 2026-12-10). Enabling requires hard dependencies;
disabling is blocked while an enabled module hard-depends on it. Data is retained on disable. Registry is validated
at startup. Enforcement uses **four gates** (the same four named everywhere in the documentation):
1. API gate (DRF permission class driven by view attributes; undeclared routes fail the meta-test/startup).
2. Service gate (decorator for non-HTTP entry points; event handlers of a disabled module are skipped by this gate).
3. Job gate (decorator for tasks and schedules).
4. Consumer gate (calls into a platform service are rejected when the consuming module/feature is disabled).
There is no fifth mechanism; skipping events is behavior of the service gate.
The response for a disabled module is `403` with error code `MODULE_DISABLED` / `FEATURE_DISABLED` (DR-09 option (a), approved by the PO on 2026-12-10 with the check order authentication, module gate, feature gate, permission; the 404 alternative was not chosen).
Rejected: option 2 (dependencies are code facts), option 3 (one artifact for all installs keeps support simple),
option 4 (extra infrastructure).

## Scope of acceptance (verified 2026-12-10)
The PO accepted this ADR on the condition that its scope covers only the approved decisions DR-40a, DR-40b and DR-09, with no additional decisions (decision-register.md Part H).
**Covered by the acceptance:**
- DR-40a: the four categories (platform services, core business capabilities, optional business modules, features) with their members and the four design rules of module-architecture.md section 0; core business capabilities and platform services cannot be disabled by the Organization Manager; platform services are always available as infrastructure, their execution and processing depend on enabled consumers, and they provide no independent business workflows; the four enforcement gates (API, service, job, consumer).
- DR-40b: `notifications.push` is a configurable feature, default on (a feature whose configuration policy is governed by DR-40b).
- DR-09: option (a). A disabled module returns HTTP 403 `MODULE_DISABLED`, a disabled feature of an enabled module returns HTTP 403 `FEATURE_DISABLED`, with the check order authentication, module gate, feature gate, permission.
**Present in the text above but NOT covered by the acceptance** (no approved decision among DR-40a, DR-40b and DR-09 decides them; they are carried by the approved Phase 1 plan card P1-B and module-architecture.md and are not new decisions of this ADR): the manifest/registry design and database tables `ModuleState` and `FeatureState` (Option 1 versus options 2 to 4); the dependency enforcement rules for enabling and disabling; retention of data when a module is disabled; startup validation of the registry; skipping of event handlers by the service gate beyond the gate definition; the cache and version-counter mechanism; the consequences and risks lists. Any of these can be accepted later by the PO or changed without superseding this ADR.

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
- 2026-12-10 (decision recording): DR-40b and DR-09 are approved (decision-register.md Part H). The taxonomy wording (DR-40a) is not yet approved, and the PO's instruction accepts this ADR only after DR-40a, DR-40b and DR-09 are recorded. **Status remains PROPOSED** until the PO confirms DR-40a and instructs the status change.
- 2026-12-10 (acceptance): the PO set this ADR to ACCEPTED after DR-40a, DR-40b and DR-09 were recorded (decision-register.md Part H). Scope limited as above; no additional decisions introduced. Wording clarification A (platform services are always available as infrastructure) was applied.
- 2026-12-11 (scope clarification, PO decision D-5; **status unchanged, still ACCEPTED with the scope above**): the PO confirmed that the P1-B plan card, not this ADR, authorizes the P1-B work on the module manifest, registry validation, the `ModuleStateProvider` interface, the in-memory/test provider, the four gates and route-declaration enforcement. The database `ModuleState` and `FeatureState` tables, the database-backed provider, enable/disable services and dependency rules, organization-level module configuration and the module-toggle administration API stay in P1-G. The acceptance scope in this ADR is not broadened (decision-register.md Part H).
