# Module Architecture

Status: PROPOSED.

## 1. Module registry
Each module ships a manifest in code (not in the database). The database stores only the enabled state.

Manifest fields:
| Field | Meaning |
|---|---|
| `key` | Stable identifier (`payroll`). |
| `name`, `description` | For the admin UI. |
| `core` | True if always enabled. |
| `requires` | Hard dependencies: module keys that must be enabled. |
| `optional` | Soft dependencies: module keys that add optional capabilities when enabled. |
| `features` | List of `{key, name, default_enabled, requires_features}`; full key is `<module>.<feature>`. |
| `permissions` | Permission codes the module defines (`payroll.run.process`). Synced to DB at startup/migrate. |
| `events_published` / `events_consumed` | Named in-process events (see section 4). |
| `provides` | Interfaces offered to other modules (for example `AttendanceSource`). |

A startup check validates the whole registry: no unknown keys, no dependency cycles, no hard dependency on a
module that is not core or declared. A failed check stops the process.

## 2. Initial module list and dependencies
| Key | Type | Hard requires | Soft (optional) | Features (`module.feature`) |
|---|---|---|---|---|
| `organization` | Core | - | - | profile, departments, branches |
| `accounts` | Core | organization | - | (auth, roles, login-history) |
| `people` | Core | organization | - | directory |
| `modules` | Core | accounts | - | - |
| `audit` | Core | accounts | - | - |
| `files` | Core | accounts | - | - |
| `notifications` | Core | accounts | - | in-app, push |
| `approvals` | Core | accounts, people | notifications | - |
| `hr` | Optional | people | files | profiles, documents, history, onboarding |
| `attendance` | Optional | people | leave, hr | checkin, corrections, shifts, reports |
| `leave` | Optional | people, approvals | attendance | types, applications, balances, reports |
| `payroll` | Optional | people | **attendance** (as source), leave (DR-32), files | structures, runs, payslips, imports, reports |
| `requisitions` | Optional | approvals, people | files | types, requests, reports |
| `tasks` | Optional | people | files | tasks, personal-lists |
| `projects` | Optional | tasks | files | projects, reports |
| `finance` | Optional | approvals, people | files | expenses, budgets, advances, reimbursements |
| `sales` | Optional | people | files | quotations, invoices, parties |
| `announcements` | Optional | people, notifications | files | announcements |
| `messaging` | Optional | people, notifications, files | - | direct, groups |
| `documents` | Optional | files, people | - | folders, sharing |
| `calendar` | Optional | people | tasks, leave | events, invitations |
| `forms` | Optional | people | approvals, files | forms, submissions |

Key point: Payroll's hard dependencies exclude Attendance. Payroll defines an `AttendanceInputProvider` interface and
four providers: `attendance-module` (registered only when Attendance is enabled), `excel`, `csv`, `manual`.
Enabling or disabling Attendance never affects the other three.

Core `approvals` is not itself optional: leave, requisitions, finance, forms and attendance corrections depend on it.
Whether Organization Managers can disable approvals-based modules individually is unaffected.

`reports` is not a module. Each module owns its reports, gated by its own module/feature and permissions. The client
Reports hub lists whatever the user is allowed to open.

## 3. Boundary rules
1. A module may import only another module's public interface (`<module>.interface`), never `models`, `selectors`,
   `services`, or `api` internals.
2. Cross-module data references are by ID. A module that needs display data from another module asks that module's
   interface (for example `people.interface.get_employee_summary(ids)`), which applies its own authorization context.
3. Core modules may be referenced by FK (`people.Employee`, `organization.Department`, `accounts.User`) because they
   are always present. Optional modules never hold DB foreign keys into other optional modules.
4. An optional module that needs another optional module does it through a declared soft dependency and must work
   when the other module is off (feature simply absent).
5. Shared utilities live in `common/` and contain no business logic.
6. A CI check (import-linter or equivalent) enforces rules 1 and 3. A test enumerates the manifest to enforce rule 4
   by running the module test suite with every other optional module disabled.

## 4. Cross-module communication
Two mechanisms, both in-process:
1. **Interface calls**: synchronous function calls into `<module>.interface` for queries and commands.
2. **Domain events**: after commit, the owner module publishes a small event (`leave.application_approved`),
   other modules subscribe. Handlers are skipped when the subscribing module is disabled. Handlers that do heavy work
   enqueue a job. Events are not a public API and not persisted for replay (no event sourcing).

Approvals are the main example: the subject module calls `approvals.interface.submit(subject_ref, workflow_key)`;
when the request finishes, the approvals module calls back through a registered `ApprovalSubjectHandler` that the
subject module provides (`on_approved`, `on_rejected`). The approvals module never imports a subject module.

## 5. Enforcement of availability
Three layers, each tested:
1. **API gate**: DRF permission class `ModuleEnabled` driven by view attributes `module = "leave"` and
   optional `feature = "leave.applications"`. Missing declaration = error at URL-conf load (and a meta-test).
2. **Service gate**: service functions that can be called from jobs/events use `@requires_module("payroll")`
   so a code path other than HTTP cannot bypass it.
3. **Job gate**: `@module_task("payroll")` checks state when the task starts and skips with a recorded reason.
   Scheduled jobs are registered per module; their schedule is ignored while disabled.

State change rules (see BR-14..BR-18): enabling validates `requires`; disabling checks that no enabled module hard-depends
on it; the change is audited; the module's permissions remain defined but are inert while disabled.

Cache: enabled state is cached in-process with short TTL or per-request; the admin change bumps a version in the
database so every worker sees it within seconds. No Redis needed.

## 6. Disabled-module behaviour in clients
`GET /api/v1/modules/enabled` (for the current user) returns the enabled modules/features and the user's effective
permissions. Clients build navigation from it. This is for usability only; the server rechecks on every call.

## 7. Permission model (summary; see security-architecture.md)
Permission code `<module>.<resource>.<action>`, for example `leave.application.approve`. Role grants a permission with
a scope. Effective availability = module enabled AND permission held AND record within scope.

## 8. Module directory shape (reference for Phase 1; not created yet)
```
backend/orgflow/modules/<key>/
  manifest.py      # registry entry
  models.py        # private
  selectors.py     # read queries, scope-aware
  services.py      # commands, transactions, audit
  interface.py     # the ONLY thing other modules import
  api/             # views, serializers, urls (module-gated)
  events.py        # published event types
  tasks.py         # @module_task jobs
  tests/
```
