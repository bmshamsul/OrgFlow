# Permission and role-access audit (read-only), 2026-12-26

Status: findings for the PO. Nothing in the code was changed and no test, server or database was
touched. Every finding below cites a file and line range that was read in `/Users/shamsul/Developments/OrgFlow-ui`
(paths are relative to the repository root, backend paths start at `backend/orgflow/modules/`).

## 0. Scope, method and limits

Read in full or in the relevant part: `AGENTS.md`, `docs/architecture/authorization-model.md`,
`docs/product/permission-catalogue.md`, `accounts/{authorization,templates,baseline,roles,services,admin_api,throttling}.py`,
`modules/modules/{gates,routes}.py`, the payroll salary/settlement/payment-method/run code, `approvals/{api,services}.py`,
`performance/*`, `training/{api,access,enrolments}.py`, `recruitment/{api,policies,public_api,addon}.py`, `files/*`,
`people/{api,selectors,services}.py`, `hr/{notes,exits}.py`, `leave/{api,policies}.py`, `messaging/{policies,api}.py`,
`announcements/policies.py`, `audit/{api,services}.py`, `web/src/{App.tsx,access.ts,components/Layout.tsx}`,
`backend/tests/{test_authz_matrix,test_security_sweep,test_access_templates,test_role_fixtures}.py`, `deploy/nginx/*`.

Method: an AST scan listed every view whose `access` is `AUTHENTICATED` or `PUBLIC` and every view with no
`feature` (those need a hand check in the handler); each was then read. A second scan compared every permission
code used by `web/src` and `mobile/src` with the catalogue (all codes exist).

Not read line by line (relied on `test_authz_matrix.py`, which has one row per route and fails if a route is
missing): attendance, forms, sales, requisitions, projects, tasks, documents, calendar, finance reports,
printing, jobs, notifications. The Android screens were checked only through `mobile/test-support/roleFixtures.json`
and `backend/tests/test_role_fixtures.py`, not screen by screen. Nothing was executed, so each finding is a
reading of the code, not a reproduced exploit.

No Critical finding. No route was found that returns another person's data to a user who holds no right at all.

## 1. Findings, ranked

### F1 (High): a person who leaves keeps a working account with organization-wide rights

Evidence
- `people/api.py:837-855` and `people/services.py:458-531`: deactivating an employee only sets `status=inactive`; it does not
  touch the linked `User`. The only code that deactivates the account is the HR exit job, and only when the exit asks for it
  (`hr/exits.py:608-639`).
- `accounts/authorization.py:159-161` (`_employee` returns `None` for an inactive employee) and `:270-300`: this empties only
  the `own`, `reports` and implicit `department`/`branch` ranges. A grant at `organization` scope, or at department/branch
  with explicit access targets, is unchanged (`:226-228`, `:241-258`).
- `accounts/authentication.py:15-60`: sign-in checks the session only; there is no employee-status check.
- `approvals/services.py:1260-1320`: pending approval steps are re-routed only on `accounts.user_deactivated`, not on
  employee deactivation. `accounts/authorization.py:333-346` (`responsible_holders`) still names such an account.
- `test_superiors_review.py:270` ("a head who left but kept an account") shows the case is known for labels only.

Impact: an HR Manager, Payroll Officer, Finance Officer or Auditor whose employee record was ended through People
(Administrator or HR Manager holds `people.employee.deactivate`) can still sign in and read or act at organization scope.

Fix: in `people.deactivate_employee` publish an event that Accounts handles by calling `deactivate_user` (or at least
`sessions.revoke_all` and a flag the gate reads). Add a gate rule in `GatePermission` / `resolve` that a user linked to an
inactive employee gets EMPTY for every permission except the own-data AUTHENTICATED routes that a former employee may
need (payslips, final settlement). Subscribe `approvals` to the employee event to re-route steps.

Missing tests: deactivate an HR Manager employee through `POST employees/<id>/deactivate`, then assert 403 on an
organization-scope route, that sessions are revoked and that an open approval step moved.

### F2 (High): a person with only the increment right can read an employee's current salary and structure

Evidence
- `payroll/api.py:1759-1798`: `SalaryChangeListView` is `AUTHENTICATED`; `visible = Q(requested_by=request.user)` (`:1782`)
  returns every change the caller asked for, whatever rights they hold now. `_change_body` returns `"current": c.current`
  and the proposed basic and overrides (`:1704-1749`, `:1726`).
- `performance/increments.py:48-117` and `payroll/salary_changes.py:333-395`: `performance.increment.propose`
  (HR Manager, `accounts/templates.py:275`; not `payroll.salary.view`) creates the change, so the HR Manager becomes its requester
  and can then list it. `current` is the salary in force, including override components.
- Side channel: `propose_increment` answers "An increment must raise the basic salary" when the number is not above the
  present basic (`salary_changes.py` in `propose_increment`, the `target <= latest.basic` check), and the requester can
  withdraw a pending change (`api.py:1870-1884`), so repeated proposals with different `new_basic` values reveal the basic by
  bisection.
- The same visibility rule exists for payment-method changes (`payroll/api_payment.py:620-690`, line 642); I did not find
  bank details leaking there because requesting needs a payroll right.

Impact: salary data is Sensitive (BR-56) and Owner-only to grant, yet it reaches a level that holds no payroll right.

Fix: in both list views and in `SalaryChangeDecisionView._change`, show a row only when the caller currently holds
`payroll.salary.view` (or `approve`) for that employee; for requesters without it return the status and the change id only
and drop `current`/`proposed`. In `propose_increment` do not distinguish "not above the basic" from success; return a generic
validation message.

Missing tests: an HR Manager (no payroll right) proposes an increment, then `GET payroll/salary-changes` must not contain
`current` or `proposed`; a former Payroll Officer (right removed) must get an empty list.

### F3 (High): the Administrator can take over any account that holds no sensitive level

Evidence
- `accounts/admin_api.py:216` and `:346` return `temporary_password` to the caller for `POST users` and the password reset.
- `accounts/roles.py:474-505` (`_target_refusal`): a reset is refused only for an Owner, for a holder of a sensitive
  permission, or for an Administrator without `accounts.admin_role.assign`. Holders of Line Manager, Department Head, Branch
  Manager, Management, HR Officer, Finance Officer, Sales and Auditor levels are not protected. Only `HR Manager` and
  `Payroll Officer` are sensitive (`test_access_templates.py:130-136`).
- `accounts/services.py:93-141`: `create_user` links any active employee that has no account. The new account then reads
  that person's own pay data with no role at all: `MyPayslipsView` (`payroll/api.py:2609-2620`), the PF ledger
  (`:1430-1445`), the own settlement (`api_settlement.py:363-395`), own reviews and requests.
- The line message at `roles.py:493-497` says finance rights need an Owner, but no `finance.*` permission is sensitive
  (catalogue). The statement in `AGENTS.md` constraint 11 ("Administrator is not a data viewer") is not true through this path.
- Doc `authorization-model.md` 6a.4 mentions only a second account, not the password return.

Impact: the Administrator signs in as the Chairman or an HR Officer, or creates the account of an employee who has none,
and reads or approves as that person. Two-step stops it only where the target enabled it.

Fix: do not return a temporary password to the actor; send a one-time set-password link to the person's own address (the
self-service flow exists, `services.py:410-440`). Extend `_target_refusal` so an account that holds any business grant at
organization scope or any approval right needs an Owner, and require the Owner for `link_employee`/`create_user` with an
`employee_id` whose person has payroll lines.

Missing tests: Administrator resets the password of a Management or HR Officer account (today succeeds; expect refusal or
no password in the response); Administrator creates an account for an employee without one and must not obtain a password
for it.

### F4 (Medium): sensitivity flags are incomplete, so wide data levels are not Owner-only

Evidence
- Not sensitive and organization-wide in HR Officer: `performance.review.view_all` (`performance/manifest.py:32`; review text
  is in the response, `performance/policies.py:84-96`), `recruitment.hiring.manage` ("salary ranges, offers", `recruitment/manifest.py:43`;
  `recruitment/policies.py:1-10`), `hr.note.manage` (`hr/manifest.py:89`), `hr.document.view/manage`, `leave.application.view`
  (reason and medical attachments, `leave/api.py:60-110` body, `leave/policies.py:146-150`), `attendance.record.view`, `forms.submission.view`.
- Because only 18 permissions are sensitive, the Administrator may create or edit a custom level with these (`roles.py` R4 flow)
  and give it to a second account (F3 route), including via `accounts.user.assign_role`.
- Reporting line is also a way in: `people.employee.update` (Administrator, `baseline.py:27-31`) can set `manager_id`
  (`people/api.py:700-745`; the own-line check at `:716` covers only the Administrator's own record). A manager sees shared
  notes (`hr/notes.py:30-45`), training records (`training/access.py:30-50`), and decides requests (`approvals/services.py:711-725`)
  with no permission at all.

Fix: mark `performance.review.view_all`, `recruitment.hiring.manage`, `hr.note.manage`, `hr.document.manage` and
`leave.application.view` (when it carries reason and files) as sensitive, or split the reason/attachments out of the plain
view right. Require `people.employee.transfer` plus a second person or an Owner for a manager change that gives a new
superior over more than N people, and record manager changes at security severity.

Missing tests: a registry test listing every permission that returns free text or files and asserting it is either sensitive
or on a reviewed allow-list (like the Auditor left-out list at `test_access_templates.py:149-165`).

### F5 (Medium): maker-checker gaps

- Reject does not apply the own-record rule that approve does: `payroll/salary_changes.py:260-289` (approve at `:211` has `is_own`);
  `payroll/payment_methods.py:351-382` (approve at `:315`); the API also reports `can.reject` without `not own` (`api_payment.py:269`).
  The subject can kill a change to their own pay.
- `payroll/settlements.py:685-689`: reject checks `prepared_by` and `submitted_by` but not `calculated_by`; approve checks all three (`:637-640`).
- `payroll/runs.py:766-773`: a finalizer whose own salary line is in the run passes with `confirm_own_line=True`; a flag, not a second person.
- `salary_changes.py:218-228`: the approved change is applied "as" the requester without checking the requester still
  holds the right or is active.
- Only an Owner holds `payroll.salary.approve` (catalogue; in no template), which also decides payment-method changes
  and final settlements. A single-Owner installation cannot approve the Owner's own salary (`OWN_SALARY`).
- `sales.invoice.manage`, `issue` and `void` are held together by Department Head and Branch Manager
  (`templates.py:169-170`, `:223-224`): one person drafts, issues and voids.

Fix: add the own check to every reject and cancel; include `calculated_by_id` in settlement reject; make the own-line
finalize need a second approver; re-check the requester at approve; ship a "Payroll Approver" template that an Owner can
create (it is sensitive, so it stays Owner-only to give); require a second person for `void` of an issued invoice.

Missing tests: reject of one's own salary/payment change; settlement reject by the calculator; finalize own line with the flag
only; approve after the requester lost `payroll.salary.manage`.

### F6 (Medium): an open approval step survives loss of the approver's role

Evidence: `approvals/services.py:1075-1079` lets the named approver decide from `step.approver_id == user.pk` alone; resolution
happens only when the level opens (`:655-700`, "approvers are fixed when a level opens", docstring `:655`) and the only re-route is
account deactivation (`:1260-1320`). A removed role assignment, a deactivated role, a department change or a left employee
(F1) keeps the step. Superior check also uses a chain that includes inactive managers (`:711-719`, `manager_chain` in `people/selectors.py:110-125`).

Fix: in `decide`, re-run `_reaches`/role resolution for the user at decision time (same function that opened the level) and
refuse with 404 when the user no longer qualifies; re-resolve open steps on `role_assignment.remove`, `role.deactivate` and
`people.employee_changed`.

Missing test: remove the approver's role after the level opened, then POST approve must fail.

### F7 (Medium): `performance.review.conduct` scope is not enforced

Evidence: the only uses are `performance/reviews.py:349-365` (`resolve(account, CONDUCT).empty`, scope ignored) and
`performance/api.py:205-218` (`active_users_holding`). Reading rights come from `Review.manager_id`/`signoff_by_id`
snapshotted at cycle open (`performance/policies.py:57-77`). So the grants `reports` (Line Manager, `templates.py:120`), `department`
(`:162`) and `organization` (`:274`) mean "may be chosen as reviewer for anyone", and a person moved out of a team keeps
the review of their former report until HR changes it.

Fix: in `_eligible` require `resolve(account, CONDUCT).contains_employee(review.employee)`; filter `ReviewerChoiceView` by the
employee being reviewed; when `employee.manager_id` changes, flag open reviews `needs_reviewer`.

Missing test: a Line Manager with `conduct: reports` set as reviewer of an unrelated employee must be refused.

### F8 (Medium): approval authority comes from the reporting line, not from the permissions the levels show

Evidence: `approvals/services.py:296-310` (docstring: organizational rules "need no permission") and `:668-700`;
`leave.application.approve` and the other `*.approve` grants on Line Manager, Department Head and Branch Manager
(`templates.py:100-108`, `:128-140`, `:185-200`) only matter for approvers named by user or role. Revoking `approve` from a
manager does not stop them approving their reports; granting it to a non-manager does nothing for the line rule.

Fix: either state this in the access-level editor next to each `*.approve` right, or gate the line-manager rule on the
handler's `approve_permission` (needs a PO decision; BR-61 says no permission).

Missing test: a manager without `leave.application.approve` approves a report's leave (documents the behaviour either way).

### F9 (Medium): shipped levels do not match what roles need (item 3)

- Employee (`templates.py:68-90`): `people.employee.view: own` gives a directory of one person, so a new installation's
  employee cannot start a direct message (`messaging/policies.py:60-71` needs directory reach or a shared group, and only
  Department Head, Branch Manager and HR Manager hold `messaging.group.create`, `templates.py` own scope) and cannot pick
  colleagues in the calendar or project pickers (`test_security_sweep.py:63-74`).
- No template holds `sales.item.manage`, `sales.tax.manage`, `sales.settings.manage` (they exist only in the demo level
  "Sales Setup", `accounts/management/commands/seed_demo_company.py:57-69`), so only an Owner can set up sales items and taxes.
  The same scan found `payroll.salary.approve` in no template (F5).
- Line Manager has no `hr.profile.view`, `hr.history.view`, `forms.submission.view`, `leave.report.view` that Department Head has
  (`templates.py:96-122` vs `:125-180`); Branch Manager holds `sales.party.view/manage` at organization scope (`:217-218`).
- Management is described as "read only" but its catalogue row lists announcements publish, `calendar.organization.manage` and
  `finance.expense.view`; those are demo extras (`seed_demo_company.py:70-76`), not in `templates.py:419-445`.
  `docs/product/permission-catalogue.md` "Held by" is built from the demo levels, so it misstates what a new installation gets.
- Management and Auditor hold `leave.application.view` at organization scope (individual leave reasons and medical files,
  F4), while Management is documented as "reports of every area".
- HR Officer holds `recruitment.hiring.manage` and `performance.review.view_all` but not `hr.exit.manage` or any
  `recruitment.position.*` (`templates.py:298-335`).
- Administrator baseline is correct at 30 grants (`baseline.py:19-61`) but `authorization-model.md` 6a.2 omits
  `approvals.workflow.manage` and `jobs.failed.retry`.

Fix: add "Sales Setup" and "Payroll Approver" templates; give Employee `people.employee.view: own` plus a directory-level right
for messaging pickers (a narrow `people.directory.view`), or let Messaging use the department scope; make the catalogue
"Held by" column read `templates.py` only and show demo extras separately; align Line Manager and Department Head.

Missing tests: a test that every business permission is held by at least one template (the scan above lists four exceptions);
an Employee-only account can message a colleague in a fresh installation; catalogue builder reads templates, not the demo.

### F10 (Medium): sensitive reads and exports are not audited

Evidence: audit entries exist for `document.download`/`file.view` (`documents/services.py:569,596`), payment files
(`payroll/payment_export.py:227,368`) and form export (`forms/services.py:449`). None for payroll report CSV
(`payroll/api.py:2750-2788`), the sample CSV (`:2336-2380`), payslip detail and download (`:2653-2680`), salary view,
`hr.private.view`, candidate CV download, leave/people/attendance/finance/sales/training CSV (`leave/api.py:1005-1017`, `training/api.py:918-927`, and the
other `*/api*.py` export views), or a moderator reading a reported message (`messaging/services.py:757-775`).
Permission changes are audited well (`accounts/roles.py:225-838`, security severity).

Fix: one `audit.record(action="<module>.export", security=True, context={"report": ..., "rows": n})` in each export, and
`payslip.download`, `salary.view`, `hr.private.view`, `candidate.cv_download`.

Missing test: extend `test_security_sweep.py` `EXPORTS` so each export call must leave one audit entry.

### F11 (Low): web direct URLs and duplicate routes; Android not checked screen by screen

- Only the routes wrapped in `Guard` (`web/src/App.tsx:104-108` and the wrapped routes) check a right; payroll, finance, sales, HR,
  attendance and leave pages (`App.tsx:145-165`, `:278-302`, `:317-324`) render for anyone and rely on the server. The server
  is correct, so this is a usability issue (an error page instead of "not allowed").
- `App.tsx:156-161` declares `payroll/settlements`, `payroll/settlements/:id` and `payroll/my-settlement` twice.
- The web menu uses the same permission codes as the server (scan: no unknown code in `web/src` or `mobile/src`);
  `Layout.tsx:313-338` shows salary changes only for approve/manage, but the route is reachable for requesters (F2).
- `backend/tests/test_role_fixtures.py:13-30` keeps `roleFixtures.json` in line with the templates.

Fix: wrap each module route in `Guard` with its main right; remove the duplicate lines. Missing test: a web test that every
menu item's route renders `Forbidden` for a role without the item's right.

### F12 (Low): proxy address and public throttles

Evidence: `common/middleware.py:35-51` takes the rightmost `X-Forwarded-For`; `deploy/nginx/orgflow.conf.template:91` and
`orgflow-proxy.conf:6` set it to `$remote_addr` and there is no `real_ip` handling. Behind a Cloudflare tunnel
(`AGENTS.md`, shared test server) `$remote_addr` is the tunnel's loopback address, so `ApplyThrottle` (5 per hour,
`recruitment/public_api.py:79-88`), `ReadThrottle`, the login IP limit (`accounts/throttling.py:60-75`) and the audit IP all
apply to one shared bucket. Throttles themselves use the shared database cache (`settings.py:174-179`), the key check
is constant time (`recruitment/addon.py:182`) and origin and CORS are correct (`:185-225`).

Fix: add `set_real_ip_from 127.0.0.1; real_ip_header CF-Connecting-IP;` for tunnel deployments and document it.
Missing test: a throttle test with two different `X-Forwarded-For` values behind the proxy setting.

### F13 (Low): smaller scope slips

- `training/api.py:402-420` (`SessionCompleteView`) allows any holder of `training.enrolment.manage` at any scope to complete
  any session; `catalogue.py:342-365` has no scope check.
- `training/enrolments.py:154-191`: "ALREADY_ENROLLED" and "NOT_FOUND" are reported before "OUT_OF_REACH", so a scoped HR
  user can probe enrolment of out-of-reach ids (UUIDs, so low).
- `leave/policies.py:153-156`: `can_attach_to` uses view scope, so a manager with the apply right can attach a file to a
  report's application.
- Registered-purpose file reads follow the owner record (`files/services.py:393-420`); correct, but `FileUploadView`
  (`files/api.py:51-90`) is `AUTHENTICATED` and relies on each policy's `attach_permission`, which `None` plus `can_upload`
  must cover; reviewed purposes are tested in `test_security_sweep.py:539-600`.

Missing tests: department-scoped HR cannot complete another department's session; enrol skip reasons do not differ for
out-of-reach ids.

## 2. Checked and found correct

1. Every URL maps to a `DeclaredAPIView` with module, optional feature and access; `modules/modules/routes.py:20-45` and `gates.py:93-190`
   fail start-up otherwise; order is authentication, forced password change, two-step setup, module, feature, permission.
2. Module/feature gate in services and jobs: `gates.py:193-260` (`requires_module`, `module_task`, `check_consumer`).
3. Scope resolver: union, `organization` absorbs, targets bound to their assignment, inactive targets contribute nothing,
   own/reports empty without an employee, inactive role/user empty (`accounts/authorization.py:104-300`).
4. Reporting line (item 4): `reports` is transitive (`people/selectors.py:17-27,89-107`), skips inactive people, cycles are
   blocked by a database trigger (`people/migrations/0002_manager_cycle_trigger.py:24`) and own-manager by a check constraint
   (`people/models.py:78`); deactivating a manager needs a replacement (`people/services.py:471-513`); a person without a
   manager has an empty `reports` and the leave is a notice by the PO decision; `reactivate_employee` clears an inactive manager
   (`:555-570`). Training, notes, documents and approvals follow the line by PO decision (`decisions-log.md:705`, `:509`).
5. List/detail/IDOR on the payroll, leave, training, recruitment, performance, forms, announcements and messaging routes read:
   lists use the scope predicate, details load through the same scope and answer 404 (examples: `leave/api.py:695-770`,
   `payroll/api.py:1430-1445,2624-2680`, `training/api.py:472-520,596-660`, `recruitment/policies.py:41-96`,
   `performance/policies.py:84-96`, `forms/api.py:425-436`). Payroll GET settings routes use `_any_scope` in the handler (`payroll/api.py:1127-1160,1203-1250`).
6. Files follow the owner record's policy, unattached files only the uploader, purged/inactive files 404 (`files/services.py:393-437`); the careers CV is
   readable only through the candidate policy (`recruitment/policies.py:155-165`).
7. Payroll maker-checker core: salary change needs a second person with `payroll.salary.approve` and not own (`salary_changes.py:206-257`),
   a run cannot be finalized by its calculator (`runs.py:766-767`), settlement approval excludes preparer, submitter and calculator (`settlements.py:637-640`),
   payment-method change likewise (`payment_methods.py:310-348`), nobody can pay own expense claims (`finance/payments.py` pay check), and editing after submission is blocked (`finance/claims.py:366-370`, `settlements.py:394`).
8. Own-request rule in approvals (`approvals/services.py:1065-1068`), one-level superior step-in (`:1085-1103`), stale level refused (`:1071-1074`).
9. Administrator and Owner: baseline is a fixed 30-grant list re-seeded on migrate; Owner holds every permission; last Owner/Administrator protected; no self-assignment; sensitive levels Owner-only; role and assignment changes audited at security severity (`accounts/authorization.py:402-466`, `roles.py:225-838`).
10. Sensitive 403s are logged with a rate limit (`authorization.py:372-384`).
11. Public routes (item 7): add-on key is compared in constant time, origin allow-list, CORS only for allowed origins, apply honeypot, content-sniffed CV, per address and per opening limits, no session or cookie
    (`recruitment/public_api.py`, `addon.py:182-225`); login throttling is per pair, per account and per address with growing delays, second-step failures are counted without reset by a correct password (`accounts/throttling.py:15-97`).
12. Audit masking: field names matching pay, bank, password and token words are always masked; callers add sensitive fields (`audit/services.py:29-94`); salary audits carry no figures (`salary_changes.py:155-168`).
13. Clients: no unknown permission codes in `web/src` or `mobile/src`; role fixtures test ties Android menus to the demo and template levels.

## 3. Missing tests in one list

Matrix gaps: `test_authz_matrix.py` runs "record" routes only with department or branch scope (`Spec` kinds at `:36-45`), never with
`reports` or `own`; 73 routes are `skip` with a pointer to a topical test. Add a `reports`-scope and an `own`-scope variant of
`test_wrong_scope`. Other gaps are listed per finding (F1 deactivation, F2 requester listing, F3 admin reset, F4 sensitivity registry,
F5 own reject, F6 stale approver, F7 reviewer scope, F9 template coverage, F10 export audit, F12 proxy address).

## 4. Suggested order of work

1. F1, F2, F3 (access that should not exist). 2. F5, F6, F7 (rules that can be bypassed). 3. F4, F9, F10 (flags, levels, audit).
4. F8, F11, F12, F13. Anything marked Medium or High changes behaviour the PO may have accepted before (F3 and F8 touch
documented decisions); confirm with the PO before changing.
