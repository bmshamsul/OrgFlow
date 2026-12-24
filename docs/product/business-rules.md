# Business Rules

Status: DRAFT. Every rule is tagged:
- **SPEC**: stated or directly implied by the PO's requirements.
- **ASSUMPTION**: proposed by the architecture team to make the design concrete. Needs PO confirmation (see the decision register reference).

Rules not listed here have not been decided. Do not infer them.

## General
| ID | Rule | Tag |
|---|---|---|
| BR-01 | One installation serves exactly one organization. There is one Organization record. | SPEC |
| BR-02 | No data, user or configuration is shared between installations. | SPEC |
| BR-03 | All business timestamps are stored in UTC and displayed in the organization's configured timezone. | ASSUMPTION (DR-12) |
| BR-04 | Money amounts are stored as decimals with an explicit currency code, never floating point. The organization has one base currency. | ASSUMPTION (DR-12) |
| BR-05 | Records that have business history (employees, payroll runs, invoices, approvals) are deactivated or voided, not hard-deleted. | ASSUMPTION (DR-35) |

## Module and feature availability
| ID | Rule | Tag |
|---|---|---|
| BR-10 | The Organization Manager controls which modules and features are enabled. | SPEC |
| BR-11 | Module availability and user permission are separate checks. A request is allowed only if both pass. | SPEC |
| BR-12 | A disabled module/feature is unavailable through API, direct URL and background jobs. | SPEC |
| BR-13 | Core business capabilities and platform services cannot be disabled by the Organization Manager (the exception is the configurable feature `notifications.push`, DR-40). Platform services are consumer-gated: a call on behalf of a disabled module/feature is rejected. Internal dependency on a platform service never forces an organization to enable another business module. | ASSUMPTION (DR-40) |
| BR-14 | A module cannot be enabled unless all its hard dependencies are enabled. A module cannot be disabled while an enabled module hard-depends on it. | SPEC (dependencies configurable) + ASSUMPTION (enforcement style) |
| BR-15 | Soft dependencies never block enabling or disabling. The dependent module hides the optional capability when the other module is off. | SPEC (Payroll vs Attendance) |
| BR-16 | Disabling a module does not delete its data. Re-enabling restores access to the existing data. | ASSUMPTION |
| BR-17 | Disabling a module cancels or pauses its scheduled/background work; pending background jobs of a disabled module are skipped and recorded as skipped. | SPEC (jobs blocked) + ASSUMPTION (skip semantics) |
| BR-18 | Module enable/disable actions are audited with actor and time. | SPEC |

## Users, roles, access
| ID | Rule | Tag |
|---|---|---|
| BR-20 | Authorization is enforced on the backend for every request. Client-side hiding is cosmetic. | SPEC |
| BR-21 | A permission is granted to a role with a scope (`own`, `reports`, `department`, `branch`, `organization`). | ASSUMPTION (DR-10) |
| BR-22 | A user may hold more than one role; effective permissions are the union, per scope. | ASSUMPTION (DR-10) |
| BR-23 | A deactivated user cannot authenticate and all their sessions/tokens are revoked immediately. | SPEC |
| BR-24 | Department and branch restrictions limit which records a user may see/act on, in addition to permissions. | SPEC |
| BR-25 | The last active user holding the administrative role cannot be deactivated or lose that role. | ASSUMPTION |
| BR-26 | A user account links to at most one employee; an employee links to at most one user. An employee may have no user. | ASSUMPTION (DR-11) |
| BR-27 | Users cannot grant themselves permissions or escalate their own role. | ASSUMPTION |
| BR-28 | Login attempts (success and failure) are recorded in login history. | SPEC |
| BR-29 | The built-in Administrator role holds only installation-management permissions from a fixed, reviewed baseline. Business-data and sensitive permissions (payroll, private HR data) are never granted to it automatically, and newly registered permissions are not granted to any role automatically; they reach a user only through an explicitly assigned role, which a user cannot assign to themselves. | ASSUMPTION (DR-10f) |
| BR-29a | Note to BR-29 (PO decision 2026-12-19): BR-29 applies to the Administrator only. The separate built-in **Owner** access level holds every registered permission at organization scope, including newly registered ones, and is the explicit way to give one person everything. Only an Owner can give or remove it or act on an Owner's account; the last active Owner cannot lose it or be deactivated; assigning or removing it is a security-severity audit entry. See authorization-model.md 6a.3a. | DECIDED (PO 2026-12-19) |

## Organization structure
| ID | Rule | Tag |
|---|---|---|
| BR-30 | Departments form a tree; each has at most one parent; cycles are rejected. | ASSUMPTION (DR-20) |
| BR-31 | Branches are physical locations and are independent from departments. An employee belongs to one primary department and one primary branch. | ASSUMPTION (DR-21) |
| BR-32 | Each employee has at most one direct manager (reporting tree); cycles are rejected. | ASSUMPTION (DR-20) |
| BR-33 | A department or branch with active employees cannot be deleted; it can be deactivated. | ASSUMPTION |

## Attendance and leave
| ID | Rule | Tag |
|---|---|---|
| BR-40 | Attendance is optional. No other module may require it. | SPEC |
| BR-41 | An attendance correction is a request that goes through approval; original records are preserved. | SPEC (correction requests) + ASSUMPTION (preservation) |
| BR-42 | Leave types are configurable by the organization. Leave balances are tracked per employee per leave type. | SPEC |
| BR-43 | Leave applications go through the approval engine. | SPEC |
| BR-44 | Whether unpaid leave reduces payroll, and whether leave appears in attendance, is undecided. | OPEN (DR-32) |

## Payroll
| ID | Rule | Tag |
|---|---|---|
| BR-50 | Payroll works with the Attendance module disabled or absent. | SPEC |
| BR-51 | Payroll attendance input may come from Attendance, Excel import, CSV import, or manual entry; one or several may be active. | SPEC |
| BR-52 | When several sources provide data for the same employee and day/period, a precedence rule applies. Proposed: manual entry overrides import overrides Attendance module; every override is visible in the payroll run. | ASSUMPTION (new, DR-37) |
| BR-53 | Imports require column mapping, validation and a preview before commit; failures are reported per row; imports are recorded in import history. | SPEC |
| BR-54 | A payroll run is reproducible: it stores the inputs and salary structure snapshot used, so later changes do not alter past payslips. | ASSUMPTION |
| BR-55 | Finalized payroll runs are immutable; corrections are made through adjustment entries in a later run or a reversal, not by editing. | ASSUMPTION |
| BR-56 | Only holders of payroll permissions see payroll data; an employee sees only their own payslips. | SPEC (sensitive data) + ASSUMPTION |
| BR-57 | Tax and statutory items (income tax, provident fund, gratuity, bonuses) are configured by HR; nothing statutory is fixed in code, every switch is off by default and the shipped values are common Bangladesh figures marked "to confirm" (PO decision 2026-12-24; `docs/planning/phase-3-implementation-plan.md` section 10). | SPEC |

## Approvals
| ID | Rule | Tag |
|---|---|---|
| BR-60 | Approval workflows have configurable levels; sequences are not hardcoded. | SPEC |
| BR-61 | Each level resolves its approver(s) by rule: a specific user, a role, the requester's manager, or the head of the requester's department. Organizational rules (manager, department head, branch head) follow the requester's place in the organization and need no permission. A specific user or a role must be allowed to approve that kind of request (the consumer's approve permission, for example `leave.application.approve`); the person configuring the workflow cannot name themselves and the Administrator role cannot be named. A role approver, and a specific user, count only where the holder's access targets and scope reach the requester. **Amended by the PO (decision-register.md Part H, row 2026-12-14 13:57):** (a) when an organizational rule points at a person with no active sign-in account (or who is no longer active), the level goes to the first person above them in the reporting line who has an active account and is not the requester; the step records who it was sent from (`escalated_from`) and why. (b) Anyone above the requester in the reporting line, up to the owner, may see the request and decide its current level at any time, even when someone else is the assigned approver; such a decision is recorded as made by a superior (`decided_as = superior`), closes the level for the others, and is audited and notified like any decision. Being a superior shows only the request and what its subject handler shows an approver, not the employee's other data. (c) A superior sees and decides only while the request is open, only one level (someone who already decided an earlier level as superior is passed over at the later levels: a level whose rule points at them goes to the next person up the line (reason `decided_earlier`), or is blocked when nobody is left, and a higher superior may decide it), and always names the level they were shown: a decision on a level that has since moved on is refused (409), so a late click never lands on the next level; a superior who finds the request already closed is told so (409), not "not found". **Chain of command (PO, decision-register.md Part H, row 2026-12-14 17:42):** (d) each level has a choice for an approver who is away: `pass_up` (the default for every level) or `wait`. An approver is away when they are on approved leave that covers today in the organization time zone (a half day does not count); only the Leave module knows this, and only while Leave and its applications feature are on (the engine asks registered availability providers; with none, nobody is away). With `pass_up`, an away approver is replaced by the first available person with an account up their reporting line, never the requester (A, then B, then C ...; people without an account are skipped as in (a)); the step records who it was sent from and the reason `on_leave`. If everybody above is away too, the level stays with the approver. With `wait` an away approver keeps the level; a missing account still goes up the line. An hourly command (`approvals_reroute_unavailable`) and the approval of leave for an approver move levels that were already open. (e) Top management (anyone above the requester) may act on any request below them but is not notified about it. | SPEC (department and manager approvals) + ASSUMPTION + PO DECISION |
| BR-62 | Approval comments and history (who, when, decision) are kept permanently and cannot be edited. | SPEC |
| BR-63 | A requester cannot approve their own request. | ASSUMPTION |
| BR-64 | If no approver can be resolved for a level (nobody with an active account is found on the reporting line, or the named user or role cannot be reached), the request is blocked and an administrator is notified; it is not auto-approved. **Exception (PO, decision-register.md Part H, row 2026-12-14 13:57):** top management does not ask. A requester with no line manager, or who holds an access level listed in the workflow's notice-only roles (the Administrator access level cannot be listed), submits a notice (only for subject types whose consumer supports notices; a workflow manager cannot list an access level they hold themselves): the request is recorded as approved at once (`decided_as = notice`, no approver, audited as `approval_request.notice`), the subject is booked, and the people concerned are informed (for leave: the first person up the line with an account, and the holders of `leave.application.manage` whose scope reaches the employee). | ASSUMPTION + PO DECISION |
| BR-65 | A rejected request ends the workflow. Resubmission creates a new request linked to the old one. | ASSUMPTION |
| BR-66 | Approvers who are deactivated: their pending steps are skipped and the level is resolved again by its rule; an organizational rule that now points at someone without an active account goes up the reporting line as in BR-61 (PO, decision-register.md Part H, row 2026-12-14 13:57). The request is blocked, and administrators told, only when nobody is found. | ASSUMPTION + PO DECISION |

## Finance
| ID | Rule | Tag |
|---|---|---|
| BR-70 | Finance is expense, budget, advance and reimbursement tracking, not accounting. No ledger. | SPEC |
| BR-71 | Expense claims go through the approval engine. | SPEC |
| BR-72 | Budget utilization is computed from approved expenses against the department budget. Whether over-budget expenses are blocked or only flagged is undecided. | OPEN (DR-38) |

## Sales
| ID | Rule | Tag |
|---|---|---|
| BR-80 | Quotation and invoice numbers are unique and generated sequentially per document type, without gaps being silently re-used. Format is configurable. | ASSUMPTION |
| BR-81 | Issued invoices are immutable except for payment status; mistakes are corrected by void/credit. | ASSUMPTION |
| BR-82 | Customers and vendors share one record type with a role flag, to avoid duplicated contact data. | ASSUMPTION |

## Files
| ID | Rule | Tag |
|---|---|---|
| BR-90 | Every uploaded file is stored with metadata (owner, uploader, size, type, checksum, linked record) and accessed only through an authorization check. | SPEC (file access) + ASSUMPTION |
| BR-91 | A file inherits the access rules of the record it is attached to, unless it is a shared document with explicit sharing. | ASSUMPTION |
| BR-92 | Uploads are restricted by allowed types and maximum size, configurable per installation. | ASSUMPTION |

## Audit
| ID | Rule | Tag |
|---|---|---|
| BR-95 | Create, update and delete of important records, approvals and administrative actions are audited with actor and timestamp. | SPEC |
| BR-96 | Audit records are append-only. Application code cannot edit or delete them. | ASSUMPTION |
| BR-97 | Audit records do not store secrets, and sensitive values (salary, bank details) are recorded as "changed" with masked values unless the PO decides otherwise. | ASSUMPTION |

## Notifications
| ID | Rule | Tag |
|---|---|---|
| BR-98 | Notifications for a disabled module are not created or delivered. | SPEC (derived from BR-12) |
| BR-99 | A notification never exposes data the recipient could not read through the API (a push carries the notification's own title and body, PO 2026-12-21 21:09; chat pushes never carry message text; only the person responsible is notified). | DECIDED |
