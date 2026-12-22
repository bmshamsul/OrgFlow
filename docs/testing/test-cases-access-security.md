# Test cases: access step 1 (sensitive levels are Owner-only; salary maker-checker)

PO decision 2026-12-22, items 1 and 2. Data: the ZOJE demo company (`docs/testing/test-accounts.md`).
Accounts used (sign in by e-mail):

| Account | Who | Level | Used for |
|---|---|---|---|
| `admin` | the Administrator | Administrator (installation only) | what it can no longer do |
| `shamsul` | the Product Owner | Owner | the only person who gives sensitive rights |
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
| A9 | `shamsul` | Access levels > New "Payroll Clerk", tick a sensitive right, Create | Saved; the audit log (Administration > Audit) has a security entry "role.create" |
| A10 | `shamsul` | Give "Payroll Clerk" to `hr.officer`; open the account `accounts`, reset the password | Both work. The audit log has security entries for the assignment and the reset |
| A11 | `shamsul` | `admin`'s own account: try to give `admin` the Payroll Clerk level | Refused: nobody changes their own levels (the admin may not either) |

## B. A salary changes only when a second person approves it

Setup: Payroll > Settings has a structure; `shamsul` gives himself nothing (he holds
`payroll.salary.approve` as the Owner). Nobody else holds it yet.

| # | Account | Steps | Expected |
|---|---|---|---|
| B1 | `accounts` | People > Shirin Akter (E00031) > Pay tab > Change salary. Basic 50,000, start the first day of next month, reason "Annual review", Save | Message "Sent for approval. The salary changes once a second person approves it." The Pay tab shows a banner "A salary change is waiting for approval" with Now / Proposed. The salary in force is unchanged. "Change salary" is greyed out |
| B2 | `accounts` | Payroll > Runs: calculate the current month | Shirin's pay still uses the old basic (the pending change is not used) |
| B3 | `shamsul` | The bell shows "Salary change waiting for approval". Open Payroll > Salary changes | One card for Shirin Akter: asked by Ruma Begum, reason, old and new basic, Approve and Reject |
| B4 | `shamsul` | Reject with an empty note | Refused: a note is required |
| B5 | `shamsul` | Reject with the note "Not in budget" | Status Rejected. The salary is unchanged. `accounts` gets "Salary change rejected" with the note |
| B6 | `accounts` | Ask again (B1) and then press Withdraw on Payroll > Salary changes (tab "Waiting") | Status Withdrawn; Shirin's Pay tab shows no banner |
| B7 | `accounts` | Ask again; try to approve it yourself (open Payroll > Salary changes) | There is no Approve button for your own request. Through the API the answer is 409 SAME_PERSON ("You asked for this change; a second person must approve it.") |
| B8 | `shamsul` | Approve | Status Approved; the salary history has a new record from the start date and the old one ends the day before. Recalculate the run: Shirin's pay uses the new basic. `accounts` gets "Salary change approved" |
| B9 | `accounts` | Ask for a change to your own salary (Ruma Begum's Pay tab) | Refused: "Nobody can ask for or approve a change to their own salary." (OWN_SALARY) |
| B10 | `shamsul` (with a second Owner or approver) | Ask for a change to Shamsul's own salary is not possible (no employee record); instead give `finance` the right `payroll.salary.approve` through an Owner-made level, have `accounts` ask for a change to Nasrin Sultana's salary, then sign in as `finance` and try to approve | Refused with OWN_SALARY: nobody approves a change to their own salary |
| B11 | `admin` | Open Payroll > Salary changes (no menu entry) and the Pay tab of anyone | Nothing: no menu, "Page not found"; the Administrator never sees pay |
| B12 | `finance.controller` | Open Shirin Akter's profile | No Pay tab: she holds no payroll right |
| B13 | Audit (`shamsul`) | Administration > Audit, filter module Payroll | Entries salary_change.request / approve / reject / cancel at security level; the amounts show as *** |

## C. A second person finalizes payroll

| # | Account | Steps | Expected |
|---|---|---|---|
| C1 | `accounts` | Payroll > Runs > this month > Calculate, then Finalize | Refused: "You calculated this run. A second person must finalize it." (409 SAME_PERSON). The run stays Calculated |
| C2 | `shamsul` | Open the same run. Finalize | Works (the confirmation about a run that holds your own salary does not apply: the Owner has no employee record). Status Finalized |
| C3 | `shamsul` | Start the next month, Calculate, then Finalize at once | Refused with SAME_PERSON: the Owner calculated it. Ask `accounts` to Calculate (she can) and finalize as `shamsul` |
| C4 | `accounts` | A run that holds Ruma Begum's own salary, calculated by `shamsul`: Finalize as `accounts` | Asks for the extra confirmation "This run contains your own salary" (existing rule); confirming finalizes it |

## D. Android

| # | Account | Steps | Expected |
|---|---|---|---|
| D1 | `accounts` on the phone | Me > People > Shirin Akter > Pay > Set salary: fill basic, date, reason | "Sent for approval ..." and the Pay tab shows the waiting change |
| D2 | `shamsul` on the phone | Me > Payroll > Salary changes | The card with Approve and Reject. Reject asks for a note before it can be confirmed |
| D3 | `admin` on the phone | Me > Administration > Access levels > New; the sensitive right | Locked with "Only an Owner can give this." |
| D4 | `admin` on the phone | Open an account > Access levels > add | Sensitive levels are listed greyed with the note and cannot be chosen |
