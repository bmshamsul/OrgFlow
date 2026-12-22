# Permission UI audit (Phase A)

Branch `feature/orgflow-ui-permission-check`, base 214fdb1. PO request 2026-12-22 21:25: every screen must
follow the permission set. This document is the audit only; no product code was changed. Fixes are Phase B.

## How it was done

| Part | Tool | Output |
|---|---|---|
| Static inventory | `scripts/permission_audit_inventory.mjs` (TypeScript compiler API, no new dependency). Reads every `.tsx` in `web/src` and `mobile/app` + `mobile/src`, finds action controls, follows handlers (local helpers, mutations, data modules, dialogs opened by `setX(true)`) to the generated client calls, and reads the server rule of each call from `x-orgflow-access`, `x-orgflow-feature` in `packages/api-client/openapi.json`. `scripts/permission_audit_scopes.py` adds which permissions are organization-only. | `/tmp/perm-inventory.json` (1,788 controls) |
| Dynamic sweep | `web/e2e/permissions-sweep.spec.ts`, run with `E2E_WEB_PORT=4273 bash scripts/e2e-web.sh --grep "permission sweep"` (the script already passes extra arguments to Playwright). 12 accounts: staff, line manager, department head, branch manager, HR, payroll, finance, sales, management, administrator, auditor (the Auditor ready-made level is given to `audit.user` by the spec), owner. All modules on. Visits every menu entry, the account and notification pages, the first detail page and the first "new" page of each list and every tab of those detail pages. Never clicks an action. | `/tmp/perm-sweep.json` (513 page records: role, path, visible action buttons, menu items, tabs, failing GETs) |
| Server rules | Read from the handlers (`api*.py`, `services`, `roles.py`, `runs.py`) for every finding below. | cited per finding |

Limits, stated plainly:

* The class assigned by the script is a first-pass triage. It cannot see a guard that sits in a parent component or
  a route wrapper, so most `MISSING` and `WEAK-no-permission` rows are settings pages whose whole page is guarded
  one level up (AttendanceAdmin, LeaveAdmin, PayrollSettings, SalesSettings, HrSettings). I sampled those groups and
  found the page-level guard; I did not confirm each of the 400-odd rows by hand. Only the findings in section 2 and 3 are
  verified by reading both the client condition and the server rule.
* The Android app was audited statically only. There is no dynamic sweep for it (no emulator was started and the phone
  is out of bounds under the rules of this task).
* A "main action hidden although the server allows it" (OVER-HIDDEN) was looked for in the verified areas and in the
  sweep (action lists per role) and **none was confirmed**. The script reports 8 web and 46 mobile `MISMATCH` rows;
  all that I opened were script noise (an op reached through a shared dialog, not a real mismatch).

## 1. Counts

Automatic triage (all 1,788 controls). Not a defect count.

| Class | Web | Mobile | Meaning |
|---|---:|---:|---|
| OK (server flag, matching permission and scope, or auth-only) | 135 | 184 | |
| NO-API / LINK / IN-DIALOG | 297 | 639 | opens a dialog or page; judged at the opener or the target |
| WEAK-scope | 57 | 90 | permission checked with `can()`, op takes a record id, permission is scoped |
| WEAK-no-permission / WEAK-module-only | 113 | 89 | no permission code seen in the control's own component (mostly guarded by the parent page) |
| MISSING | 37 | 127 | no condition seen (mostly the same parent-page guard, or dialog buttons) |
| MISMATCH | 8 | 46 | script noise on inspection |

Verified findings (read client and server): **12**.

| Class | Count | Findings |
|---|---:|---|
| WEAK (permission without scope or target check) | 7 | F1, F4, F6, F7, F8, F9, F12 |
| STATE (shown where the server refuses) | 3 | F2, F3, F5 |
| Dynamic (page fetches what the person may not see) | 2 | F10, F11 |
| MISSING (confirmed) | 0 | |
| OVER-HIDDEN (confirmed) | 0 | |

Dynamic sweep: 513 page visits, 12 roles, **3 failing GETs, 2 distinct sources** (F10, F11). No 500s, no
"Page not found" page reached through a menu entry, no error banner. The Auditor level shows no create, edit or delete
button on any page (only filters, paging, CSV downloads and own-account actions).

## 2. Verified findings (non-OK items)

Server flags that would be the clean fix are marked **flag**. The server body today carries `can_*` flags for most
record actions (leave, finance, sales, tasks, projects, calendar, documents, messaging, announcements, requisitions);
the findings below are the actions that still lack one.

| ID | Client | file:line | Label | Condition today | Server rule | Class | Proposed fix | Fixed |
|---|---|---|---|---|---|---|---|---|
| F1 | web | `pages/Employees.tsx:1058-1060`, buttons at `:885`, `:1627`, `:1638`; inline Edit at `:886` | Edit, Transfer, Deactivate / Reactivate | `can(me, "people.employee.update" / ".transfer" / ".deactivate")` | `employeesUpdate`, `employeesTransfer`, `employeesDeactivate`: scoped permissions, a person outside the scope gets 404. The employee body has no `can_*` flag. A viewer with a wider view scope than update scope sees buttons that fail. | WEAK | **flag**: add `can_update`, `can_transfer`, `can_deactivate` to the employee detail body (same scope check as the write). Until then `canFor(me, code, e.id)`. Mobile: `adminAccess` (`mobile/src/admin/permissions.ts`) has the same shape (`editEmployee`, `transferEmployee`, `deactivateEmployee`). | Fixed. `can_update`, `can_transfer`, `can_deactivate` on `GET /employees/{id}` (same scope test as `_in`); web `Employees.tsx` and Android `employee/[id].tsx` read them. Tests: `test_permission_flags.py`, web `permissionFlags.test.tsx`, mobile `adminPeople.test.tsx`. |
| F2 | web, mobile | web `components/PayTab.tsx:260,301`; mobile `src/payroll/EmployeePay.tsx:103` (`access.manageSalary`) | Change salary / Assign a salary | `can(me, "payroll.salary.manage") && active` | `payrollEmployeeSalaryAssign` → `salary_changes.request_change`: 403 `OWN_SALARY` on your own record; scoped permission. | STATE + WEAK | **flag** `can_request_change` in the salary history body (false for the signed-in person's own employee and outside scope). | Fixed (client side, no server change: the salary-history body is a list). `canFor(salary.manage, employee)` and not your own record, web `PayTab.tsx`, Android `EmployeePay.tsx`. Test: web `payroll.test.tsx` (own record). |
| F3 | web, mobile | web `pages/PayrollRuns.tsx:852`; mobile `src/payroll/Runs.tsx:400`; flag built in `backend/.../payroll/api.py:629` | Finalize | `run.can.finalize` = calculated and not stale | `payrollRunsFinalize`: 409 `SAME_PERSON` when the person who calculated the run finalizes it (`runs.py:636`). The flag ignores it. | STATE | In `api.py:629` add `and run.calculated_by_id != user.pk`; both clients already use the flag. | Fixed. `can.finalize` is false for the person who calculated the run (`payroll/api.py` `run_body(viewer_id=)`, also on lists). Test: `test_payroll_api.py`. |
| F4 | web, mobile | web `pages/Users.tsx:621-623,654-677`, `pages/EmployeeAccess.tsx:208-209,253-263`; mobile `src/admin/Users.tsx:366-368,445-466`, `src/admin/EmployeeAccess.tsx:244-245` | Reset password, Sign out everywhere, Deactivate / Reactivate | `can(me, code) && !self` | `usersResetPassword`, `usersRevokeSessions`, `usersDeactivate`, `usersActivate` run `manageable_target` (`accounts/roles.py:474-502`): 403 when the target holds the Owner level, a level with sensitive rights, or the Administrator level and the actor is not an Owner / lacks `accounts.admin_role.assign`. | WEAK | **flag** `can_manage` (or `manage_refusal`) in the user body, computed with `_target_refusal`. Hide the three actions when false. Also needed on Account tab of the employee profile. | Fixed. `can_manage` on single-account bodies (`GET /users/{id}` and the action responses), computed by `roles.can_act_on` (`_target_refusal` without the lock). Not on the list (3 queries a row). Web `Users.tsx`, `EmployeeAccess.tsx`; Android `Users.tsx`, `EmployeeAccess.tsx`. Tests: `test_permission_flags.py`, web `permissionFlags.test.tsx`, mobile `adminManage.test.tsx`. |
| F5 | web, mobile | web `pages/Users.tsx:750-790` (Unlink, link picker); mobile `src/admin/Users.tsx:573,600` | Unlink, Link an employee | `can(me, "accounts.user.link_employee")` | `usersLinkEmployee`: 403 "You cannot change which employee your own account is linked to" (`roles.py:468-471`). | STATE | Add `&& !self` (the `self` constant exists at `Users.tsx:619`). | Fixed. `!self` on Link and Unlink, web and Android. Tests: web `permissionFlags.test.tsx`, mobile `adminManage.test.tsx`. |
| F6 | web, mobile | web `pages/Roles.tsx:411`; mobile `src/admin/Roles.tsx:484` | Copy this level | always in the menu | `rolesCopy` → `create_role`: 403 `OWNER_REQUIRED` when the level holds a sensitive permission and the actor is not an Owner. | WEAK | Hide or disable (with the reason) when `!isOwner(me)` and the level holds a sensitive right (the editor already knows: `ownerOnlyRight`, `Roles.tsx:199`). | Fixed. Copy is hidden for non-Owners on a level that holds a sensitive right, web `Roles.tsx` and Android `Roles.tsx`. Tests: web `accessStep3.test.tsx`. |
| F7 | web | `pages/Employees.tsx:1065` (feeds `:1235`, `:1438`), `:1485`, `:1532` | Edit HR sections, Add / delete document, Add history entry | `can(me, "hr.profile.update")`, `can(me, "hr.document.manage")`, `can(me, "hr.history.manage")` | scoped permissions on `hrEmployeeValuesUpdate`, `hrEmployeeDocumentsCreate`, `hrDocumentsDelete`, `hrEmployeeHistoryCreate` (404 outside scope). The tabs themselves use `canFor` (`:1476-1532`), the buttons inside do not. | WEAK | `canFor(me, code, e.id)`; equipment (`:1503`) and request (`:1113`) already do. | Fixed (client side: the document, history and onboarding bodies are lists). `canFor(code, employee.id)` for HR section edit, documents, history, onboarding and equipment buttons, web and Android. Server rule unchanged. |
| F8 | web | `components/LeaveTab.tsx:44,104` | Adjust balance | `can(me, "leave.balance.adjust")` | `leaveEmployeeAdjust`: scoped permission, 404 outside scope. | WEAK | `canFor(me, "leave.balance.adjust", employee.id)`. | Fixed (client side). `canFor(leave.balance.adjust, employee.id)`, web `LeaveTab.tsx`, Android `EmployeeLeave.tsx`. |
| F9 | web | `pages/Structure.tsx:73,338`; `pages/StructurePages.tsx:129,480` (Edit, Deactivate, Reactivate, Add sub-department at `:321`) | Edit, Deactivate, Reactivate, Add sub-department | `can(me, "organization.department.manage" / ".branch.manage")` | scoped permissions; top-level departments need an organization-wide scope (the add-department flow already handles this with `canEverywhere`). Edit of one record outside the scope: 404. | WEAK | **flag** `can_manage` on department and branch bodies. | Fixed. `can_manage` on department and branch bodies (list and detail), the same test as `_department_or_404` / `_branch_or_404(manage=True)`. Web `Structure.tsx`, `StructurePages.tsx`; Android department and branch pages. Tests: `test_permission_flags.py`, web `permissionFlags.test.tsx`, mobile `adminStructure.test.tsx`. |
| F10 | web | `components/HomePersonal.tsx:32-40` | (Home personal panel) | `employeesGet` enabled when the person has an employee link; `leaveMyBalances` enabled when the Leave module and feature are on | `employeesGet` needs `people.employee.view`; `leaveMyBalances` needs `leave.application.apply`. | Dynamic: 403 for the Auditor on `/leave/me/balances`; 403 on `/employees/<id>` for an account with no level (first sweep run). | Gate the two queries with `can(me, "people.employee.view")` / `can(me, "leave.application.apply")`. | Fixed. Home reads the own employee record only with `people.employee.view` and the balances only with `leave.application.apply` (Android already did). Test: web `permissionFlags.test.tsx`, and the sweep. |
| F11 | web | `data.ts:270-276` (`useSensitiveLevels`), used at `pages/Employees.tsx:350`, `pages/EmployeeAccess.tsx:46` | (Add employee, employee Access tab) | `enabled: !owner` | `permissionsList` needs `accounts.role.view`. | Dynamic: HR gets 403 `/permissions` on `/employees/new`. | `enabled: !owner && can(me, "accounts.role.view")` (and only when `roles.data` exists). | Fixed. `/permissions` is read only once the levels were loaded (web `data.ts`, Android `levels.ts`). Test: web `permissionFlags.test.tsx`, and the sweep. |
| F12 | web | `components/HrTabs.tsx:254,480,1053,1098` | Add document, Add note, Start a checklist, Cancel checklist | `canManage` / `mayManage` passed from the parent (F7) | same scoped permissions | WEAK | Follows F7. | Fixed with F7 (`HrTabs.tsx`). |
| F13 | web, mobile | web `pages/Documents.tsx` `FolderContent`; mobile `src/comm/Documents.tsx` `FolderScreen` | (folder page, document list) | the folder's documents are always fetched | `documentsFolderDocuments`: 404 when the caller only administers the folder (`documents.admin.manage` shows folders, never documents); the folder body already says `can_read`. | Dynamic (found by the permanent sweep in Phase B: HR, 404) | Read the documents only when `can_read`; otherwise say the person manages the access. | Fixed. Tests: web `comm.test.tsx`, mobile `comm.test.tsx`, the sweep. |

### Endpoints where a server flag is the clean fix

| Endpoint (body) | Missing flag | Findings |
|---|---|---|
| `GET /employees/{id}` | `can_update`, `can_transfer`, `can_deactivate` | F1 |
| `GET /payroll/employees/{id}/salary-history` | `can_request_change` | F2 |
| `GET /payroll/runs/{id}` (`can.finalize`) | include `calculated_by != user` | F3 |
| `GET /users`, `GET /users/{id}` | `can_manage` (reset, revoke, deactivate) | F4 |
| `GET /departments/{id}`, `GET /branches/{id}` | `can_manage` | F9 |
| `GET /hr/employees/{id}/documents`, `/history` | `can_manage` | F7 |
| `GET /leave/employees/{id}/balances` | `can_adjust` | F8 |

## 3. Dynamic findings (sweep)

| Role | Path | Failing request | Cause |
|---|---|---|---|
| auditor | `/` | `GET /api/v1/leave/me/balances` 403 | F10: Leave is on, the Auditor holds no `leave.application.apply`. |
| auditor (account without a level, first run) | `/` | `GET /api/v1/employees/<id>` 403 | F10: own record is fetched without `people.employee.view`. |
| hr | `/employees/new` | `GET /api/v1/permissions?page=1&page_size=100` 403 | F11: `useSensitiveLevels` for a non-Owner without `accounts.role.view`. The same request happens on every employee Access tab for such a person. |

Every other role/page combination (staff, line manager, department head, branch manager, payroll, finance, sales,
management, administrator, owner and the rest of the auditor pages) made no GET answered 401, 403, 404 or 500.

Visible actions recorded per page are in `/tmp/perm-sweep.json` (not committed; regenerate with the command above).
Spot checks of that file: the Auditor sees no mutating action anywhere; the Administrator sees no business action
(no payroll, finance, sales, HR page, no Approve/Pay buttons) and sees Add employee, Users, Access levels,
Approval workflows, Print designs and Background jobs only; staff sees only own-record actions (request leave,
new requisition, new claim, ask for an advance, add task, new message).

## 4. Already correct (so Phase B does not touch it)

Leave, Approvals, Finance (claims, advances, reimbursements), Sales (quotations, invoices, payments), Tasks and
Projects, Calendar, Documents, Announcements, Messaging, Requisitions, Forms and the salary-change approval
screen use the server body flags (`can_edit`, `can_cancel`, `can_pay`, `can_decide`, `can_progress`, `can_manage_members`, ...).
Attendance record actions on a profile use `mayManage && !ownProfile` (matches `SELF_RECORD`). HR equipment and
profile requests use `canFor`. The Roles editor and "Give access level" already lock sensitive rights and levels for
non-Owners.

## 5. Phase B result (2026-12-22)

All 13 findings are fixed on web and Android (see the Fixed column). Counts by class: WEAK 7 (F1, F4, F6, F7,
F8, F9, F12), STATE 3 (F2, F3, F5), dynamic 3 (F10, F11, and F13, which the sweep found once it became a failing
test); MISSING 0 and OVER-HIDDEN 0 were confirmed in the audit.

Server flags added (additive, same function as the write): `can_update`, `can_transfer`, `can_deactivate`
(employee detail), `can_manage` (department, branch, single user), and `can.finalize` now excludes the person who
calculated the run. Left client-side on purpose (the body is a list, so a flag has no place): F2, F7, F8, F12, which
use `canFor(code, employee id)`.

Permanent tests: `web/e2e/permissions-sweep.spec.ts` fails on any 401/403/404/5xx GET on a reachable page for any of
the 12 roles and on any visible action on a per-role deny list (auditor: no mutating control; staff: no
transfer, deactivate, access, approve, pay or Team page in the menu; administrator: no business action;
everybody but payroll: no salary or run action); backend `tests/test_permission_flags.py` and
`tests/test_payroll_api.py` (true and false per role and state); web `src/permissionFlags.test.tsx`,
`accessStep3.test.tsx`, `payroll.test.tsx`; mobile `adminPeople`, `adminManage`, `adminStructure`.

Not done: the 1,788-control static triage still lists heuristic MISSING / WEAK-no-permission rows that sit under a
guard in a parent component; the dynamic sweep and the unit tests are the proof, not that list. Android has no
emulator sweep (the phone is out of bounds under the rules).
