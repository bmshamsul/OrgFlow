# Authorization Model: Scope Resolution

Status: PROPOSED (refines ADR-007 and DR-10). Specification only. The authorization engine is not implemented.
Items marked **[PO]** need Product Owner confirmation (see decision register DR-10 sub-items).

## 1. Vocabulary
| Term | Meaning |
|---|---|
| Permission | `<module>.<resource>.<action>`, defined in module manifests. A permission may be flagged `sensitive` (payroll, private HR data, audit, account/role administration). |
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
| 6 | Dan has *Administrator* | ALL for every permission (system role). Dan has no employee, so `own` grants give him nothing, but he does not need them. |
| 7 | Alice has `leave.application.approve: reports` and `leave.application.view: own` | She may approve Carol's leave (she must also be the assigned approver in the workflow). She can list only her own leave applications, because listing needs `view` with `reports`. Approve and view are separate permissions. |
| 8 | Role *Payroll Clerk* has `payroll.run.view: organization`; payroll module disabled | EMPTY: the module gate wins over any permission. |
| 9 | Eve holds role X (`employee.view: department`) and role Y (`employee.view: own`) | Union of department set (implicit) and own: no surprise reduction. |
| 10 | Frank's account deactivated mid-session | EMPTY on the next request; sessions/tokens revoked. |

(Example 7 deliberately shows that approve and view are separate permissions; the final design of what an approver may see about the subject belongs to the Phase 2 approvals spec.)

## 6. Privilege escalation controls
| Risk | Control |
|---|---|
| A delegated admin grants themselves more | A user cannot change their own role assignments or targets. |
| Granting a permission the grantor lacks | Phase 1 restricts all role/permission/assignment management to holders of the `accounts.role.manage` and `accounts.user.assign_role` permissions **at `organization` scope only** (delegated administration by department is out of scope). So a grantor always has full range, and no coverage comparison is needed. |
| Spreading the built-in Administrator role | `Administrator` is a system role: its permission set is implicit (all permissions, always including new modules) and cannot be edited. Only a holder of `accounts.admin_role.assign` (given to Administrators) may add or remove members. Last active Administrator cannot be removed or deactivated (BR-25). |
| Organization scope on sensitive permissions | Granting `organization` scope for any permission flagged `sensitive` requires `accounts.role.grant_sensitive_org_scope`, held only by the Administrator role by default. The UI shows these grants distinctly and requires explicit confirmation. |
| Role edit changes many users silently | Every role change records how many active users are affected and logs a security-level audit event. |
| Access target pointing at a deleted/inactive department | Targets referencing inactive departments contribute nothing; deactivating a department with targets is blocked until targets are reviewed or the admin confirms. |
| Mixed-scope surprises | Examples and tests in section 9; the role editor displays an "effective access preview" for a chosen user (Phase 1 web, read-only calculation by the API). |
| Direct object access | Scope predicate applied in selectors; out-of-scope returns 404 (ADR-007). |
| Employee transfer widening access unexpectedly | Implicit ranges follow the employee's primary department/branch. Changing an employee's primary assignment is an audited, permission-gated action (`people.employee.transfer`), and the audit entry records the before/after effective implicit ranges for the linked user if any. |

## 7. Audit of permission changes
All via the audit service in the same transaction. Event types (action codes):
`role.create`, `role.update` (with per-permission added/removed/scope changed), `role.deactivate`, `role.delete` (blocked if assigned),
`role_assignment.add`, `role_assignment.remove`, `role_assignment_target.add|remove`, `user.activate`, `user.deactivate`,
`user.link_employee`, `module.enable|disable`, `feature.enable|disable`, `session.revoke_all`.
Each entry records: actor (user and employee if any), target role/user, before and after values, affected user count for role edits, request ID, IP, timestamp.
Entries involving `organization` scope on sensitive permissions, the Administrator role, or deactivation of an administrator are tagged `severity=security` and are
retrievable with a dedicated filter. Denials of sensitive permissions (403) are logged to the security log (not the audit table) with rate limiting to avoid noise.
Audit rows are append-only (BR-96).

## 8. Organizational assignment vs access permissions
Rule: **where someone works never grants access by itself**; access comes only from roles (and their targets). The only
implicit link is the default range of department/branch-scoped grants (section 3), which uses the user's *primary* department/branch.
Additional work assignments, if the PO enables them (DR-21), are informational and do not change any ScopeSet.
See the data model section 3a for entities.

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
11. Escalation: cannot edit own assignments; cannot assign Administrator without `accounts.admin_role.assign`; cannot grant organization scope on a sensitive permission without `accounts.role.grant_sensitive_org_scope`; last administrator cannot be removed/deactivated, including by concurrent requests (row lock test).
12. Administrator role contains every permission, including permissions of modules added later (registry sync test).
13. Audit: each event type in section 7 produces exactly one audit entry with actor, before/after and request ID; failed (rolled back) change produces none.
14. Authorization matrix test (testing-strategy.md section 3) covers every route for each scope.
15. Effective-access preview endpoint returns the same ScopeSet the enforcement uses (single code path test).

## 10. Open items for the PO (also in the decision register)
- DR-10a: union semantics with no deny rules (recommended).
- DR-10b: implicit department range includes descendants (recommended yes).
- DR-10c: access targets attach to the role assignment, not the user (recommended).
- DR-10d: Phase 1 role administration is organization-scope only; no delegated administration (recommended).
- DR-10e: `reports` is transitive (recommended).
- DR-21: whether additional work assignments are needed at all.
