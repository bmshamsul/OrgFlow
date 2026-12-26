# Authorization Model: Scope Resolution

Status: PROPOSED (refines ADR-007 and DR-10). Specification only. The authorization engine is not implemented.
Revision 2 (2026-12-10, after PO review of the decision brief): the built-in Administrator no longer holds all permissions. See section 6a and DR-10f. The union model and the absence of deny rules are unchanged.
Items marked **[PO]** need Product Owner confirmation (see decision register DR-10 sub-items).

## 1. Vocabulary
| Term | Meaning |
|---|---|
| Permission | `<module>.<resource>.<action>`, defined in module manifests. Each permission has a **category** (`management` = installation management, or `business` = business data; default `business`) and a **sensitive** flag (payroll, private HR data, and similar). See section 6a. |
| Scope | The range of records a permission applies to: `own`, `reports`, `department`, `branch`, `organization`. |
| Role | A named set of (permission, scope) grants. |
| Role assignment | A user holds a role. May carry **access targets** (departments and/or branches) that give `department`/`branch` scopes in that role a concrete range. |
| Organizational assignment | Where an employee works (primary department/branch, optional additional assignments). A fact about the organization, not a permission. See section 8. |
| Access target | A department (with `include_descendants` flag) or branch attached to a role assignment. It widens the range of department/branch-scoped grants of **that assigned role only**. |

## 2. Scope meaning
Scopes are evaluated against the record's **owning employee** (for employee-owned records such as leave, payslips)
or against the record's own `department_id` / `branch_id` (for records that carry them, such as a department budget or branch).

| Scope | Record is in scope when... |
|---|---|
| `own` | the record belongs to the user's linked employee (or is the user's own account). Empty if the user has no linked employee. |
| `reports` | the record's employee is a direct or indirect report of the user's employee (transitive manager chain). Does not include the user themself. Empty if no linked employee. |
| `department` | the record's primary department is in the **department set** (section 3). |
| `branch` | the record's primary branch is in the **branch set** (section 3). |
| `organization` | always. |

Departments and branches are independent dimensions. Scopes are never combined by AND in the initial release.

## 3. Department and branch sets
For one role assignment A of user U:
- If A has explicit access targets: `departmentSet(A)` = the target departments (plus descendants where `include_descendants`), `branchSet(A)` = the target branches.
- If A has no targets of a kind: the implicit default is U's own primary department (with descendants **[PO: default include descendants? recommended yes]**) and U's own primary branch.
- If U has no linked employee and A has no targets: the sets are empty (the grant gives nothing).

Targets belong to a role assignment, not to the user globally. A target added to the "HR Officer" assignment does not widen the
"Department Head" assignment of the same user. This prevents access bleeding between roles. (Alternative considered: user-level grants; rejected
because the target would silently apply to every role the user holds, including future ones.)

## 4. Effective permission calculation
Input: user U, permission P. Output: a **ScopeSet** describing which records U may touch for P.

```
if U is inactive or P's module/feature is disabled: ScopeSet = EMPTY            # gates come first
grants = all (role, scope) pairs where U has an active assignment of an active role and the role grants P
if none: EMPTY
if any grant has scope == organization: ScopeSet = ALL
else ScopeSet = UNION over grants of:
     own         -> {employee == U.employee}
     reports     -> {employee in reportsOf(U.employee)}
     department  -> {primary_department in departmentSet(assignment)}
     branch      -> {primary_branch in branchSet(assignment)}
```
Rules:
1. **Union (additive), never restrictive.** If two roles grant the same permission with different scopes, the user gets the union. There are no deny rules in the initial release, which keeps results independent of role order and easy to explain.
2. Permissions are independent: scopes held for permission X never affect permission Y. (`employee.view` with `organization` does not grant `employee.update`.)
3. Access targets only widen department/branch ranges for grants **in the same assignment**; they never add a permission, never turn `own` into something wider, and never create an `organization` scope.
4. `organization` scope absorbs everything else (union with ALL = ALL).
5. Inactive roles and expired/removed assignments contribute nothing. Results are computed per request (cached per request only), so changes take effect immediately. A per-user version counter allows an optional short cache later.
6. List endpoints filter with the ScopeSet predicate. Detail/write endpoints load the object through the same predicate; out-of-scope returns `404`.
7. **Write checks** use the same function for the action's permission: creating an employee in department D requires D in the ScopeSet of `employee.create`; moving an employee from D1 to D2 requires scope over both; assigning a task to employee E requires E within the assignee-scope of the assigning permission.
8. A user with no linked employee gets nothing from `own`, `reports` and implicit department/branch ranges.

## 5. Worked examples
Assume departments: Company > Engineering (Backend, Mobile), Finance; branches: HQ, Plant. Users: Alice (Engineering head, employee in Engineering/HQ), Bob (HR officer, employee in HR/HQ), Carol (employee in Backend/Plant, reports to Alice), Dan (administrator, no employee).

| # | Setup | Result for `employee.view` (directory detail) |
|---|---|---|
| 1 | Alice has role *Department Head* with `employee.view: department`, no targets | Employees whose primary department is Engineering, Backend or Mobile (implicit own dept + descendants). Not Finance. Carol is visible via department even though Plant branch. |
| 2 | Alice also has role *Branch Viewer* with `employee.view: branch`, target branch = Plant | Union: Engineering tree **plus** everyone in Plant. The Plant target does **not** widen the Department Head grant. |
| 3 | Bob has *HR Officer* with `employee.view: organization` | ALL. Branch/department grants of other roles are irrelevant. |
| 4 | Bob has *HR Officer* with `employee.view: department` and targets Engineering (include descendants) + Finance | Exactly those departments (explicit targets replace the implicit default for this assignment). HR's own department is NOT included unless added as a target. |
| 5 | Carol has *Employee* with `leave.application.view: own` and also *Team Lead* with `leave.application.view: reports` | Own + her reports. Her own applications are in scope through `own`, not `reports`. |
| 6 | Dan has *Administrator* (installation-management baseline only, section 6a) | ALL (organization scope) for the management permissions in the baseline, for example `accounts.user.create`, `modules.config.manage`, `audit.log.view`. **EMPTY** for every business-data permission, for example `payroll.run.view` or `hr.private.view`. Dan has no employee, so `own` grants give him nothing. |
| 7 | Alice has `leave.application.approve: reports` and `leave.application.view: own` | She may approve Carol's leave (she must also be the assigned approver in the workflow). She can list only her own leave applications, because listing needs `view` with `reports`. Approve and view are separate permissions. |
| 8 | Role *Payroll Clerk* has `payroll.run.view: organization`; payroll module disabled | EMPTY: the module gate wins over any permission. |
| 9 | Eve holds role X (`employee.view: department`) and role Y (`employee.view: own`) | Union of department set (implicit) and own: no surprise reduction. |
| 10 | Frank's account deactivated mid-session | EMPTY on the next request; sessions/tokens revoked. |
| 11 | Dan (Administrator) creates a role *Payroll Officer* with `payroll.run.view: organization` and assigns it to Erin | Refused (`OWNER_REQUIRED`): since 2026-12-22 only an Owner can create or give a level with sensitive rights; Dan, the Administrator, cannot. Erin now has the payroll permission. Dan still has none: the union applies per user, so Dan's access is unchanged. An audit entry with `severity=security` lists the sensitive permission, role, assignee and actor. |
| 12 | The Payroll module ships in a release; its permissions are registered at upgrade | Permission rows are created with no grants. Administrator, every custom role and every user are **unchanged**. Nobody can use payroll until an administrator explicitly puts payroll permissions into a role and assigns it. |
| 13 | Dan tries to assign *Payroll Officer* to himself | Denied: no self-assignment of roles. Another administrator, or a bootstrap decision recorded under DR-10f, is required. |
| 14 | A second administrator (Fay) assigns *Payroll Officer* to Dan, who also holds *Administrator* | Union: management baseline plus payroll. The two assignments are separate rows; removing the *Payroll Officer* assignment removes exactly the payroll access. No deny rules exist. The assignment is audited at security severity. |

(Example 7 deliberately shows that approve and view are separate permissions; the final design of what an approver may see about the subject belongs to the Phase 2 approvals spec.)

## 6. Privilege escalation controls
| Risk | Control |
|---|---|
| A delegated admin grants themselves more | A user cannot change their own role assignments or targets. |
| Granting a permission the grantor lacks | Phase 1 restricts all role/permission/assignment management to holders of the `accounts.role.manage` and `accounts.user.assign_role` permissions **at `organization` scope only** (delegated administration by department is out of scope). So a grantor always has full range, and no coverage comparison is needed. |
| Spreading the built-in Administrator role | `Administrator` is a system role with a **fixed, explicit baseline of installation-management permissions** (section 6a), not "all permissions". The baseline cannot be edited in the UI. Only a holder of `accounts.admin_role.assign` may add or remove members. Last active Administrator cannot be removed or deactivated (BR-25). |
| Sensitive permissions reach people silently | Any sensitive permission can enter a role, and any role containing one can be assigned, only by an Owner (rule R4), at any scope. New permissions are never granted automatically to any role (section 6a rule R2). The UI shows these grants distinctly and requires confirmation. |
| Role edit changes many users silently | Every role change records how many active users are affected and logs a security-level audit event. |
| Access target pointing at a deleted/inactive department | Targets referencing inactive departments contribute nothing; deactivating a department with targets is blocked until targets are reviewed or the admin confirms. |
| Mixed-scope surprises | Examples and tests in section 9; the role editor displays an "effective access preview" for a chosen user (Phase 1 web, read-only calculation by the API). |
| Direct object access | Scope predicate applied in selectors; out-of-scope returns 404 (ADR-007). |
| Employee transfer widening access unexpectedly | Implicit ranges follow the employee's primary department/branch. Changing an employee's primary assignment is an audited, permission-gated action (`people.employee.transfer`), and the audit entry records the before/after effective implicit ranges for the linked user if any. |

## 6a. Administrator, installation management and sensitive business data (revised design, for PO approval under DR-10f)
Goal: running the installation must not automatically give access to business data. Union semantics and the no-deny rule are unchanged.

### 6a.1 Permission attributes
| Attribute | Values | Meaning |
|---|---|---|
| `category` | `management` or `business` (default `business`) | `management` = needed to configure and operate the installation (organization structure, users, roles, module configuration, audit viewing, sessions). `business` = everything that is business data or business operations. |
| `sensitive` | true / false | Marks permissions whose data is especially protected: payroll, private HR data (personal documents, bank and national ID numbers), role-granting rights, and any permission an author flags. |
A permission is `business` unless the module manifest marks it `management` and it appears in the reviewed management list. Changing a permission's category or adding to the management list needs a reviewed change, not just a module manifest edit (enforced by test, 6a.4).

### 6a.2 The Administrator baseline (proposal; the exact list is part of the DR-10f approval)
The `Administrator` system role holds **only** the permissions below, all at `organization` scope. The list is data (versioned seed), not "everything".
| Group | Permissions |
|---|---|
| Organization structure | `organization.profile.view`, `organization.profile.update`, `organization.settings.manage`, `organization.department.manage`, `organization.branch.manage` |
| Basic employee directory (non-sensitive fields only; confirm in DR-10f) | `people.employee.view`, `people.employee.create`, `people.employee.update`, `people.employee.deactivate`, `people.employee.transfer` |
| Users and sessions | `accounts.user.view`, `accounts.user.create`, `accounts.user.update`, `accounts.user.activate`, `accounts.user.reset_password`, `accounts.user.link_employee`, `accounts.session.revoke` |
| Roles | `accounts.role.view`, `accounts.role.manage`, `accounts.user.assign_role`, `accounts.admin_role.assign`, `accounts.sensitive_access.view` (`accounts.role.grant_sensitive` is no longer in the baseline: PO decision 2026-12-22, rule R4) |
| Module configuration | `modules.config.manage` |
| Print design | `printing.design.manage` (the company print design: logo, header, footer, colours, fonts, paper, watermark; see below) |
| Careers website add-on | `recruitment.addon.manage` (switch the add-on on or off, the allowed websites, the key; see below) |
| Audit and operations | `audit.log.view`, `audit.login_history.view`, `jobs.failed.view` (Phase 2) |
Explicitly **not** in the baseline: every `payroll.*`, every `hr.*` permission (`hr.profile.*`, `hr.private.view`, `hr.private.update`, `hr.document.*`, `hr.document_private.view`, `hr.history.*`, `hr.onboarding.*`, and `hr.field.manage`, which is sensitive and organization-only because it decides which HR fields and document types are private), finance, sales, leave and attendance business data, and permissions of any module not yet built.
Audit entries never contain unmasked sensitive values (BR-97), so audit viewing does not expose payroll or private HR data.

**Why `printing.design.manage` is in the baseline (PO decision 2026-12-21 13:13; ADR-012).** It is installation-style configuration, like the organization profile: it decides how the company's letterhead and footer look and holds no business data. The design page shows only a *sample* document with invented data (the preview never reads a quotation, invoice or payslip), and a saved design is a list of settings (colours, fonts, texts the administrator typed, a logo). It is `category=management` and organization-only. The Administrator therefore still sees no business data; a person who prints an invoice needs the invoice rights of the owning module, not this one. The Owner level holds it like every registered permission.

**Why `recruitment.addon.manage` is in the baseline (PO decision 2026-12-25 10:44).** It is installation-style configuration, like the print design: it decides which of the organization's websites may show the careers add-on, switches it on or off and replaces its public key. It reads and writes no candidate, opening or salary data (the settings page shows the snippet, the key and the website list, nothing else) and it is `category=management` and organization-only. Opening positions to the public is a decision about the organization's website, not about people's data. A person who works with applicants needs `recruitment.hiring.manage`, which is **not** in the baseline. The HR Manager level and the Owner level hold the add-on right too, so HR can set it up without the Administrator. Changes to the websites and the key are security-level audit entries (the key itself is never recorded).

### 6a.3 Rules
| # | Rule |
|---|---|
| R1 | The Administrator role is an explicit allowlist, not "all permissions". The allowlist cannot be edited through the UI or API. |
| R2 | **New permissions are never granted automatically.** Registering a permission (new module or upgrade) creates a permission row only. No role, including Administrator, gains it (the one exception is the built-in Owner level, rule O1, which holds every registered permission). Changing the Administrator baseline requires a reviewed code change plus release note and may only add `management` permissions that are not `sensitive` data permissions. |
| R3 | Sensitive and business-data permissions reach a user only through a role that is **explicitly assigned** to that user. |
| R4 | **Sensitive levels are Owner-only** (PO decision 2026-12-22). Only a holder of the Owner level may create or edit a level so that it holds a sensitive permission, add a sensitive permission to a level, or give a level that holds one (403 `OWNER_REQUIRED`). The Administrator is for installation management only. Taking such rights or such a level away is narrowing and stays open to whoever may manage levels. Nobody but an Owner may reset the password of, sign out or deactivate an account that holds a sensitive level (same guard as the Owner level, O3). `accounts.role.grant_sensitive` stays registered but is held only through the Owner level. |
| R5 | No self-assignment: a user cannot add or remove roles or targets on their own account. Combined with R3 it means an administrator cannot silently give themselves payroll access. |
| R6 | Every grant or assignment involving a sensitive permission is audited with `severity=security`, naming the permissions, role, assignee and actor. `GET /sensitive-access` (permission `accounts.sensitive_access.view`) lists who currently holds sensitive permissions. |
| R7 | The union model is unchanged: an administrator who is also assigned a business role holds the union of both; removing the business role removes exactly that access. |
| R8 | The bootstrap command creates the organization and the first administrator with the Administrator role only (DR-36, DR-10f f3). |
| R9 | Upgrades re-seed system roles only from the versioned baseline list; custom roles are never modified by an upgrade. |

### 6a.3a The Owner level (PO decision 2026-12-19)
The built-in **Owner** access level (`system_key = "owner"`, description "Everything, across the whole organization.") is the explicit way to give one person everything. Rules R1 to R3 describe the Administrator and are unchanged; the Owner is a separate system role.
| # | Rule |
|---|---|
| O1 | The Owner role holds **every registered permission at organization scope**. `sync_permissions` re-seeds it on every migrate exactly as it re-seeds the Administrator baseline: a newly registered permission joins it, a retired one leaves it. Its grants cannot be edited, and the role cannot be edited, deactivated, deleted or renamed. The name "Owner" is reserved. |
| O2 | The Owner reaches data through the normal scope rules: the module gate still applies first (a disabled module blocks the Owner too), and organization scope reaches everyone. |
| O3 | Only a holder of the Owner level may give or remove it, or reset the password of, deactivate, reactivate, or sign out an Owner (extension of `require_manageable_target`). Holding `accounts.admin_role.assign` or `accounts.role.grant_sensitive` is not enough, so the Administrator cannot take the Owner level. R5 (no self-assignment) applies. |
| O4 | Giving or removing the level, and deactivating an Owner, are audited at security severity. |
| O5 | The last active Owner cannot lose the level or be deactivated (409 `DEPENDENCY_VIOLATION`, "This is the last active Owner..."), serialized by a row lock on the role, like BR-25 for the Administrator. |
| O6 | `GET /sensitive-access` lists Owner holders (the Owner holds every sensitive permission). |
| O8 | A built-in level (Owner, Administrator) carries **no access targets**: targets only give department- and branch-scoped grants their range, so on these organization-scope levels they would have no effect on scope, yet they would narrow the holder as a role approver. The API refuses them (validation error on `targets`) and the clients do not offer "Add target" on a built-in level. |
| O7 | Bootstrap: `manage.py assign_owner --email <email>` gives an existing active account the level in every environment. It is audited as the system actor at security severity and is idempotent. |

### 6a.4 Honest limits
An administrator can still create a second account and grant it payroll access (delegation is part of managing roles). The design does not stop that, but makes it explicit, never automatic, never self-assigned, audited at security severity and reportable.
True separation of duties (two-person approval of sensitive grants) is future scope (Advanced Security). For a one-person installation, see DR-10f f3.

**Salary safety (access step 1, 2026-12-22).** `payroll.salary.approve` is sensitive and organization-only; the Owner holds it automatically and nobody else until an Owner gives it. A salary is never written by the person who asks for it: the request is saved as a pending change, a second person with the right approves or rejects it, nobody asks for or approves a change to their own salary (`OWN_SALARY`), and the person who calculated a payroll run cannot finalize it (`SAME_PERSON`).

**Permission audit 2026-12-26 (PO: "fix all issues"; `docs/planning/permission-audit-2026-12-26.md`).** What changed, in the order of the findings:
- **Leavers (F1, F6).** Ending an employee in People deactivates the linked account, revokes its sessions and re-routes its open approval steps (`people.employee_changed` is handled by Accounts and Approvals). An offboarding that keeps the account for a day (`keep_account`) leaves it with **no rights through its levels** meanwhile; only the routes that answer to being a person (payslips, the final settlement) work. The built-in Owner and Administrator levels are exempt, because their last holder cannot be deactivated (a refusal is a security audit entry). A named approver's right is checked again when the step is used and whenever a role assignment is removed or a level is switched off or narrowed (`accounts.access_changed`).
- **Salary figures (F2).** The salary in force and the proposed figures of a change go only to a holder of `payroll.salary.view` or `approve` over that person; the requester without either sees the status. A proposer without the view right is not told whether an increment is above the basic or when the salary in force started (no bisection); the approver, who sees both, rejects a bad proposal.
- **Passwords (F3).** Nobody but an Owner sees a password for an account that belongs to a person (linked to an employee) or holds a business level. The person is mailed a single-use link (three days); a new account's address must be one on the employee record. With no email set up on the server only an Owner can create or reset such an account, and only an Owner links an existing account to an employee. A second administrator or service account (no person, no business level) still gets a one-time password.
- **Sensitive rights (F4).** `performance.review.view_all`, `recruitment.hiring.manage`, `hr.note.manage`, `hr.document.manage` and the new `leave.application.view_detail` are sensitive. Seeing that someone is on leave (`leave.application.view`) no longer shows the reason or documents; the person, whoever entered it, the approvers and their managers still do. A change of the reporting line is a security audit entry. The HR Officer level therefore holds sensitive rights and is created by an Owner.
- **Maker-checker (F5).** Reject follows the own-record rule for salary and payment-method changes; a settlement cannot be sent back by its calculator; an approval needs a requester whose account is still active; a run that holds the finalizer's own pay is refused whatever flag is sent (another person finalizes it). The shipped level **Payroll Approver** (Owner-only to give) lets a non-Owner be the second person for pay.
- **Reviewers (F7).** A reviewer must be above the person in the reporting line or hold `performance.review.conduct` in a scope that reaches them, when chosen and again when they write their step.
- **Approval rights (F8).** The reporting line decides requests without any `*.approve` right; those rights apply only where a workflow names a person or an access level. The right descriptions say so. Further levels (HR, Finance) named in a workflow must hold the matching approve right in scope.
- **Shipped levels (F9).** Every employee holds `people.directory.view` (names only, to message and invite colleagues). New levels: Payroll Approver and Sales Setup. The catalogue's "Held by" column lists the shipped levels only.
- **Audit of reads (F10).** Every CSV download, salary reads, payslips and settlement statements opened by somebody else, private HR values, files that hold personal, medical or pay data and a moderator's look at reported messages write a security entry (who and what, never the figures).
- **Address (F12).** `ORGFLOW_TRUSTED_PROXIES` and `ORGFLOW_CLIENT_IP_HEADER` say which proxies and which header give the visitor's address; the default trusts only the local nginx. Throttles count by that address.
- **Slips (F13).** Closing a training session needs every participant in the closer's reach; only the person or whoever entered a leave application attaches files to it.

### 6a.5 Sub-decisions (DR-10f)
| Sub-item | Question | Options | Kiro recommendation |
|---|---|---|---|
| f1 | Approve the Administrator baseline in 6a.2, including basic directory management? | Approve; remove directory permissions from the baseline (then HR must be set up by a separate role); other changes | Approve |
| f2 | Who may grant sensitive permissions? | (i) `accounts.role.grant_sensitive` is in the Administrator baseline (audited). (ii) It is held by a separate `Security Officer` system role that is not part of Administrator | (i) for Phase 1 (small installations usually have one administrator); (ii) is an easy later change |
| f3 | How does a one-person installation get business access for its administrator? | (i) The organization creates a second user account that holds business roles. (ii) The bootstrap command accepts an explicit `--grant-initial-roles` list, applied once at install with a security audit entry. (iii) Allow self-assignment with confirmation | (i) |

## 7. Audit of permission changes
All via the audit service in the same transaction. Event types (action codes):
`role.create`, `role.update` (with per-permission added/removed/scope changed), `role.deactivate`, `role.delete` (blocked if assigned),
`role_assignment.add`, `role_assignment.remove`, `role_assignment_target.add|remove`, `user.activate`, `user.deactivate`,
`user.link_employee`, `module.enable|disable`, `feature.enable|disable`, `session.revoke_all`.
Each entry records: actor (user and employee if any), target role/user, before and after values, affected user count for role edits, request ID, IP, timestamp.
Entries involving sensitive permissions (grant to a role, assignment of a role containing one), the Administrator role, or deactivation of an administrator are tagged `severity=security` and are
retrievable with a dedicated filter. Denials of sensitive permissions (403) are logged to the security log (not the audit table) with rate limiting to avoid noise.
Audit rows are append-only (BR-96).

## 8. Organizational assignment vs access permissions
Rule: **where someone works never grants access by itself**; access comes only from roles (and their targets). The only
implicit link is the default range of department/branch-scoped grants (section 3), which uses the user's *primary* department/branch.
Additional work assignments, if the PO enables them (DR-21), are informational and do not change any ScopeSet.
See the data model section 3a for entities.

**One reporting-line exception (PO, decision-register.md Part H, row 2026-12-14 13:57; BR-61).** For approval requests
only, a person above the requester in the reporting line (manager chain, transitive) may see and decide the request
while it is open, even without a role that reaches the requester. This is not a scope and gives no access to the
employee: the superior sees the request and what the subject's handler shows an approver (for leave: the details,
attachments and balance), and nothing else. It ends when the request closes (a superior who decided keeps access
through their own step). A superior decides one level only: someone who already decided an earlier level of the same
request does not decide the later ones, whether as superior or as the person a rule names (BR-60, BR-61 c); the later
level goes to the next person up the line or waits blocked for a higher superior. Consumer and feature gates apply as for any approval.

## 9. Required test scenarios (to be automated in P1-F)
Pure-function tests on the resolver plus API tests:
1. Single role each scope: own, reports (direct and transitive, excludes self), department (implicit with descendants, explicit targets, descendant flag off), branch, organization.
2. Two roles, same permission, different scopes: union (examples 2, 5, 9). Order of assignment does not change the result (property-style test over permutations).
3. Targets bind to their own assignment (example 2); removing the assignment removes the targets' effect.
4. Different permissions never leak scope (hold `employee.view: organization` only; `employee.update` must be empty).
5. User without linked employee: own/reports/implicit ranges empty; organization still works.
6. Deactivated user, inactive role, removed assignment: EMPTY immediately (no stale cache).
7. Module disabled: EMPTY regardless of scope; feature disabled likewise; enabling restores.
8. Cycles/transfer: moving an employee changes the implicit range of their user; old range no longer applies; audit entry written.
9. List filtering equals detail permission: for every in-scope id the detail is 200; for every out-of-scope id the detail is 404 and absent from list and counts, search results and export.
10. Write references: cannot create/update a record referencing an out-of-scope department/branch/employee (even if the record itself is in scope).
11. Escalation: cannot edit own assignments or targets; cannot assign Administrator without `accounts.admin_role.assign`; cannot put a sensitive permission into a role, or assign a role containing one, without `accounts.role.grant_sensitive`; last administrator cannot be removed/deactivated, including by concurrent requests (row lock test).
12. Administrator baseline (replaces the earlier "all permissions" test): the Administrator role's permission set equals the versioned baseline list exactly; it contains no permission whose category is `business` or which is a sensitive data permission (a test over the registry fails if one is added).
13. Audit: each event type in section 7 produces exactly one audit entry with actor, before/after and request ID; failed (rolled back) change produces none.
14. Authorization matrix test (testing-strategy.md section 3) covers every route for each scope, **including an Administrator row that is denied on every business-data route**.
15. Effective-access preview endpoint returns the same ScopeSet the enforcement uses (single code path test).
16. Registering a new module/permission at upgrade (simulate an upgrade with a new manifest): permission rows appear; the grant sets of Administrator and all custom roles are byte-for-byte unchanged (snapshot test); a user holding Administrator still gets 403/empty on the new business routes.
17. Bootstrap: the first administrator created by the bootstrap command holds only the baseline (no business permission), `GET /users/{id}/effective-access` for payroll and private HR permissions is EMPTY, and the matrix shows 403 on payroll and private-HR routes.
18. Sensitive grant control: without `accounts.role.grant_sensitive`, creating or editing a role to include a sensitive permission fails, and assigning such a role fails; with it, success plus exactly one `severity=security` audit entry.
19. No self-assignment: an administrator cannot assign any role (sensitive or not) to their own account; a second administrator can; the attempt is audited as denied.
20. Union with business role: an administrator who is assigned a *Payroll Officer* role holds the union (management plus payroll); removing the assignment removes only payroll access; no deny rule is evaluated anywhere.
21. Baseline edit protection: API and UI attempts to add or remove permissions of the Administrator role fail; a custom role cannot be given the name or flags of a system role.
22. `GET /sensitive-access` lists exactly the users holding each sensitive permission (including via multiple roles) and nothing for users without any.
23. Registry rule: a permission marked `management` that is not on the reviewed management list fails the startup/CI check.

## 10. Open items for the PO (also in the decision register)
- DR-10a: union semantics with no deny rules (recommended).
- DR-10b: implicit department range includes descendants (recommended yes).
- DR-10c: access targets attach to the role assignment, not the user (recommended).
- DR-10d: Phase 1 role administration is organization-scope only; no delegated administration (recommended).
- DR-10e: `reports` is transitive (recommended).
- DR-10f: Administrator baseline, who may grant sensitive permissions, one-person installations (section 6a.5).
- DR-21: whether additional work assignments are needed at all.
