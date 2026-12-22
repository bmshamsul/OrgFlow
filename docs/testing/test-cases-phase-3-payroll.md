# Test cases: Phase 3, Payroll

Test server: https://relaxed-gelding-ideally.ngrok-free.app (also the Android server address), database `orgflow_zoje`.
Company: ZOJE (sewing machinery sales; China Head Office, Dhaka Office, Chittagong Sales Office). Every email ends with `@zoje.test`;
the account list is in [test-accounts.md](test-accounts.md). Passwords are not in this repository: they are in the Product Owner's
environment file. Currency BDT; weekly off Friday and Saturday.

**Payroll covers the Bangladesh offices only.** The 7 China Head Office people (`chairman`, `md`, `intl.sales`, `finance.controller`,
and three without an account) have no salary: a run lists them as skipped with the reason "no salary". The other 27 people (Dhaka
Office and Chittagong Sales Office) have a salary, so a run has **27 lines**. Payroll is switched on by the Administrator or the Owner
(Administration > Modules); the demo data (7 components, one structure "Standard monthly", 27 salaries) is there after a fresh seed.

## Who can do what

| Account | Person | Payroll rights | Can | Cannot |
|---|---|---|---|---|
| `accounts` | Ruma Begum, Accountant (Dhaka) | Payroll Officer: everything in Payroll | set up components and structures, change salaries, enter inputs, import, calculate, finalize, publish, reports | change Leave, HR or user settings |
| `shamsul` | Owner (no employee record) | everything, as the Owner level holds every permission | everything `accounts` can | see "My payslips" (no employee record) |
| `ctg.sales`, `dhaka.sales`, `store`, `service.engineer` | Shirin Akter (E00031), Mitu Das (E00010), Kamrul Islam (E00021), Sohel Rana (E00016) | own payslips only | see and download their own published payslips | see anyone's salary, see runs, see other payslips |
| `ctg.manager`, `country.manager`, `sales.head`, `service.manager`, `warehouse` | managers | none | nothing in Payroll (no Payroll menu) | see salaries or payslips of their team |
| `hr.head`, `hr.officer`, `finance` | HR and finance | none (payroll data is given only by a payroll access level) | nothing in Payroll | see salaries |
| `md`, `chairman` | top management (China) | none (by design) | nothing in Payroll | see salaries |
| `admin` | Administrator | none | switch the Payroll module on/off, manage users | see any salary, run or payslip |

## A. Set-up (sign in as `accounts`)

| # | Steps | Expected |
|---|---|---|
| A1 | Payroll → Settings → Components | 7 components: House rent (50% of basic), Medical allowance (1500), Conveyance (1000), Overtime (150 per hour), Provident fund (10% of basic, deduction), Unpaid leave (per unpaid day, deduction), Absence (per absent day, deduction). Basic salary is set per employee on the Pay tab |
| A2 | Add component "Mobile allowance", earning, fixed 500 | Saved; appears in the list |
| A3 | Try to change "Unpaid leave" to an earning | Refused: per-unpaid-day components must be deductions |
| A4 | Settings → Structures → open "Standard monthly", add "Mobile allowance" | Saved; the line shows 500 |
| A5 | People → open Shirin Akter (E00031, Sales Executive, Chittagong) → Pay tab | Salary history with basic 45,000 and the structure; "Change salary" asks for a start date and a reason and sends the change for approval (see test-cases-access-security.md) |
| A6 | Change Shirin's basic from the 1st of next month | New row with the new start date; the old row ends the day before |
| A7 | People → open Jianguo Zhou (Chairman, China Head Office) → Pay tab | "No salary yet" (the China Head Office is not on this payroll) |

## B. Monthly run (sign in as `accounts`)

| # | Steps | Expected |
|---|---|---|
| B1 | Payroll → Runs → create December 2026 → Calculate | Status "Calculated"; 27 lines (one per Bangladesh employee) with gross, deductions, net; the 7 China Head Office people are listed as skipped ("no salary") |
| B2 | Open Shirin's line | Breakdown: Basic, House rent = 50% of basic, Medical allowance 1500, Conveyance 1000, Mobile allowance 500, Provident fund = 10% of basic; net = earnings − deductions |
| B3 | Attendance inputs → December → give Shirin 1 unpaid day (manual) | Saved with a "Manual" badge; the run shows "Out of date" |
| B4 | Recalculate, open Shirin's line | "Unpaid leave" deduction = basic ÷ working days of December, rounded to 2 decimals |
| B5 | Add an adjustment for Shirin: bonus 3000, note "Year-end" | Line shows the bonus after recalculating; the note says the employee will see it |
| B6 | The demo has no leave applications. As `dhaka.sales` (Mitu Das) apply for Unpaid leave of 2 days in December; as `sales.head` (Tanvir Ahmed, her manager) approve it; then, as `accounts`, open the December inputs | Mitu's unpaid days appear with a "Leave" source; a manual entry for the same person overrides it and the grid says so |
| B7 | Finalize the run as `shamsul` (the Owner; `accounts` calculated it, so she cannot finalize it: "A second person must do this step.") | Asks for confirmation; status "Finalized"; no more edits, adjustments or inputs for December |
| B8 | Change a component amount after finalizing, open the finalized run again | Numbers unchanged (the finalized run keeps what it used) |
| B9 | Publish payslips | Progress, then "Published"; the 27 staff get a notification "Your payslip for December 2026 is ready" (no amount in it); the 7 skipped people get none |

## C. Imports (sign in as `accounts`)

Prepare `inputs.csv` with a header row `code,unpaid,absent` and three rows: two valid employee codes
(for example `E00031` Shirin Akter and `E00010` Mitu Das) and one with the code `NOPE`.

| # | Steps | Expected |
|---|---|---|
| C1 | Payroll → Imports → upload `inputs.csv` for January 2027, type Attendance | Column mapping screen |
| C2 | Map code → Employee code, unpaid → Unpaid days, absent → Absent days; save as template "Monthly CSV" | Preview: 2 valid rows, 1 error "Employee not found" on row 4 |
| C3 | Commit | 2 rows imported; history lists the batch with counts; the input grid shows "Import" badges |
| C4 | Upload the same file again with the template | Mapping filled automatically |
| C5 | Upload an Excel file (.xlsx) with the same columns | Same preview as CSV |
| C6 | Put `1,5` in a number cell | Row error "Use a point for decimals" (`1,500` is read as one thousand five hundred) |

### C-sample. Sample file (sign in as `accounts`, web only; Android has no import screen)

| # | Steps | Expected |
|---|---|---|
| C7 | Payroll → Imports. Step 1 "Download a sample file": keep Attendance inputs, All offices, All departments, click Download sample | A file `payroll-attendance-sample-all-<YYYY-MM>.csv` downloads. It opens in Excel with Bangla and English names readable. Header: Employee code, Employee name, Branch, Department, then Days present, Days absent, Unpaid leave days, Overtime hours, Times late. One row per person on the payroll, ordered by office, department, name. All value columns are empty |
| C8 | Open the file: look for the China Head Office staff | They are not listed (they have no salary, so they are not on the payroll) |
| C9 | Choose Office = Dhaka Office, download again | File name contains `dhaka-office`; only Dhaka people. Add Department = Sales: only that department and its sub-departments |
| C10 | Type a value in "Days absent" for two people, save as CSV, upload it below for the same month | Columns match by name without choosing a template; the check shows 2 valid rows, 0 problems (people you left empty are skipped, not errors) |
| C11 | Choose Adjustments, download | Header: Employee code, Employee name, Branch, Department, Component code, Earning or deduction, Label, Amount, Note. Fill one row (component code and amount), upload | 1 valid row |
| C12 | Sign in as `hr.head` (no payroll rights), open `/payroll/imports` | Page not found; no sample is available |
| C13 | Rename a person to start with `=` (Employees → edit), download the sample | The name cell reads `'=...`; Excel does not run it as a formula |


## D. Employees (sign in as `ctg.sales`, Shirin Akter, web and phone)

| # | Steps | Expected |
|---|---|---|
| D1 | Web: My HR / Pay → Payslips | December 2026 listed after publishing |
| D2 | Download the payslip | PDF with company, December 2026, name, code, department, branch, earnings, deductions, net |
| D3 | Phone: open the payslip notification | Opens the payslip; "Open" shows the PDF in a viewer |
| D4 | Try the address of another person's payslip | "Not found" |
| D5 | Look for a Payroll menu | None; no salary of anyone else is visible |

## E. Access checks

| # | Account | Steps | Expected |
|---|---|---|---|
| E1 | `ctg.manager` (Mahbub Alam) | Open Shirin Akter's profile | No Pay tab, no salary |
| E2 | `md` (Mingyu Chen) and `hr.head` (Arif Hossain) | Look for Payroll | No Payroll menu (payroll access is given only through a payroll access level; the HR Manager level has none) |
| E3 | `admin` | Modules → Payroll; then try the Payroll pages | Can switch the module; sees no runs, salaries or payslips |
| E4 | `admin` | Audit log, filter Payroll | Entries show "changed" with amounts hidden |
| E5 | `accounts` | Ask for a change to your own salary (Ruma Begum, E00024) | Refused: "Nobody can ask for or approve a change to their own salary." (access step 1, see test-cases-access-security.md) |
| E6 | `shamsul` (Owner) | Open Payroll, Runs, Reports | Everything is offered (the Owner holds every permission); there is no "My payslips" because the Owner has no employee record |

## F. Reports (sign in as `accounts`)

| # | Steps | Expected |
|---|---|---|
| F1 | Payroll → Reports → December 2026 | Totals by department and branch (Dhaka Office and Chittagong Sales Office only); component totals |
| F2 | Month over month | December vs November with change in % |
| F3 | Download CSV | Opens in Excel; no cell starts with `=` formulas |

## G. Overtime (PO decision 2026-12-22 23:28; sign in as `accounts`, web)

How overtime is paid is a company choice in Payroll → Settings → **Overtime**: *Not paid*, *From the basic salary* (basic ÷ hours in a
month × multiplier) or *Fixed amount per hour*. A job title can have its own rate or multiplier, and a rate on one person's salary beats
both. The order is: personal rate, then position rule, then company method. When the method is *Not paid*, nobody is paid overtime and
the rules and personal rates are ignored (shown greyed with a note).

**Set-up for the test database (`orgflow_zoje`).** Apply the payroll migration (`payroll.0005`). It sets the method to *Fixed* with the
rate of the active "Overtime" component (150.00) when one exists, otherwise to *Not paid*; so the test database starts as **Fixed 150.00**.
No position rule exists yet (a fresh `seed_demo_payroll` adds the rule "Service Engineer, 200.00 per hour"; an existing database does not
get it, add it in G5). Use a month with no finalized run (create a new December or January run); give overtime hours through
Attendance inputs → month → the person.

| # | Steps | Expected |
|---|---|---|
| G1 | Settings → Overtime | Method "Fixed amount per hour" selected, amount 150.00; "Different for some positions" is empty ("No position has its own rate.") |
| G2 | Inputs: give Sohel Rana (`service.engineer`, E00016, basic 48,000) 10 overtime hours, Shirin Akter (E00031) 10 hours. Calculate the run. Open Sohel's line | Overtime line 1,500.00, basis "10 hours x 150.00 (Fixed 150.00 / h)". Shirin's line the same 1,500.00 |
| G3 | Settings → Overtime → choose "From the basic salary", multiplier 2, hours 208 | The example reads "basic BDT 30,000.00, BDT 30,000.00 / 208 x 2.00 = BDT 288.46 per hour". Save: "Overtime method saved". The run shows "Out of date" |
| G4 | Recalculate. Open Sohel's line | Rate 48,000 ÷ 208 × 2 = 461.54 an hour; 10 hours = 4,615.40; basis "10 hours x 461.54 (2.00 x basic / 208 h)". The old figures stayed until the recalculation |
| G5 | Add the rule: job title "Service Engineer" (pick from the list), paid as "Amount per hour", value 200. Recalculate | Sohel (job title Service Engineer): 2,000.00, basis "10 hours x 200.00 (Position: Service Engineer, Fixed 200.00 / h)". Shirin stays on the company method (basic ÷ 208 × 2 × 10). The title matches in any letter case |
| G6 | Change the rule to a multiplier 3 (remove it and add it again with "Multiplier of the basic rate" 3). Recalculate | Sohel: 48,000 ÷ 208 × 3 = 692.31 an hour; 10 hours = 6,923.10 |
| G7 | Open Sohel's Pay tab → set a new salary with an override on "Overtime" of 175, a second person approves it (`shamsul`). Recalculate | Sohel: 1,750.00, basis "10 hours x 175.00 (Personal rate 175.00 / h)": the personal rate beats the position rule |
| G8 | Set the method to "Not paid" and save. Recalculate | No overtime line for anybody. Sohel's line carries the warning "Overtime hours were recorded, but the company does not pay overtime". The rule is shown greyed with "Overtime is not paid, so these rules and personal rates are ignored." |
| G9 | Add a second rule for "service engineer" (small letters) | Refused: there is already a rule for this job title |
| G10 | Multiplier 0.99 or 5.01, hours 99 or 301, a negative amount | Each refused with a message on the field |
| G11 | As `shamsul`, finalize the run. Then change the method to Fixed again | The finalized run and its payslips do not change |
| G12 | Sign in as `admin`, `hr.head` and `service.engineer` and open /payroll/settings | "Page not found" for all three; the API refuses them too |
| G13 | As `shamsul` open Administration → Audit log, filter on Payroll | Entries "payroll_settings.update" and "overtime_rule.*" at security level; the amounts and multipliers show as hidden |
| G14 | Android, as `accounts`: Me → Payroll → Overtime | The method, its rule in words and the positions are shown; nothing can be edited ("Change the method and the rules on the web."). A payslip item shows the same basis line as on the web |

## Known limits (not bugs)

- Payslips use a plain built-in PDF layout (a nicer layout needs a PDF library, open question DR-17).
- No tax calculation (agreed).
- Absent days and overtime from the Attendance module, and splitting a mid-month salary change by days,
  wait for the PO's decision.
