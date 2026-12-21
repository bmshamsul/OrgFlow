# Module Architecture

Status: PROPOSED.

## 0. Taxonomy: infrastructure vs business capability (revised 2026-12-10; approved by the PO on 2026-12-10 as DR-40a, decision-register.md Part H)
Four categories. The question for each is "may the Organization Manager switch it off, and why or why not?"

| Layer | Meaning | Configurable by Organization Manager? | Members |
|---|---|---|---|
| **Platform services** | Internal infrastructure other modules build on. Have **no business function of their own**. Operations are *consumer-gated*: a call is allowed only if the consuming module/feature is enabled (section 5, gate 4). | No. They are always available as infrastructure; their execution and processing depend on enabled consumers, and they provide no independent business workflows. Their availability never forces an organization to use any business capability. | `modules` (registry and gates), `audit` (recording), `files` (storage), `notifications` (delivery), `approvals` (workflow engine), `jobs` (background execution, Phase 2), `printing` (the company print design applied to printed documents) |
| **Core business capabilities** | Minimum business functions without which no installation can operate: structure, people, users. Permission-gated. | No (an installation cannot function without them). | `organization`, `people`, `accounts` (users, roles, sessions, login history) |
| **Optional business modules** | Business areas an organization chooses. | **Yes**, subject to dependencies. | `hr`, `attendance`, `leave`, `payroll`, `requisitions`, `tasks`, `projects`, `finance`, `sales`, `announcements`, `messaging`, `documents`, `calendar`, `forms` |
| **Features** | Switchable capabilities inside a module (`module.feature`). | Yes where the manifest marks them configurable. | For example `sales.quotations`, `sales.invoices`, `leave.balances`, `notifications.push` (recognized as a feature; its configuration policy, configurable and default on, is governed separately by DR-40b) |

Design rules that follow:
1. A platform service exposes no standalone menu, screen or workflow. If every module that consumes it is disabled, it is invisible and dormant (its tables stay, nothing runs, nothing is reachable).
2. A business module never forces another business module on through a platform service. Example: Leave needs approvals. Enabling Leave makes the approval *engine* usable for leave only. It does not enable Requisitions, Finance or Forms, and the organization sees approval screens only for the subject types of modules it enabled.
3. "Required by something internally" is not a reason to make a capability non-configurable. Non-configurable status is limited to the table above and each entry is justified in 0.1.
4. Core business capabilities are always on but still require permissions. Payroll depending on `people` does not force the organization to use the `hr` module (employee profiles, documents, history), which stays optional.

### 0.1 Platform service and core capability details
| Service / capability | Why always on | User-facing surface | How availability is still controlled |
|---|---|---|---|
| `modules` | It is the mechanism that enforces availability. | The module/feature configuration screen (permission `modules.config.manage`). | n/a |
| `audit` | Auditing is a security control (BR-95/96); letting it be switched off would defeat it. | Audit log viewer and login history (permission-gated, `audit.log.view`). | Entries are written only for actions that happened; disabled modules produce none. |
| `files` | Storage mechanics are shared by many modules. | **None.** There is no generic upload or browse screen (that is the optional `documents` module). | Upload is by *purpose*: `POST /files/` requires `purpose=<module>.<name>` registered by a module manifest. The request is allowed only if that module/feature is enabled and the caller holds that module's attach permission. Download goes through the owning record's rules (BR-91). With no consuming module enabled, no upload is possible. |
| `notifications` | Delivery plumbing (in-app store, push device registry, sender). | The caller's own notification list and read state, available to all users. | Creation requires the *source* module enabled (BR-98). Items from a module disabled later are hidden at read time. In-app delivery is not configurable. **Push is the configurable feature `notifications.push`** (default on): an organization may turn it off, for example to avoid an external gateway (DR-07). When off, nothing is sent, device registration returns `FEATURE_DISABLED`, and clients show that push is unavailable (the web page says so; the Android settings show a note). (Push configurability approved by the PO on 2026-12-10 as DR-40b; the taxonomy wording approved as DR-40a; decision-register.md Part H.) |
| `approvals` | Shared workflow runtime used by several modules. | Approver inbox and workflow configuration. | Inbox lists only items whose subject module/feature is enabled. Workflow configuration endpoints are gated by the subject type's module. If no approval-using module is enabled, there is no approvals screen. |
| `jobs` | Background execution mechanism. | Failed-jobs admin list (permission-gated). | Task execution is module-gated (background-jobs.md). |
| `printing` | One company-wide look (logo, letterhead, footer, colours, fonts, paper, watermark) shared by every printed document, so documents of different modules look alike and a design change is made once. | Settings > Print designs (`printing.design.manage`; sample previews only). | Rendering is consumer-gated: a module registers its printable kinds and draws its own body through `printing.interface.render`; the owning module and feature must be enabled. It imports no business module. |
| `organization` | The organization profile, departments and branches define the scope of everything else. | Org profile, departments, branches, hierarchy. | Permission-gated. |
| `people` | Minimal employee directory is the anchor for users, scopes and every module. | Directory. | Permission-gated; richer HR data lives in optional `hr`. |
| `accounts` | Authentication and authorization. | Users, roles, assignments, sessions. | Permission-gated. |

Revision note: the earlier text called all eight of these "Core modules (always on)". The behaviour is mostly unchanged. The change is the
explicit separation of infrastructure (no business function, consumer-gated) from core business capabilities, and making push configurable.

## 1. Module registry
Each module ships a manifest in code (not in the database). The database stores only the enabled state.

Manifest fields:
| Field | Meaning |
|---|---|
| `key` | Stable identifier (`payroll`). |
| `kind` | `platform`, `core` or `optional` (section 0). Replaces the earlier boolean `core`. |
| `name`, `description` | For the admin UI. |
| `requires` | Hard dependencies on **core or optional** modules that must be enabled. Not used for platform services. |
| `optional` | Soft dependencies: modules that add optional capabilities when enabled. |
| `consumes` | Platform services the module uses, and the purposes it registers (for example `files: [leave.attachment]`, `approvals: [leave.application]`, `notifications: [leave.*]`). Documentation plus the source of consumer gating. |
| `features` | List of `{key, name, default_enabled, configurable, requires_features}`; full key is `<module>.<feature>`. |
| `permissions` | Permission codes the module defines (`payroll.run.process`), each optionally `sensitive`. Synced to DB at startup/migrate. |
| `events_published` / `events_consumed` | Named in-process events (see section 4). |
| `provides` | Interfaces offered to other modules (for example `AttendanceInputProvider`). |

A startup check validates the whole registry: no unknown keys, no dependency cycles, `requires` never names a `platform` module or an
optional module from a core module, no optional-to-optional hard dependency except those documented below, every consumed purpose registered by exactly one module.
A failed check stops the process.

## 2. Initial module list and dependencies
| Key | Kind | Hard requires (core/optional) | Soft (optional) | Platform services consumed | Features (`module.feature`) |
|---|---|---|---|---|---|
| `modules` | platform | - | - | - | (config) |
| `audit` | platform | - | - | - | (recording; viewer is permission-gated) |
| `files` | platform | - | - | - | (purposes registered by consumers) |
| `notifications` | platform | - | - | - | in-app (fixed), **push (configurable)** |
| `approvals` | platform | - | - | notifications | (workflow runtime; subject types registered by consumers) |
| `jobs` | platform | - | - | - | (Phase 2) |
| `printing` | platform | - | - | files, audit | - |
| `organization` | core | - | - | audit | profile, departments, branches |
| `accounts` | core | organization | - | audit | auth, users, roles, login-history |
| `people` | core | organization | - | audit | directory |
| `hr` | optional | people | - | files, audit | profiles, documents, history, onboarding |
| `attendance` | optional | people | leave, hr | approvals (corrections), notifications | checkin, corrections, shifts, reports |
| `leave` | optional | people | attendance | approvals, notifications, files | types, applications, balances, reports |
| `payroll` | optional | people | **attendance** (as source), leave (DR-32) | files, notifications, jobs | structures, runs, payslips, imports, reports |
| `requisitions` | optional | people | - | approvals, files, notifications | types, requests, reports |
| `tasks` | optional | people | - | files, notifications | tasks, personal-lists |
| `projects` | optional | tasks | - | files | projects, reports |
| `finance` | optional | people | payroll (DR-31, not planned) | approvals, files, notifications | expenses, budgets, advances, reimbursements |
| `sales` | optional | people | - | files, jobs (PDF) | quotations, invoices, parties |
| `announcements` | optional | people | - | notifications, files | announcements |
| `messaging` | optional | people | - | notifications, files | direct, groups |
| `documents` | optional | people | - | files | folders, sharing |
| `calendar` | optional | people | tasks, leave | notifications | events, invitations |
| `forms` | optional | people | - | approvals (optional), files | forms, submissions |

Changes from the earlier table: approvals, files, notifications moved from "hard requires" to "platform services consumed", so
enabling Leave no longer implies a dependency on another business module; the only hard dependencies left are on core capabilities (`people`) and
the genuine `projects -> tasks`.

Key point: Payroll's hard dependencies exclude Attendance. Payroll defines an `AttendanceInputProvider` interface and
four providers: `attendance-module` (registered only when Attendance is enabled), `excel`, `csv`, `manual`.
Enabling or disabling Attendance never affects the other three.

`reports` is not a module. Each module owns its reports, gated by its own module/feature and permissions. The client
Reports hub lists whatever the user is allowed to open.

**Reports hub and department report (Phase 8, RPT-01, RPT-10).** A module describes its reports with
`modules.interface.register_report(ReportDescriptor(...))` in its `apps.py` (key, title, module, feature, permission, description,
web path, filters, CSV). `GET /api/v1/reports` returns only the reports whose module and feature are on and whose permission the caller
holds in any scope; the check is quiet (no security-log entry for a card that is simply not shown). The department report (owner:
`organization`, permission `organization.report.view`) asks the enabled modules through
`register_department_provider(module, provider, feature=, permission=, order=)`; a provider receives a `DepartmentContext` (the department
and its sub-departments, the active people the viewer's scope reaches, the month, the viewer, the scope) and returns a `Section` of
`Figure`s, or nothing. A provider is called only while its module and feature are on and, when it names a `permission`, only for a
viewer who holds it (Payroll names `payroll.report.view`). A failing provider is logged, listed in `unavailable` and never breaks the
page. The employee report (owner: `people`, permission `people.report.view`) groups by department, branch and job title and by every
*dimension* another module registers with `people.interface.register_dimension` (HR: employment type; a private field is offered only
to a viewer whose `hr.private.view` reaches everyone). No module imports another for any of this.

## 3. Boundary rules
1. A module may import only another module's public interface (`<module>.interface`), never `models`, `selectors`,
   `services`, or `api` internals.
2. Cross-module data references are by ID. A module that needs display data from another module asks that module's
   interface (for example `people.interface.get_employee_summary(ids)`), which applies its own authorization context.
3. Core business capabilities may be referenced by FK (`people.Employee`, `organization.Department`, `accounts.User`) because they
   are always present. Optional modules never hold DB foreign keys into other optional modules. References to platform-service records
   (files, approval requests, notifications) are by ID through the service interface, so a module's tables never depend on a service's tables.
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
subject module provides (`on_approved`, `on_rejected`, `on_cancelled`, each with the user who acted). The approvals module
never imports a subject module. The handler also declares `approve_permission`, the business permission a person needs to be
named as an approver by user or by access level (`leave.application.approve`); organizational approvers (line manager,
department head, branch head) need none. Lock order for code that changes a subject that may have an open request is always
request (`approvals.interface.lock_open_request`), then the subject record, then the owner's own lock.

## 5. Enforcement of availability
Four enforcement gates (API, service, job, consumer), each tested:
1. **API gate**: DRF permission class `ModuleEnabled` driven by view attributes `module = "leave"` and
   optional `feature = "leave.applications"`. Missing declaration = error at URL-conf load (and a meta-test).
2. **Service gate**: service functions that can be called from jobs/events use `@requires_module("payroll")`
   so a code path other than HTTP cannot bypass it. Event handlers of a disabled module are skipped by this gate.
3. **Job gate**: `@module_task("payroll")` checks state when the task starts and skips with a recorded reason.
   Scheduled jobs are registered per module; their schedule is ignored while disabled.
4. **Consumer gate** (platform services): every call into a platform service carries a consumer (`module`, `feature`, `purpose`). The service
   rejects the call if the consumer is disabled (`MODULE_DISABLED`/`FEATURE_DISABLED`). Examples: `POST /files/` with a purpose of a disabled module;
   an approvals workflow-configuration request for a disabled module's subject type; notification creation for a disabled source module;
   push registration when `notifications.push` is off. The approver inbox and notification list filter out items of disabled modules.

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
