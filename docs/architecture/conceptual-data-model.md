# Conceptual Data Model

Status: PROPOSED. Conceptual only: no models, migrations or exact column types. Final schema is designed per
module in Phase 1+ against [database-standards.md](../standards/database-standards.md).

There is **no `tenant_id`** anywhere. Exactly one `Organization` row exists per installation.

## 1. Conventions (apply to every entity unless stated)
- Primary key: UUIDv7.
- `created_at`, `updated_at` (UTC); `created_by`, `updated_by` where the actor matters.
- Soft state via `is_active` / `status`; no hard delete of business-history records (BR-05).
- Foreign keys into Core modules allowed; between optional modules only IDs (module-architecture.md section 3).
- Money: decimal + currency code. Dates vs timestamps are chosen deliberately (leave dates are dates; check-ins are timestamps).

## 2. Ownership map
| Module | Owns |
|---|---|
| organization | Organization, Department, Branch |
| people | Employee (basic directory record), EmployeeAssignment (only if DR-21 approves additional work assignments) |
| accounts | User, Role, RolePermission, UserRole (role assignment), RoleAssignmentTarget, AuthToken (mobile), LoginEvent, PasswordReset |
| modules | ModuleState, FeatureState |
| audit | AuditEntry |
| files | FileObject (metadata), FileLink |
| notifications | Notification, NotificationPreference, PushDevice |
| approvals | ApprovalWorkflow, ApprovalLevel, ApprovalRequest, ApprovalStep, ApprovalComment |
| hr | EmployeeProfileDetail, EmployeeDocument (links to FileObject), EmploymentRecord, OnboardingTemplate, OnboardingItem |
| attendance | Shift, ShiftAssignment, AttendanceRecord, CorrectionRequest |
| leave | LeaveType, LeaveBalance, LeaveLedgerEntry, LeaveApplication |
| payroll | SalaryStructure, SalaryComponent, EmployeeSalary, PayPeriod, PayrollRun, PayrollRunLine, PayrollLineItem, Payslip, AttendanceInput, ImportTemplate, ImportBatch, ImportRow |
| requisitions | RequisitionType, Requisition |
| tasks | Task, TaskComment, TaskList |
| projects | Project, ProjectMember |
| finance | ExpenseCategory, ExpenseClaim, Budget, BudgetAllocation, Advance, Reimbursement |
| sales | Party (customer/vendor), Contact, Quotation, QuotationLine, Invoice, InvoiceLine, Payment, DocumentSequence |
| announcements | Announcement, AnnouncementTarget, AnnouncementRead |
| messaging | Conversation, ConversationMember, Message |
| documents | Folder, FolderShare |
| calendar | Calendar, Event, EventInvitation, Reminder |
| forms | FormDefinition, FormField, FormSubmission, SubmissionValue |

## 3. Core entities and relationships
```
Organization (1 row)
  |-- Department (tree: parent_id)  --- head_employee_id -> Employee
  |-- Branch

Employee --(department_id)--> Department
Employee --(branch_id)-----> Branch
Employee --(manager_id)----> Employee     (reporting tree)
User --(employee_id, optional, unique)--> Employee
User >--< Role  (UserRole)         Role >--< Permission-code (RolePermission with scope)
UserRole >--< Department/Branch (RoleAssignmentTarget, include_descendants): access targets belong to ONE role assignment
Employee >--< Department/Branch (EmployeeAssignment, optional, DR-21): organizational fact, grants NO access
ModuleState(module_key, enabled, changed_by, changed_at)   FeatureState(feature_key, enabled, ...)
AuditEntry(actor_user_id, action, entity_type, entity_id, at, request_id, ip, changes)
```
Key constraints:
- Department: no cycles (check in service + DB trigger or recursive check on write); unique name among siblings.
- Employee: unique employee code; manager chain acyclic; department/branch required for active employees.
- User: unique normalized login (email or username, DR-18); at most one User per Employee (partial unique index).
- RolePermission: unique (role, permission code, scope).
- ModuleState: unique module_key; rows reflect manifest.

## 3a. Organizational structure review (2026-12-10): assignment vs access
Entities and what each means:
| Concept | Entity / field | Meaning | Grants access? |
|---|---|---|---|
| Department hierarchy | `Department.parent_id` (tree) | Structure. Unique sibling names, acyclic. `head_employee_id` is the department head (an approver rule, distinct from "manager"). | No |
| Branch | `Branch` (flat list; address/location) | Physical office/location. Independent of departments. | No |
| Primary department / branch | `Employee.department_id`, `Employee.branch_id` (required for active employees) | The employee's home position. Used for scope evaluation of records about this employee and for default ranges. | Indirectly: only as the **default range** of department/branch-scoped role grants held by their linked user. |
| Reporting manager | `Employee.manager_id` (single, acyclic, active employee, any department/branch) | Reporting line; source of `reports` scope and the "manager" approver rule. | Only via a role holding a `reports`-scoped grant. A manager without such a role gets nothing. |
| Additional work assignments | `EmployeeAssignment(employee, department?, branch?, title?, starts_on, ends_on)` **only if the PO confirms the need (DR-21)** | Employee also works in another department/branch (shared staff, floating employees). | **No.** Informational: shown in directory rosters and headcount reports. Not used by scope resolution. |
| Access targets | `RoleAssignmentTarget(user_role, kind: department/branch, target_id, include_descendants)` | Explicit extra ranges for one role assignment (authorization-model.md section 3). | Yes, for that assignment's department/branch-scoped grants only. |

Do employees need to work across several branches or departments? The brief does not say. Common real cases: a regional HR officer covering
several branches (this is **access**, solved by access targets, not by assignments), a technician rotating between sites, shared staff in two departments
(these are **assignments**). Recommendation: implement primary department/branch only in Phase 1; keep `EmployeeAssignment` as a designed extension
(additive table, no change to existing tables); build it only if the PO confirms real cases (DR-21). Do not make any permission depend on it.

Implications of the recommendation:
- Authorization stays simple and predictable: a record about employee E belongs to E's **primary** department/branch for scope purposes. A department
  head of E's secondary department does not see E's salary or leave unless given a role/target for it.
- Rosters ("who works in Branch B today") would not include visiting staff until assignments exist.
- Attendance (Phase 2): the branches where an employee may check in could later come from assignments; until then use the primary branch plus configurable allowed locations (DR-27).
- Transfers change the primary department/branch (audited, permission `people.employee.transfer`), immediately changing implicit ranges of that employee's user.
- Employee history of departments/branches is kept in audit in Phase 1 and in `hr.EmploymentRecord` from Phase 2.
- Employees do not automatically have access to any branch where they work, whether primary or additional.

Also decided in this review: a user without a linked employee (for example the installation administrator) receives nothing from `own`, `reports` or
implicit ranges and relies on `organization`-scope grants or explicit targets. A manager who is deactivated leaves reports with `manager_id` pointing to an inactive employee;
the service blocks deactivation of an employee who still has active reports unless a replacement manager is supplied or the admin confirms (cleanup path).

## 4. Module entities (summary)
### HR records (optional module `hr`, P2-B)
`HrFieldSection(key, name, order, is_active)` -> `HrField(section, key, label, help_text, field_type, options, validation,
required, on_onboarding, private, employee_can_edit, is_active, is_system, order)`; one `HrFieldValue(employee, field,
value JSON, updated_by)` per employee and field (unique pair). The built-in personal and employment fields are `is_system`
rows (key and type fixed, everything else editable). A file value holds the id of its file; the `files` link owner is the
`HrFieldValue` row, and a cleared or replaced file is retired (purged) so it can no longer be downloaded.
`HrDocumentType(name, private, requires_expiry, is_active)` -> `EmployeeDocument(employee, document_type, title, issued_on,
expires_on, is_active)` with one linked file. `EmploymentEvent(employee, kind, effective_date, details, created_by)` is the
history (joined, status_change, transfer, manager_change, job_title_change, note, confirmation).
`OnboardingTemplate(name, is_default, is_active)` -> `OnboardingTaskTemplate(order, title, assignee_rule, assignee_user,
due_offset_days)`; `OnboardingChecklist(employee, template, template_name, status, started_on)` -> `OnboardingTask(order,
title, assignee_rule, assignee_user, due_on, done_at, done_by, note)`. At most one checklist is `in_progress` per employee
and template (partial unique index).
Permissions: `hr.profile.view|update`, `hr.private.view|update` (sensitive), `hr.field.manage` (sensitive, organization-only),
`hr.document.view|manage`, `hr.document_private.view` (sensitive), `hr.history.view|manage`, `hr.onboarding.view|manage`.

### Approvals (platform service)
`ApprovalWorkflow(key, subject_type, active, notice_only_role_ids)` -> `ApprovalLevel(order, approver_rule, rule_param, quorum)`.
`ApprovalRequest(subject_module, subject_type, subject_id, workflow_snapshot, status, requested_by, requester,
is_notice)` -> `ApprovalStep(level_order, approver_user_id (null for a notice), decision, decided_at,
decided_as, escalated_from_employee_id, escalation_reason)` and `ApprovalComment`.
`decided_as` is `approver` (assigned), `superior` (someone above the requester in the reporting line decided
the current level) or `notice` (top management gave notice; nobody was asked). `escalated_from` names the
employee a level first pointed at when that person had no active account (reason `no_account`, `inactive_employee`, or `decided_earlier` when the rule's person already decided an earlier level as superior).
`notice_only_role_ids` lists access levels whose holders give notice instead of asking; requesters with no
line manager are always notice-only (PO decision 2026-12-14, business-rules BR-61, BR-64, BR-66).
The request stores a **snapshot** of the workflow at submission so later workflow edits do not alter in-flight
requests. The subject is referenced by (module, type, id) with no DB FK.

### Files (platform service)
`FileObject(id, storage_key, original_name, content_type, size, sha256, uploaded_by, created_at, status)`;
`FileLink(file_id, owner_module, owner_type, owner_id, purpose)`. Access is decided by the owner module through a
registered `FileAccessPolicy`.

### Leave
`LeaveType(code, name, paid, annual_entitlement, carry_over...)` (fields beyond the stated "configuration of leave types"
need PO input), `LeaveApplication(employee_id, type, start, end, days, status, approval_request_id)`,
`LeaveLedgerEntry(employee_id, type, delta, reason, ref)` (balance = sum of ledger, never an editable counter).

### Attendance
`AttendanceRecord(employee_id, check_in_at, check_out_at, source, location?, device?)`; corrections are
`CorrectionRequest` rows producing a new effective record while the original is retained (BR-41).

### Payroll (independent of Attendance)
- `SalaryStructure` + `SalaryComponent(kind: earning|deduction, calc: fixed|percent)`.
- `EmployeeSalary(employee_id, structure_id, basic, effective_from)` (history by effective date).
- `PayPeriod`, `PayrollRun(period, status: draft|calculated|finalized)`, `PayrollRunLine(employee_id, ...)`,
  `PayrollLineItem(component, amount)`, `Payslip(run_line_id, file_id?)`. A run line also keeps the person's code, name, job title, department and branch of that month.
- `AttendanceInput(employee_id, period, present/absent/unpaid-leave days, overtime hours, late count, source: manual|import|attendance)` is Payroll's own table (`attendance` means "the OrgFlow modules": Attendance and Leave through providers). The Attendance module never writes to it; the `attendance-module`
  provider copies/reads through Attendance's interface when Attendance is enabled.
- `ImportTemplate(name, kind, column_mapping)`, `ImportBatch(file_id, period, status, template_id, mapping, row counts, errors, preview)`. Rows are not stored: the file is kept through the files service and every row is checked again from it.
- `PayrollRun` stores snapshots of salary and inputs used (BR-54). Finalized runs immutable (BR-55).

### Finance
`ExpenseClaim(employee_id, category, amount, currency, status, approval_request_id)` with attachments by FileLink;
`Budget(department_id, period)`, `BudgetAllocation`; utilization is derived (sum of approved expenses), not stored as
an editable counter; `Advance`, `Reimbursement` link to claims.

### Sales
`Party(kind flags: customer, vendor)`, `Contact`, `Quotation`/`Invoice` with lines, tax and discount as line/doc
level amounts stored (not recomputed from current rates), `Payment`, `DocumentSequence` for numbering (row-locked).

### Forms
`FormDefinition` + `FormField(type: text|number|date|select, required, options)` stored as data;
`FormSubmission` + `SubmissionValue` (typed columns or validated JSON; decide at Phase 4); submission can start an
approval request.

### Communication
`Announcement` + `AnnouncementTarget(kind: organization|department|branch|employee)` + `AnnouncementRead`;
`Conversation(kind: direct|group)` + `ConversationMember` + `Message`; `Folder` + `FolderShare`;
`Event` + `EventInvitation` + `Reminder`.

## 5. Indexing considerations (starting points; verify with EXPLAIN on realistic data)
- Foreign keys used in scope filters: `employee(department_id)`, `employee(branch_id)`, `employee(manager_id)`.
- Lists ordered by time: `(owner_id, created_at DESC)` for notifications, messages, audit entries per entity.
- Audit: `(entity_type, entity_id, at DESC)`, `(actor_user_id, at DESC)`, `(at)`; consider time partitioning later.
- Approvals: pending items by approver: partial index on `ApprovalStep(approver_user_id) WHERE decision IS NULL`.
- Attendance: `(employee_id, check_in_at DESC)`.
- Payroll: `(period_id, employee_id)` unique; `AttendanceInput(period, employee_id)`.
- Search of employee directory: `pg_trgm` trigram index on name/code (extension assessment in Phase 1).
- Partial unique indexes for "one active X" rules.

## 6. Audit requirements
Audited: create/update/delete of all business entities listed in module manifests (`audit = True`), role and permission
changes, module/feature toggles, user activation changes, approval decisions, payroll finalization, imports, login
events (separate `LoginEvent` table). Content: actor, action, entity, changed field names, old/new values with
sensitive fields masked, request id, IP, timestamp. Written via an audit service in the same transaction.

## 7. File metadata
See Files above. Large file bytes are not in the database. Backups must capture database and file store together
(consistency note in backup-and-restore.md).

## 8. Module configuration data
`ModuleState`/`FeatureState` rows, plus per-module settings tables owned by each module (for example leave types, shifts,
numbering formats). Organization-level settings (timezone, currency, locale, date format, working week) live in
`Organization`/`OrganizationSettings`. None of it is client-specific in code.

## 9. Open data-model questions
Decision register DR-10 (scope model), DR-11 (employee/user), DR-12 (locale/currency), DR-20 and DR-21 (hierarchy),
DR-35 (retention/deletion), DR-39 (field encryption).
