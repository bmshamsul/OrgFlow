# Test cases: Phase 3, Payroll

Test server: the web address in `~/Desktop/OrgFlow-test-environment.txt` (also the Android server
address). Company: Meghna Trading Ltd. Passwords are in that file; every email ends with `@meghna.test`.
Currency BDT; weekly off Friday and Saturday.

## Who can do what

| Account | Person | Payroll rights | Can | Cannot |
|---|---|---|---|---|
| `payroll` | Ruma Begum, Payroll Officer (HO) | everything in Payroll | set up components and structures, change salaries, enter inputs, import, calculate, finalize, publish, reports | change Leave, HR or user settings |
| `hr.head` | Arif Hossain, Head of HR | Payroll Officer + HR Manager | everything `payroll` can | nothing extra in payroll |
| `ctg.sales`, `syl.sales`, `ho.sales`, `ctg.ops`, `syl.ops` | staff | own payslips only | see and download their own published payslips | see anyone's salary, see runs, see other payslips |
| `ctg.manager`, `syl.manager`, `sales.head` | managers | none | nothing in Payroll (no Payroll menu) | see salaries or payslips of their team |
| `md`, `chairman` | top management | none (by design) | nothing in Payroll | see salaries (payroll data is given only by a payroll access level) |
| `admin` | Administrator | none | switch the Payroll module on/off, manage users | see any salary, run or payslip |

## A. Set-up (sign in as `payroll`)

| # | Steps | Expected |
|---|---|---|
| A1 | Payroll → Settings → Components | 7 components: House rent (50% of basic), Medical allowance (1500), Conveyance (1000), Overtime (150 per hour), Provident fund (10% of basic, deduction), Unpaid leave (per unpaid day, deduction), Absence (per absent day, deduction). Basic salary is set per employee on the Pay tab |
| A2 | Add component "Mobile allowance", earning, fixed 500 | Saved; appears in the list |
| A3 | Try to change "Unpaid leave" to an earning | Refused: per-unpaid-day components must be deductions |
| A4 | Settings → Structures → open the structure, add "Mobile allowance" | Saved; the line shows 500 |
| A5 | People → open Shirin Akter → Pay tab | Salary history with basic and structure; "Change salary" with a start date |
| A6 | Change Shirin's basic from the 1st of next month | New row with the new start date; the old row ends the day before |

## B. Monthly run (sign in as `payroll`)

| # | Steps | Expected |
|---|---|---|
| B1 | Payroll → Runs → create December 2026 → Calculate | Status "Calculated"; one line per employee with gross, deductions, net |
| B2 | Open Shirin's line | Breakdown: Basic, House rent = 50% of basic, Medical allowance 1500, Conveyance 1000, Mobile allowance 500, Provident fund = 10% of basic; net = earnings − deductions |
| B3 | Attendance inputs → December → give Shirin 1 unpaid day (manual) | Saved with a "Manual" badge; the run shows "Out of date" |
| B4 | Recalculate, open Shirin's line | "Unpaid leave" deduction = basic ÷ working days of December, rounded to 2 decimals |
| B5 | Add an adjustment for Shirin: bonus 3000, note "Year-end" | Line shows the bonus after recalculating; the note says the employee will see it |
| B6 | A person with approved unpaid leave in December (from the Leave module) | Their unpaid days appear with a "Leave" source; a manual entry for the same person overrides it and the grid says so |
| B7 | Finalize the run | Asks for confirmation; status "Finalized"; no more edits, adjustments or inputs for December |
| B8 | Change a component amount after finalizing, open the finalized run again | Numbers unchanged (the finalized run keeps what it used) |
| B9 | Publish payslips | Progress, then "Published"; staff get a notification "Your payslip for December 2026 is ready" (no amount in it) |

## C. Imports (sign in as `payroll`)

Prepare `inputs.csv` with a header row `code,unpaid,absent` and three rows: two valid employee codes
(see People) and one with the code `NOPE`.

| # | Steps | Expected |
|---|---|---|
| C1 | Payroll → Imports → upload `inputs.csv` for January 2027, type Attendance | Column mapping screen |
| C2 | Map code → Employee code, unpaid → Unpaid days, absent → Absent days; save as template "Monthly CSV" | Preview: 2 valid rows, 1 error "Employee not found" on row 4 |
| C3 | Commit | 2 rows imported; history lists the batch with counts; the input grid shows "Import" badges |
| C4 | Upload the same file again with the template | Mapping filled automatically |
| C5 | Upload an Excel file (.xlsx) with the same columns | Same preview as CSV |
| C6 | Put `1,5` in a number cell | Row error "Use a point for decimals" (`1,500` is read as one thousand five hundred) |

## D. Employees (sign in as `ctg.sales`, web and phone)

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
| E1 | `ctg.manager` | Open a team member's profile | No Pay tab, no salary |
| E2 | `md` | Look for Payroll | No Payroll menu (payroll access is given only through a payroll access level) |
| E3 | `admin` | Modules → Payroll; then try the Payroll pages | Can switch the module; sees no runs, salaries or payslips |
| E4 | `admin` | Audit log, filter Payroll | Entries show "changed" with amounts hidden |
| E5 | `payroll` | Change your own salary (Ruma Begum) | Allowed for now, recorded in the audit log as a security entry (open question for the PO) |

## F. Reports (sign in as `payroll`)

| # | Steps | Expected |
|---|---|---|
| F1 | Payroll → Reports → December 2026 | Totals by department and branch; component totals |
| F2 | Month over month | December vs November with change in % |
| F3 | Download CSV | Opens in Excel; no cell starts with `=` formulas |

## Known limits (not bugs)

- Payslips use a plain built-in PDF layout (a nicer layout needs a PDF library, open question DR-17).
- No tax calculation (agreed).
- Absent days and overtime from the Attendance module, and splitting a mid-month salary change by days,
  wait for the PO's decision.
