# Architecture Overview

Status: PROPOSED (nothing here is ACCEPTED until the PO approves the matching ADR).

## 1. Context
One installation per client organization. Three clients (web, Android, iOS) talk to one REST API served by one
backend application backed by one PostgreSQL database and a local file store. **Web and Android are the Phase 1 clients; iOS is a future first-class client that is deferred beyond Phase 1, not removed, and the architecture keeps it possible.**

```
 Web (browser)     Android app     iOS app (deferred beyond Phase 1)
      \                |             /
       \               |            /          HTTPS
        +--------------+-----------+
                       |
                 nginx (TLS, static SPA, /media via internal redirect)
                       |
                 gunicorn -> Django modular monolith (REST API /api/v1)
                    |            |              \
               PostgreSQL     File store        Job worker (same codebase, separate systemd unit)
               (data, jobs*)  (local disk,       |
                               behind interface) +-- push gateway / SMTP (outbound only)
```
`*` the job queue lives in PostgreSQL in the proposed design (DR-03/ADR-005); Redis is not in the baseline.

## 2. Style: modular monolith
One deployable backend. Code is organized into Django apps grouped as modules, each with a public interface and
private internals. Modules never import each other's models. No microservices.

Why not microservices: a small team, manual VPS deployments per client and a single database make
network-separated services pure overhead. A modular monolith keeps the option to extract a module later
because boundaries are enforced now.

Enforcement of boundaries (details in [module-architecture.md](module-architecture.md)):
- Each module exposes only `module/api.py`-style service functions and event types. Other modules import those,
  never `module.models`.
- An import-linter rule set in CI fails the build on forbidden imports (decision to add the tool is in Phase 1,
  approved with the ADR).
- Cross-module foreign keys are avoided: references to other modules' records are by ID, resolved through the
  owning module's interface. Exception: the core business capabilities (`people`, `organization`, `accounts`) are
  foundational and may be referenced by FK from any module.

## 3. Layers inside a module
`api` (DRF views/serializers, thin) -> `services` (business operations, transactions, permission/scope checks
called here) -> `models` (persistence, constraints) with `selectors` (read queries) alongside. Business logic never
lives in serializers, views or models' save hooks.

## 4. Platform services and core business capabilities
Full taxonomy and rationale: [module-architecture.md section 0](module-architecture.md). Summary:

**Core business capabilities** (always on, permission-gated, not configurable): `organization` (profile, departments, branches, hierarchy),
`people` (basic employee directory), `accounts` (users, authentication, sessions/tokens, roles, permissions, scopes, login history).

**Platform services** (infrastructure, always available, with execution and processing dependent on enabled consumers; no independent business workflows or business function of their own; *consumer-gated*): `modules` (registry, `is_enabled()`, gates),
`audit` (append-only recording), `files` (metadata, storage interface, authorized download), `notifications` (in-app store, push registry, delivery),
`approvals` (workflow runtime for leave, requisitions, expenses, forms, attendance corrections), `jobs` (Phase 2).

A platform service is usable only on behalf of an enabled consuming module/feature. Being internally essential does not force an organization to adopt
an associated business capability: with no approval-using module enabled there is no approvals screen; with no file-using module enabled no upload is
possible; push notifications are a configurable feature. Files, notifications, approvals and jobs are built in Phase 2.

## 5. Request flow (every API request)
1. nginx -> gunicorn.
2. Authentication (session cookie for web, bearer token for mobile) -> `request.user`; rejects deactivated users.
3. **Module gate** (DR-09): the view declares `module`; if that module is disabled the request fails with
   `403 MODULE_DISABLED`.
4. **Feature gate** (DR-09): if the view declares a `feature` and it is disabled while the module is enabled, the request
   fails with `403 FEATURE_DISABLED`.
5. **Permission check**: the view declares the required permission code; a missing permission fails with
   `403 PERMISSION_DENIED`.
6. **Scope-limited object lookup**: the service layer loads the object **through a scoped selector**
   (department/branch/own/reports filters), so an out-of-scope object is simply not found (404). This is the IDOR defense.
7. Transaction, business rule, audit entry, response.

Authentication (step 2) comes first, so an unauthenticated request receives 401 before any gate is evaluated. Steps 3 to 5 are
separate, independently testable and mandatory; the module and feature gates do not depend on the caller's permissions, and
permissions never override them. A meta-test fails the build if a route lacks a declaration.

## 6. Background work
Same codebase, separate process. Every task declares its module (`@module_task("payroll")`) and checks enabled state
at start. Examples: import processing, PDF generation, payroll run, notification delivery, reminders, scheduled
jobs. Mechanism PROPOSED: PostgreSQL-backed queue + systemd timers (ADR-005, DR-03). Tasks are idempotent and
safe to retry. Evaluation (transactional enqueue, claiming, retries, recovery, scheduling, module disable) and spike acceptance tests:
[background-jobs.md](background-jobs.md).

## 7. Configuration
12-factor style environment variables, loaded from `/etc/orgflow/orgflow.env` (not in the repo). No client-specific
values in code. Business configuration (organization info, module state, leave types...) lives in the database.
Deployment configuration (hosts, paths, secrets, SMTP, push credentials) lives in the environment. See
[deployment-architecture.md](deployment-architecture.md).

## 8. Interfaces that isolate infrastructure (for portability)
| Interface | Default implementation | Purpose |
|---|---|---|
| `FileStorage` | Local disk under a configured directory | Allow S3-compatible storage later or in SaaS. |
| `JobQueue` | PostgreSQL-backed | Allow Celery/Redis later. |
| `PushGateway` | Selected by DR-07 | Isolate Expo/FCM/APNs. |
| `MailSender` | SMTP via Django | Isolate email provider. |
| `PdfRenderer` | Selected by DR-17 | Isolate PDF engine. |

Each interface has one implementation now. Do not build a second one until it is needed.

## 9. Clients
- **Web**: responsive React single-page app, static files served by nginx (DR-01).
- **Mobile**: one React Native (Expo) codebase for Android and iOS. Phase 1 delivers and tests Android only; iOS implementation and native testing start when the PO schedules iOS.
- **Shared**: OpenAPI schema generated by the backend; TypeScript types/client generated from it into a shared
  package. UI code is not shared between web and mobile.

## 10. Quality attributes (targets, to confirm DR-26)
| Attribute | Target |
|---|---|
| Size | <= ~500 employees, ~200 concurrent users per installation. |
| API latency | p95 < 500 ms for typical list/detail calls on a 2 vCPU/4 GB VPS. Heavy jobs run in the worker. |
| Availability | Single server; planned downtime for upgrades. No HA in the initial release. |
| Recovery | RPO <= 24 h (nightly backup; WAL archiving optional for tighter RPO), RTO a few hours by documented restore. |
| Security | OWASP ASVS Level 2 as the reference checklist. |

## 11. Future SaaS notes (documentation only; nothing here is implemented)
If OrgFlow later becomes shared multi-tenant SaaS, expect to revisit:
1. **Tenant scoping**: add a tenant identifier to all data models, enforce it with a mandatory manager/queryset
   filter and possibly PostgreSQL row-level security. Today there is a single `Organization` row, and models do not
   carry its ID. Keeping all queries inside module selectors (rule in coding standards) means a tenant filter can
   later be added in one place per module.
2. **Identity**: user identity may become global with tenant memberships; permission checks gain a tenant dimension.
3. **Module state** becomes per tenant; the registry already isolates this behind `is_enabled()`.
4. **Files**: switch `FileStorage` to object storage with per-tenant prefixes.
5. **Jobs**: move `JobQueue` to Celery/Redis or similar; add per-tenant fairness.
6. **Configuration/branding/domains** become tenant data rather than environment values.
7. **Operations**: migrations across many tenants, per-tenant backup/restore, noisy-neighbour limits, billing.
8. **Mobile distribution**: a single store app with tenant discovery instead of server URL entry.

What the initial design does to keep that door open at no extra cost: environment-based configuration; no
client-specific constants; selectors as the only read path; interfaces for storage/jobs/push/mail/PDF; UUID keys;
module state behind one API. What it deliberately does not do: `tenant_id` columns, tenant middleware,
per-tenant settings tables.
