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
| people | Employee (basic directory record) |
| accounts | User, Role, RolePermission, UserRole, UserAccessGrant, AuthToken (mobile), LoginEvent, PasswordReset |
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
User >--< Department/Branch (UserAccessGrant, include_descendants)
ModuleState(module_key, enabled, changed_by, changed_at)   FeatureState(feature_key, enabled, ...)
AuditEntry(actor_user_id, action, entity_type, entity_id, at, request_id, ip, changes)
```
Key constraints:
- Department: no cycles (check in service + DB trigger or recursive check on write); unique name among siblings.
- Employee: unique employee code; manager chain acyclic; department/branch required for active employees.
- User: unique normalized login (email or username, DR-18); at most one User per Employee (partial unique index).
- RolePermission: unique (role, permission code, scope).
- ModuleState: unique module_key; rows reflect manifest.

## 4. Module entities (summary)
### Approvals (Core)
`ApprovalWorkflow(key, subject_type, active)` -> `ApprovalLevel(order, approver_rule, rule_param, quorum)`.
`ApprovalRequest(subject_module, subject_type, subject_id, workflow_snapshot, status, requested_by)` ->
`ApprovalStep(level_order, approver_user_id, decision, decided_at)` and `ApprovalComment`.
The request stores a **snapshot** of the workflow at submission so later workflow edits do not alter in-flight
requests. The subject is referenced by (module, type, id) with no DB FK.

### Files (Core)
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
  `PayrollLineItem(component, amount)`, `Payslip(run_line_id, file_id?)`.
- `AttendanceInput(employee_id, period/date, days_worked, absent, late..., source: attendance|excel|csv|manual,
  import_batch_id?)` is Payroll's own table. The Attendance module never writes to it; the `attendance-module`
  provider copies/reads through Attendance's interface when Attendance is enabled.
- `ImportTemplate(name, column_mapping)`, `ImportBatch(file_id, status, template_id, summary)`,
  `ImportRow(batch_id, row_no, raw, status, errors)`.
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
