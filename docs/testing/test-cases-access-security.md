# Test cases: access step 1 (sensitive levels are Owner-only; salary maker-checker)

PO decision 2026-12-22, items 1 and 2. Data: the ZOJE demo company (`docs/testing/test-accounts.md`).
Accounts used (sign in by e-mail):

| Account | Who | Level | Used for |
|---|---|---|---|
| `admin` | the Administrator | Administrator (installation only) | what it can no longer do |
| `owner` | the Product Owner | Owner | the only person who gives sensitive rights |
| `accounts` | Ruma Begum, Accountant (E00024) | Payroll Officer | asks for salary changes, calculates runs |
| `finance.controller` | Xiuying Wu, Finance Controller (E00004) | Department Head, Line Manager | has no payroll right; sees nothing of pay |

Setup once (Owner): Payroll is switched on and December 2026 has a run that can be calculated (see
`test-cases-phase-3-payroll.md` A and B). Run `manage.py migrate` as `orgflow_migrator` first: it
creates `payroll.0004` and, on startup, removes `accounts.role.grant_sensitive` from the Administrator.

## A. Sensitive levels are Owner-only

| # | Account | Steps | Expected |
|---|---|---|---|
| A1 | `admin` | Settings > Access levels > Payroll Officer (read it) | The level opens; the page shows its rights |
| A2 | `admin` | Access levels > New. Choose the template "HR officer" (it holds "See personal contact details") | The box "See personal contact details" is ticked, greyed out and says "Only an Owner can give this." Create fails with "Only an Owner can give rights to payroll, private HR or finance data." (code OWNER_REQUIRED) |
| A3 | `admin` | Access levels > New, leave every sensitive box off, name "Reader", reach "Reports to them", Create | Saved. Ordinary levels are still managed by the Administrator |
| A4 | `admin` | Users > Ruma Begum's account (`accounts`) > Access levels. Pick "Payroll Officer" for another person, for example `hr.officer` | "Payroll Officer" is listed with "Only an Owner can give this." and cannot be chosen. The ordinary levels can |
| A5 | `admin` | Open the account `accounts`. Reset password, sign out everywhere, deactivate | Each is refused: "This account holds rights to payroll, private HR or finance data; only an Owner can act on it." The account stays active |
| A6 | `admin` | Open the account `dhaka.sales` (no sensitive level). Reset password | Works (an ordinary account) |
| A7 | `admin` | Edit the level "Payroll Officer"? Not possible for the Administrator to add rights. Open "HR Manager", untick one sensitive right (for example "See personal contact details"), Save | Saved: taking a sensitive right away is allowed |
| A8 | `admin` | Open the account `hr.officer` > remove a sensitive level it holds | Removed: taking a level away is allowed |
| A9 | `owner` | Access levels > New "Payroll Clerk", tick a sensitive right, Create | Saved; the audit log (Administration > Audit) has a security entry "role.create" |
| A10 | `owner` | Give "Payroll Clerk" to `hr.officer`; open the account `accounts`, reset the password | Both work. The audit log has security entries for the assignment and the reset |
| A11 | `owner` | `admin`'s own account: try to give `admin` the Payroll Clerk level | Refused: nobody changes their own levels (the admin may not either) |

## B. A salary changes only when a second person approves it

Setup: Payroll > Settings has a structure; `owner` gives himself nothing (he holds
`payroll.salary.approve` as the Owner). Nobody else holds it yet.

| # | Account | Steps | Expected |
|---|---|---|---|
| B1 | `accounts` | People > Shirin Akter (E00031) > Pay tab > Change salary. Basic 50,000, start the first day of next month, reason "Annual review", Save | Message "Sent for approval. The salary changes once a second person approves it." The Pay tab shows a banner "A salary change is waiting for approval" with Now / Proposed. The salary in force is unchanged. "Change salary" is greyed out |
| B2 | `accounts` | Payroll > Runs: calculate the current month | Shirin's pay still uses the old basic (the pending change is not used) |
| B3 | `owner` | The bell shows "Salary change waiting for approval". Open Payroll > Salary changes | One card for Shirin Akter: asked by Ruma Begum, reason, old and new basic, Approve and Reject |
| B4 | `owner` | Reject with an empty note | Refused: a note is required |
| B5 | `owner` | Reject with the note "Not in budget" | Status Rejected. The salary is unchanged. `accounts` gets "Salary change rejected" with the note |
| B6 | `accounts` | Ask again (B1) and then press Withdraw on Payroll > Salary changes (tab "Waiting") | Status Withdrawn; Shirin's Pay tab shows no banner |
| B7 | `accounts` | Ask again; try to approve it yourself (open Payroll > Salary changes) | There is no Approve button for your own request. Through the API the answer is 409 SAME_PERSON ("You asked for this change; a second person must approve it.") |
| B8 | `owner` | Approve | Status Approved; the salary history has a new record from the start date and the old one ends the day before. Recalculate the run: Shirin's pay uses the new basic. `accounts` gets "Salary change approved" |
| B9 | `accounts` | Ask for a change to your own salary (Ruma Begum's Pay tab) | Refused: "Nobody can ask for or approve a change to their own salary." (OWN_SALARY) |
| B10 | `owner` (with a second Owner or approver) | Ask for a change to the Owner's own salary is not possible (no employee record); instead give `finance` the right `payroll.salary.approve` through an Owner-made level, have `accounts` ask for a change to Nasrin Sultana's salary, then sign in as `finance` and try to approve | Refused with OWN_SALARY: nobody approves a change to their own salary |
| B11 | `admin` | Open Payroll > Salary changes (no menu entry) and the Pay tab of anyone | Nothing: no menu, "Page not found"; the Administrator never sees pay |
| B12 | `finance.controller` | Open Shirin Akter's profile | No Pay tab: she holds no payroll right |
| B13 | Audit (`owner`) | Administration > Audit, filter module Payroll | Entries salary_change.request / approve / reject / cancel at security level; the amounts show as *** |

## C. A second person finalizes payroll

| # | Account | Steps | Expected |
|---|---|---|---|
| C1 | `accounts` | Payroll > Runs > this month > Calculate, then Finalize | Refused: "You calculated this run. A second person must finalize it." (409 SAME_PERSON). The run stays Calculated |
| C2 | `owner` | Open the same run. Finalize | Works (the confirmation about a run that holds your own salary does not apply: the Owner has no employee record). Status Finalized |
| C3 | `owner` | Start the next month, Calculate, then Finalize at once | Refused with SAME_PERSON: the Owner calculated it. Ask `accounts` to Calculate (she can) and finalize as `owner` |
| C4 | `accounts` | A run that holds Ruma Begum's own salary, calculated by `owner`: Finalize as `accounts` | Refused: "This run contains your own salary. Another person with the finalize right must finalize it." (403 SELF_PAYROLL). No confirmation lets her do it; `owner` finalizes it (permission audit F5) |

## D. Android

| # | Account | Steps | Expected |
|---|---|---|---|
| D1 | `accounts` on the phone | Me > People > Shirin Akter > Pay > Set salary: fill basic, date, reason | "Sent for approval ..." and the Pay tab shows the waiting change |
| D2 | `owner` on the phone | Me > Payroll > Salary changes | The card with Approve and Reject. Reject asks for a note before it can be confirmed |
| D3 | `admin` on the phone | Me > Administration > Access levels > New; the sensitive right | Locked with "Only an Owner can give this." |
| D4 | `admin` on the phone | Open an account > Access levels > add | Sensitive levels are listed greyed with the note and cannot be chosen |

## E. Permission audit fixes (2026-12-26)

Cases for `docs/planning/permission-audit-2026-12-26.md`. The automated ones are in `backend/tests/test_access_*.py`.

| # | Account | Steps | Expected |
|---|---|---|---|
| E1 | `owner`, then `hr` | In People deactivate an employee who holds a level (for example the Payroll Officer). Then try to sign in as that person, and open a payroll page with a token from before | The account is inactive, sign-in is refused, the old session is revoked (F1). Audit shows `employee.deactivate`, then `user.deactivate` |
| E2 | `owner` | Start an exit for an employee with "Switch the account off the day after"; on the last working day the employment ends | The account still signs in until the next day but shows only own pages (payslips, settlement); no menu of its level works (F1) |
| E3 | `owner` | Deactivate the employee who is the only Owner | The employment ends, the Owner account stays active and an audit entry `user.deactivate_refused` (security) says why |
| E4 | `hr` and `manager` | Start a leave request as an employee; as the approver's role holder remove the level, then try to approve | The request moves on (or blocks and the workflow managers are told); the former approver gets 404 (F6) |
| E5 | `hr` (increment right only) | Performance > a finished review > Propose an increment with an amount below the current basic | The proposal is saved as pending, with no message about the basic. The status shows; no amounts are visible in Payroll > Salary changes (F2) |
| E6 | `accounts` (salary view) | Propose an increment below the basic | "An increment must raise the basic salary." (a holder of the view right is told) |
| E7 | `accounts` without `payroll.salary.view` | Payroll > Salary changes after asking for a change | The row shows the status and dates, no old or new basic (`amounts_visible` false) |
| E8 | `admin` | Users > a person who has an employee record > Reset password (email configured) | No password is shown; the person gets a link by email. Without email configured: "Only an Owner can give it a password." (403 OWNER_REQUIRED) |
| E9 | `admin` | Users > New user for an employee, with an address that is not on the employee's record | Refused (EMAIL_MISMATCH). With the work email: created, link mailed, no password shown |
| E10 | `admin` | Link an existing account to an employee | 403: only an Owner links an account to an employee |
| E11 | `owner` | Access levels > a level with "See all reviews" or "Manage recruitment" for an `admin` to give | Only an Owner can give it (OWNER_REQUIRED); the HR Officer template is listed under the Owner-only levels |
| E12 | `hr.officer` | Leave > Team applications, a report's sick leave | The row shows the dates but no reason and no attachment; `hr.head` (view detail) sees both (F4) |
| E13 | `hr.head` | Choose a reviewer from the list of people who may review, for one review | Only people above the person or whose "Review other people" right reaches them are offered (F7) |
| E14 | `owner` | Access levels > New from template: Payroll Approver, Sales Setup | Payroll Approver is Owner-only; Sales Setup can be made by anybody who manages levels. A person with Payroll Approver approves a change that `accounts` asked for (F5, F9) |
| E15 | any employee | Messages > New message to a colleague on a fresh installation | The colleague can be found and the message sent (F9) |
| E16 | `accounts` | Download a payroll CSV; open a payslip of another person; open the salary list | Administration > Audit shows `export.csv`, `payslip.view`, `salary.view` at security level with the actor and no figures (F10) |
| E17 | `hr.head` | Open an employee's HR profile with private fields; download a leave attachment someone else uploaded | `hr_private.view` and `file.download` entries (F10) |
| E18 | `hr.dept` (enrolment right for one department) | Complete a training session whose participants include someone from another department | 404; HR with the organization-wide right can (F13) |
| E19 | `accounts` | Behind the tunnel: sign in wrongly from two networks | Each visitor has their own limit once `ORGFLOW_CLIENT_IP_HEADER=CF-Connecting-IP` and the nginx `real_ip` block are set; with nothing set the tunnel's address is used and a header sent by a visitor is ignored (F12) |

## F. Who employees can find by name (2026-12-26)

The setting is in Administration > Organization > Settings, "Who employees can find by name". It limits the
narrow directory right every Employee holds (`people.directory.view`), which Messages and Calendar use to find
people. It does not change what holders of `people.employee.view` see. Automated: `backend/tests/test_directory_reach.py`.

| # | Account | Steps | Expected |
|---|---|---|---|
| F1 | `admin` | Organization > Settings: leave "Whole company"; then as any employee search for a colleague in Messages > New message and in Calendar > Invite | Everybody active can be found (the default) |
| F2 | `admin`, then an employee of the Dhaka office | Choose "Same office" and save. As the employee search in Messages and in Calendar | Only people of the Dhaka office are found; a colleague of another office cannot be found by name, and typing their id into a new message or invitation is refused |
| F3 | `admin`, then an employee | Choose "Same department" and save | Only people of exactly the employee's department (not its sub-departments) are found |
| F4 | `admin`, then an employee | Choose "Only their manager and reports" and save | The search lists the employee's manager and people who report to them (also indirectly), nobody else. Conversations already started stay open |
| F5 | `hr` or any holder of `people.employee.view` | With any option chosen, open People and search | The full list as before: the setting does not narrow the People directory |
| F6 | an employee (not an administrator) | Open Organization settings by address | "Page not found" or "No access"; the setting cannot be changed without `organization.settings.manage` |
| F7 | `owner` | Administration > Audit, filter Organization | Each change is an entry "organization.update" showing the old and new value of `directory_reach` |
| F8 | Android, an employee | After F2 or F4, Me > Messages > New message > search | The phone shows what the server returns; no extra filtering on the phone |
