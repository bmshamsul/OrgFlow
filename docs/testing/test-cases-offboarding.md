# Test cases: exits, offboarding and the final settlement (delivery B)

PO decision of 2026-12-25 00:34 (`docs/planning/decision-register.md`). Accounts are the ZOJE demo accounts in
`docs/testing/test-accounts.md` (all `@zoje.test`, passwords in the PO's environment file). Currency BDT, time zone Asia/Dhaka,
weekly off Friday and Saturday.

Every value the company can set is a **suggestion until HR confirms it** (the settings screen marks it "To confirm").

## Who does what

| Account | Level | In this delivery |
|---|---|---|
| `hr.head` (Arif Hossain) | HR Manager | starts and edits exits, sees and writes the private reason and interview notes, sets exit types, the offboarding checklist and templates |
| `hr.officer` (Lima Khatun) | HR Officer | starts and edits exits, does **not** see or write the private reason and notes |
| `accounts` (Ruma Begum) | Payroll Officer | prepares, adjusts, submits and pays final settlements, changes the final settlement rules, makes payment files |
| `owner` | Owner | approves a settlement (holds `payroll.salary.approve`); everything else too |
| `admin` | Administrator | nothing in this delivery: no exit, no settlement, no private text |
| `service.engineer` (Sohel Rana), `store` (Kamrul Islam) | Employee only | read their **own** approved statement only |
| `finance` (Nasrin Sultana) | Finance Officer | not involved; her advances records are read through a provider |

## How a settlement is worked out

One day's pay is the company's **day rule** of the attendance effects (Settings > Payroll > Attendance effects): the basic or the gross
salary divided by the days of the month, the working days of the month or a fixed number (default: basic, 30 days).

| Line | Formula (each line prints its own basis) |
|---|---|
| Salary of the last month | basic and each fixed or percent-of-basic component × (days worked ÷ the divisor). A whole month is exactly 1. A month already paid in a finalized run is not paid again |
| Unpaid leave, late, half days, unapproved absence | the same arithmetic as a payroll run, taken off; **left out** when "Take the attendance effects of the last month off the salary" is off |
| Leave encashment | for the chosen leave types, the balance on the last working day (at most the cap in all) × one day's basic or gross pay. The days leave the leave balance **only when the settlement is paid** |
| Gratuity | the statutory rule (Settings > Payroll > Gratuity), only for the exit types the company chose and only when eligible; otherwise a note says why not |
| Provident fund | what the person paid + the vested part of the company's, from the finalized runs. "Paid with the settlement" or "Shown only" |
| Notice shortfall | (required days − days given) × one day's pay, only for the exit types the notice applies to; the days required are one number or one per employment type; deducted, or shown only, or waived for one settlement with a reason |
| Outstanding advances | what the person still owes (read from Finance); deducted or shown only. When the settlement is paid the deducted amount is booked as a repayment of the advance |
| Lines added by hand | a payment or deduction with a name and a **reason** |
| Income tax | when income tax is on, the tax year is settled in the last month: projected taxable income = the year so far + this month's taxable salary + taxable one-off lines (leave encashment, gratuity, taxable manual lines), minus what was already withheld |

States: **Draft** (recalculated whenever something changes) → **Submitted** → **Approved** (the inputs are frozen) → **Paid**.
A rejected settlement goes back to Draft with the approver's note.

## Setup for an existing database

1. `ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py migrate` (hr `0011_offboarding` seeds six exit types and the "Offboarding" checklist
   template; payroll `0010_final_settlement`).
2. Sign in as `owner`, Administration > Modules: **Human resources** (feature "Exits and offboarding") and **Payroll** (feature "Final settlements") on.
   Switch Leave and Finance on to try encashment and advances.
3. Existing access levels do not change. Give the new rights: `hr.exit.manage` to the HR levels, `payroll.settlement.manage` to the Payroll Officer
   level (`manage.py seed_demo_access_levels --prefix hr.exit.` and `--prefix payroll.settlement.` on a demo database). A real installation
   gives them through the access level editor (the Payroll one is a sensitive right: only an Owner gives it).
4. The demo history gives the eight people who left an exit and an approved, paid settlement:
   `cd backend && ORGFLOW_ENV=development uv run python manage.py seed_demo_history_offboarding` (idempotent, development and test only).
5. A job (`hr.exits_run_due`, hourly) ends employment on the last working day and deactivates the sign-in account the day after. To run it now on
   the test server: `~/.cache/orgflow/testenv/run-check.sh` is not changed by this delivery; use `uv run python manage.py jobs_worker --once`.

## A. Start an exit (HR)

| # | Account | Steps | Expected |
|---|---|---|---|
| A1 | `hr.head` | People > an employee with no reports (for example `store`, Kamrul Islam) > tab **Exit** | "No exit is recorded." and a **Start exit** button |
| A2 | `hr.head` | Start exit. Choose type Resignation, last working day 7 days ahead, notice given 14 days ago, reason "Moving abroad", leave "Deactivate the sign-in account..." ticked, Start | "Exit started." The tab shows type, dates, "Employment ends on ...", the reason, the settlement "Not prepared yet" |
| A3 | `hr.head` | Press Start exit with nothing chosen | "Choose the exit type." and nothing is sent |
| A4 | `hr.head` | Start an exit for a **manager who has reports** (for example `warehouse`) without choosing who takes over | The form says who takes over the people who report to this employee is required. Choose someone: it works |
| A5 | `hr.head` | Start a second exit for the same person | Refused: an exit is already recorded |
| A6 | `hr.head` | Edit the exit: change the last working day, rehire "No" | "Exit saved." |
| A7 | `hr.head` | Cancel exit, confirm | "Exit cancelled." The checklist is cancelled, employment is unchanged; a new exit can be started |
| A8 | `hr.head` | HR settings (Settings > HR) > **Exit types**: add "Abandonment", switch "Other" off | Added and "Switch on" appears for Other. The exit form no longer offers Other, and offers Abandonment |
| A9 | `hr.head` | Start an exit with a last working day **today or earlier** | Employment ends at once: the person is inactive, the profile history has a status entry |

## B. The offboarding checklist

Started with the exit from the template "Offboarding": Return equipment, Deactivate sign-in account, Collect ID card, Handover of work, Exit
interview, Final settlement approved.

| # | Account | Steps | Expected |
|---|---|---|---|
| B1 | `hr.head` | Exit tab of a person with a laptop on loan (Equipment tab: Add equipment first) | "Return equipment" is **open**, with the note "Done by itself when nothing is left unreturned"; no done button |
| B2 | `hr.head` | Equipment tab > Mark returned, then Exit tab | "Return equipment" is done by itself |
| B3 | `hr.head` | A person with an item that will never return (written off): Exit tab, "Not needed for this employee" on Return equipment with a reason | The task is closed; later equipment records never reopen it |
| B4 | `hr.head` | "Deactivate sign-in account" is open while the account is active. Users > the person's account > Deactivate | The task is done by itself |
| B5 | `hr.head` | The same, but tick "Deactivate the sign-in account..." and run the job the day after the last working day | The account is inactive, the task is done. With the box **not** ticked the account stays active |
| B6 | `hr.head` | Mark "Collect ID card" done: a note is required | "Say briefly what was done." until a note is typed |
| B7 | `hr.head` | Mark "Exit interview" done with the outcome as the note | Done, with the note shown |
| B8 | `hr.head` | "Final settlement approved" | No done button; done by itself when the settlement is approved (section E) |
| B9 | `hr.officer` | Open the same checklist | Works the same way (hr.onboarding.manage); she does not see the reason or the notes |

## C. Privacy

| # | Account | Steps | Expected |
|---|---|---|---|
| C1 | `hr.head` | Exit tab of an exit with a reason | Reason and interview notes are shown |
| C2 | `hr.officer` | The same exit | "The reason and the interview notes are private." Nothing else of them; the start form has no private fields |
| C3 | `hr.officer` | Start an exit through the API with a `reason` | Refused (403): only a holder of `hr.private.update` records it |
| C4 | `service.engineer` | Open the exit of a colleague (address) | Page not found |
| C5 | `admin` | Open the exit address of anyone | Page not found / not allowed; the Exit tab is not on any profile |
| C6 | `owner` | Audit log, entries `hr_exit.start` and `hr_exit.update` | They name the exit type and dates, never the reason or the notes |

## D. The settings (Payroll > Settings > Final settlement)

| # | Account | Steps | Expected |
|---|---|---|---|
| D1 | `accounts` | Open the tab | Every section carries "To confirm" chips on values that are only suggestions |
| D2 | `accounts` | Tick Annual leave, cap 10 days, basic; gratuity for Resignation and Retirement; Provident fund "Paid with the settlement"; notice 30 days, "Probation: 7"; Save | "Final settlement rules saved." Reload shows the same |
| D3 | `accounts` | Notice by type with a bad line ("Probation seven") | The page says what to fix; nothing is saved |
| D4 | `hr.head` | Open the same tab | Not found (no `payroll.component.manage`) |
| D5 | `owner` | Change a rule while a settlement is **approved** | The approved settlement does not change (its inputs are frozen) |

## E. Prepare, submit, approve, pay (the maker-checker)

Set up: `accounts` (the preparer) and `owner` (the approver). Use an employee with an exit and a salary on the Bangladesh payroll, for example
`store` (Kamrul Islam).

| # | Account | Steps | Expected |
|---|---|---|---|
| E1 | `accounts` | Payroll > Final settlements > Prepare a settlement > choose the person | The settlement opens as **Draft** with its lines. Each line says how it was found ("Basic 28,000.00 x 7/30 ..."). The figures: Payments, Deductions, Net payable |
| E2 | `accounts` | Prepare for a person **without an exit** | Refused: "Start the exit in HR first" |
| E3 | `accounts` | Prepare for your own employee record (if she has one) | Refused: nobody prepares their own settlement |
| E4 | `accounts` | Add a line: payment "Ex gratia" 5,000 without a reason | The form names the missing reason. With a reason it is added and the net grows by 5,000 |
| E5 | `accounts` | Remove the line | Net returns |
| E6 | `accounts` | With a notice shortfall: Waive the notice shortfall, with a reason | The line becomes "Not part of the payment", basis ends "Waived: <reason>". "Charge the notice shortfall again" brings it back |
| E7 | `accounts` | Add a deduction larger than the payments, then Submit | Refused: the deductions are larger than the payments |
| E8 | `accounts` | Submit for approval | Status "Waiting for approval". She sees no Approve button |
| E9 | `owner` | Open the settlement (the notification link works) | Status "Waiting for approval", Approve and Send back are offered; "Prepared by ..., Submitted by ..." |
| E10 | `owner` | Send back without a reason | The form asks for the reason. With one the settlement is a Draft again with the note |
| E11 | `accounts` | Submit again; `owner` Approve | "Approved." "the inputs are frozen as the approver saw them". The HR checklist task "Final settlement approved" is done |
| E12 | `accounts` | After approval: Recalculate, Add a line | Not offered (the settlement is frozen) |
| E13 | `accounts` | Mark as paid: bank, today, reference TRX-1 | "Marked as paid." The line "Paid on ... by Bank transfer, TRX-1" |
| E14 | someone who both prepares and holds the approve right | Approve a settlement they prepared or submitted | No Approve button; the server answers 409 "A second person must do this step" |

## F. The lines, one by one (each on its own settlement; clear the earlier ones first)

| # | Setup | Expected |
|---|---|---|
| F1 | Last working day = last day of a month, whole month | Salary of the last month is the full month; no ratio in the basis |
| F2 | Last working day the 14th of a 30-day rule month | Every pay line × 14/30; the one day's pay is shown |
| F3 | Day rule "working days" | The ratio uses working days (basis shows "N working days") |
| F4 | A month already finalized in a payroll run | "Already paid in the payroll run YYYY-MM; nothing more is due" and no salary line |
| F5 | Leave on; Annual chosen; the person has 12 days; cap 5 | "5 of 12 days x ... (capped)"; the leave balance stays 12 until paid, then 7 |
| F6 | Leave switched **off** | A warning "Leave is off ..."; no encashment line |
| F7 | Gratuity on; Resignation chosen; 8 years of service | A payment line "N month(s) of basic ... x 8 years" |
| F8 | The same with End of contract | "Not paid for this kind of exit"; with 2 years: "Not eligible" |
| F9 | Provident fund on, "Shown only" | Two lines under "Not part of the payment"; net unchanged. "Paid with the settlement": they become payments |
| F10 | Notice 30 days, given 14 days before the last day, Resignation | Deduction "17 short x one day's pay". Termination: no notice line |
| F11 | Finance on; the person has an open advance of 5,000 | Deduction "Advance ADV-... Still owed". After payment the advance shows the repayment "Deducted from the final settlement" and is Settled |
| F12 | Advances "shown only" | The line is not part of the payment |
| F13 | Income tax on with an active tax year | A deduction "Income tax" with the year's basis; with the year not covered a warning "No active tax year" |
| F14 | Absent days / half days (attendance effects on) | The same charges as in a payroll run appear; with "Take the attendance effects..." off they do not |

## G. Printing and the payment file

| # | Account | Steps | Expected |
|---|---|---|---|
| G1 | `accounts` | Open an approved settlement > Print / PDF | A PDF "FINAL SETTLEMENT" with the person, the exit, every line with its basis, Payments, Deductions, Net payable, the amount in words, and signature lines "Prepared by", "Checked by", "Approved by" with the names |
| G2 | `accounts` | A draft settlement | The PDF carries the DRAFT mark; a paid one carries PAID |
| G3 | `accounts` | Payment files > choose a layout > Make a payment file (needs the export right) | One row for the person with the net, using the payment method in force on the last working day. "Download" gives the file |
| G4 | `accounts` | The same for a person with cash as the method | Refused with the reason (paid by cash or cheque) |
| G5 | `accounts` | A draft settlement | "Make a payment file" is refused until approved |
| G6 | Settings > Print designs | Choose "Final settlement statement" | It can be previewed and its parts renamed like any document |

## H. The employee

| # | Account | Steps | Expected |
|---|---|---|---|
| H1 | the person leaving (while the account is active) | Notifications after approval | "Your final settlement statement is ready"; the link opens **Your final settlement** |
| H2 | the same | Before approval, open `/payroll/my-settlement` | Page not found |
| H3 | the same | Open another person's settlement address | Page not found |
| H4 | `service.engineer` | Open `/payroll/settlements` | Page not found; no menu entry |

## I. Permissions at a glance

| Account | Exit tab | Start / edit exit | Private text | Prepare | Approve | Settings |
|---|---|---|---|---|---|---|
| `hr.head` | yes | yes | yes | no | no | HR settings only |
| `hr.officer` | yes | yes | no | no | no | no |
| `accounts` | no | no | no | yes | no (not her own) | yes |
| `owner` | yes | yes | yes | yes | yes (another person's) | yes |
| `admin` | no | no | no | no | no | no |
| Employee only | no | no | no | no | no | no |

## J. Android (the test build)

| # | Account | Steps | Expected |
|---|---|---|---|
| J1 | `hr.head` | People > the person > tab **Exit** | The dates, the rehire answer, the reason and notes (hr.head only), the settlement status and the offboarding checklist with the same tasks. There is no button to start an exit (HR does that on the web) |
| J2 | `hr.officer` | The same | "The reason and the interview notes are private." |
| J3 | `owner` | Me > Payroll > **Final settlements** | The list with status chips; filters Waiting for approval, Approved, Paid |
| J4 | `owner` | Open one that waits | Net, status, parties, every line with its basis; **Approve** and **Send back** |
| J5 | `owner` | Send back without a note | The dialog's button stays disabled until a note is typed |
| J6 | `accounts` | Open her own draft | No Approve; Print / PDF opens the statement in the viewer |
| J7 | the leaving employee | Notification link "Your final settlement statement is ready" | Opens **My final settlement** with the lines and Print / PDF |
| J8 | `service.engineer` | Me tab | No Final settlements entry; the address `/payroll/settlements` shows "not allowed" |

## K. Automatic jobs

| # | Setup | Expected |
|---|---|---|
| K1 | An exit with last working day = today and the worker run (`jobs_worker --once`) | Employment is ended once; a second run changes nothing |
| K2 | The same with the box ticked, a day later | The account is deactivated once; signed-in sessions of that person end |
| K3 | Hard to see: stop the worker, wait past the day | On the next run both happen (the job is idempotent) |
