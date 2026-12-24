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
| `owner` | Owner (no employee record) | everything, as the Owner level holds every permission | everything `accounts` can | see "My payslips" (no employee record) |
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
| B7 | Finalize the run as `owner` (the Owner; `accounts` calculated it, so she cannot finalize it: "A second person must do this step.") | Asks for confirmation; status "Finalized"; no more edits, adjustments or inputs for December |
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
| E6 | `owner` (Owner) | Open Payroll, Runs, Reports | Everything is offered (the Owner holds every permission); there is no "My payslips" because the Owner has no employee record |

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
| G7 | Open Sohel's Pay tab → set a new salary with an override on "Overtime" of 175, a second person approves it (`owner`). Recalculate | Sohel: 1,750.00, basis "10 hours x 175.00 (Personal rate 175.00 / h)": the personal rate beats the position rule |
| G8 | Set the method to "Not paid" and save. Recalculate | No overtime line for anybody. Sohel's line carries the warning "Overtime hours were recorded, but the company does not pay overtime". The rule is shown greyed with "Overtime is not paid, so these rules and personal rates are ignored." |
| G9 | Add a second rule for "service engineer" (small letters) | Refused: there is already a rule for this job title |
| G10 | Multiplier 0.99 or 5.01, hours 99 or 301, a negative amount | Each refused with a message on the field |
| G11 | As `owner`, finalize the run. Then change the method to Fixed again | The finalized run and its payslips do not change |
| G12 | Sign in as `admin`, `hr.head` and `service.engineer` and open /payroll/settings | "Page not found" for all three; the API refuses them too |
| G13 | As `owner` open Administration → Audit log, filter on Payroll | Entries "payroll_settings.update" and "overtime_rule.*" at security level; the amounts and multipliers show as hidden |
| G14 | Android, as `accounts`: Me → Payroll → Overtime | The method, its rule in words and the positions are shown; nothing can be edited ("Change the method and the rules on the web."). A payslip item shows the same basis line as on the web |

## H. Statutory items: income tax, provident fund, gratuity, bonuses (PO decision 2026-12-24, delivery A; sign in as `accounts` unless stated, web)

Everything here is configured by HR in Settings → Payroll settings and **nothing is switched on by default**. The starting values are common
Bangladesh figures and are all **to confirm** with the company's accountant (the screens say so). Formulas, as the system works them:

- **Yearly tax** = slab tax on the projected yearly taxable income, minus the rebate, but at least the minimum tax when any tax is due.
  Rebate = rebate % × the declared investment, at most (limit % × taxable income) and at most the limit amount, never more than the slab tax.
- **Projected yearly taxable** = taxable income already paid this tax year (finalized runs) + this month's taxable pay + (this month's full-month
  rate × the months left after this one) + one-off taxable pay of this month (overtime, taxable bonuses, adjustments) + other income declared.
- **Tax this month** = (yearly tax − tax withheld so far − tax paid elsewhere) ÷ months left (this month included, to the end of the tax year or
  the leaving month), never below zero. The "Income tax" deduction shows this arithmetic as its basis.
- **Provident fund**: employee part (percent of basic or fixed) is a deduction; the company part is **information only** (not in gross, net or
  deductions); both start after the waiting months of service; the company part vests by the schedule (years of service → %).
- **Gratuity** = months of basic per completed year × completed years × current basic, once the minimum service is reached. Shown only, never paid.
- **Bonus** = percent of basic, percent of gross pay (before adjustments) or fixed; eligible after N whole months of service; with pro rata the
  amount × (months of service in the last 12 months ÷ 12).

**Set-up for the test database (`orgflow_zoje`).** Run the migration `payroll.0006`, then once:
`cd backend && ORGFLOW_ENV=development uv run python manage.py payroll_statutory_defaults --mark-earnings-taxable`. It adds an inactive tax year
"2026-27" (Jul 2026 to Jun 2027, slabs 350,000 at 0%, then 5%, 10%, 15%, 20%, 25%; minimum tax 5,000; rebate 15% of investment, at most 3% of
taxable income), an inactive "Eid-ul-Fitr bonus" (100% of basic, after 3 months, pro rata) and marks the earning components taxable. Income tax,
the provident fund and gratuity stay **off**. The demo structure also has a "Provident fund" 10% deduction **component**: remove it from the
structure before testing H5 so the fund is not deducted twice. Use a month with no finalized run.

| # | Steps | Expected |
|---|---|---|
| H1 | Settings → Income tax | A notice says the values are to confirm. The switch "Withhold income tax from salaries" is off. The tax year 2026-27 is listed as inactive |
| H2 | Open the tax year, set slabs to two bands: up to 350,000 at 0%, "and above" at 6%; minimum tax 0; rebate 0; make it active; Save. Open it again and read the example | The example reads "Yearly taxable BDT 600,000.00 → tax BDT 15,000.00 → monthly BDT 1,250.00". Change the example income to 350,000: tax 0.00; to 350,001: 0.06 |
| H3 | Add a second tax year with dates that overlap the active one and make it active | Refused: only one tax year can be active at a time. Make the second one inactive and it saves. A start date that is not the first of a month, or an end date that is not the last day of a month, is refused with a message on the field |
| H4 | Switch "Withhold income tax from salaries" on. Open the December run (or the newest month with no final run), Recalculate. Open Sohel Rana's line (`service.engineer`, E00016) | The run says "Out of date" after the switch. The line has an "Income tax" deduction. Its basis reads "Tax year 2026-27: projected yearly taxable X → tax Y / N months". Check: X = taxable pay of the month × N (no earlier finalized month), Y = (X − 350,000) × 6%, the deduction = Y ÷ N rounded to 2 decimals. Net = gross − all deductions |
| H5 | Mark one component not taxable (Components → edit → untick Taxable) and Recalculate | X falls by that component's monthly amount × N; the tax falls accordingly. The basic salary is always taxable |
| H6 | In the tax year add an exempt part: House rent, yearly amount 120,000. Recalculate | Taxable pay falls by the exempt part (the smaller of the house rent paid, 120,000 ÷ 12 = 10,000 and any percent limit you set); the tax falls |
| H7 | Open Sohel's Pay tab. In "Tax declaration" choose 2026-27, investment 100,000, other income 50,000, tax already paid elsewhere 2,000, Save. Recalculate | "Declaration saved". The tax basis now includes the other income in X, the rebate lowers the yearly tax (15% of 100,000, at most 3% of taxable income, at most the slab tax) and "already paid 2,000.00" appears in the basis. The declaration form is not offered to `hr.head` (no settings right) |
| H8 | As `owner` finalize the run (the person who calculated it cannot). Create and calculate the next month | The next month's basis counts the finalized month: its taxable pay is added to X and the tax already withheld is subtracted before dividing by the months left. A new joiner (no earlier months) is taxed only on what they earn in the year |
| H9 | Make the tax year inactive and Recalculate | No "Income tax" line for anyone; the line warns "No active tax year covers this month". A finalized run and its payslips never change when settings change |
| H10 | Settings → Provident fund. Switch it on: employee 10% of basic, company fixed 2,500, joins after 12 months, vesting 3 years → 50%, 5 years → 75%. Save, Recalculate | A person with 12 or more months of service has "Provident fund (employee)" (10% of basic) as a deduction and, on the payslip page and the PDF under "Employer contributions (not paid out)", "Provident fund (company)" 2,500.00 with the vested percent. Gross, net and total deductions do **not** include the company part. A person with fewer months has neither line |
| H11 | Finalize, publish, then sign in as that person and open My payslips; sign in as `accounts` and open the person's Pay tab | "Provident fund balance" shows the person's contributions, the company's, the balance, the vested percent of the company part and "Yours today" (their own part plus the vested company part). A colleague sees no balance for this person; `finance` gets "not found" |
| H12 | Settings → Gratuity. Switch on, 1 month of basic per year, minimum 5 years. Open the accrual list | Each person shows completed years of service. With 5 or more years: amount = years × current basic × 1; with 4 years 11 months: "Eligible on <date>", amount 0.00. A person with no joining date shows "No joining date". The Pay tab of an employee shows the same figures |
| H13 | Settings → Bonuses. Edit "Eid-ul-Fitr bonus": active, 100% of basic, eligible after 3 months, pro rata, taxable. Open an open run: the card "Bonuses in this run" lists it. Tick it and Calculate | Each person with 3 or more months of service has a "Eid-ul-Fitr bonus" earning line: 100% of basic × (months of service in the last 12 ÷ 12), basis "100% of basic 48,000.00 x 12/12 months" for a full year. Gross rises by the bonus. A person with under 3 months gets none. Untick it and Calculate again: the lines go. The choice is kept when you calculate again |
| H14 | Change the bonus to "Percent of gross pay" 10, then to fixed 5,000 without pro rata; Calculate each time | 10% of gross pay before adjustments; then exactly 5,000.00 for everyone eligible. A taxable bonus raises that month's income tax (it counts once, not twelve times); an untaxable bonus does not |
| H15 | Try to delete the bonus type after a run used it; try to delete a tax year that has declarations | Both refused with a message to make them inactive instead |
| H16 | Add a component with code INCOME_TAX, PF_EMP, PF_CO or BONUS | Refused: the code is reserved |
| H17 | Sign in as `admin`, `hr.head`, `finance` and `service.engineer`; open /payroll/settings (tabs Income tax, Provident fund, Gratuity, Bonuses) and call the same pages | "Page not found" for all four; the API answers 403/404. Only `accounts` and `owner` see the tabs |
| H18 | As `owner` open Administration → Audit log, filter on Payroll | Entries payroll_statutory.update, tax_year.*, bonus_type.*, tax_declaration.save and payroll_run.bonuses at security level; rates, slabs, limits, amounts and notes show as hidden |
| H19 | Android, as `accounts`: Me → Payroll → "Tax, provident fund and bonuses". Open a payslip with a company fund part | The tax years, the fund settings, gratuity and bonus types are shown read only ("Change these on the web."). The payslip has a section "Employer contributions (not paid out)" apart from earnings and deductions; the Income tax and bonus lines show with their basis |
| H20 | Company overview (Reports) as `owner` | Payroll cost totals only; no individual tax, fund or bonus amount appears |

**After the PO confirms the real values**, edit them in Settings; nothing else changes. A tax year, bonus type or fund setting changed while a run is
open marks the run "Out of date" until it is calculated again.

## I. Salary payment files: banks, bKash, Nagad, Rocket (PO decision 2026-12-24, delivery B; sign in as `accounts` unless stated, web)

Nothing about any bank is built in. HR or payroll sets up the banks and wallet providers, the **layouts** (how the file is written) and each
person's **payment method**; a finalized run is then turned into the file to upload. The example layouts are marked "Example, check with your
bank" and are starting points only.

How it works:

- **Payment method** (per person, history kept): bank account (bank, branch, routing number, account holder, account number), mobile wallet
  (provider, Bangladesh mobile number, holder), cash or cheque. A change is **asked for** by someone with the salary right and **approved by a
  second person** who holds `payroll.salary.approve` (only `owner` in the demo); nobody changes or approves their own. Lists show the last four
  characters (`****1111`); the whole number is shown only to holders of the salary manage right for that person, and is written to the file.
- **Which method counts**: the one in force on the **last day of the run's month**, so a method that starts later never changes a past month and
  a file made again gives the same result.
- **Who is left out**: no payment method, paid by cash or cheque, paid by another kind of method or bank than the layout covers, or nothing to pay.
  They are listed with the reason in the summary; the file holds only the others.
- Only a **finalized** run can be exported. Each file is kept, listed under "Earlier files" and can be downloaded again. The audit entry (security
  level) holds who, run, layout, counts and total, never an account number.

**Set-up for an existing test database (`orgflow_zoje`).** After migrating (`payroll.0007`), once:
`cd backend && ORGFLOW_ENV=development uv run python manage.py payroll_payment_file_examples` (adds the four example layouts) and
`manage.py seed_demo_access_levels --prefix payroll.payment_file.` (gives the Payroll Officer level the export right; `owner` has it already).
`manage.py seed_demo_payroll` on a database that already has payroll data only adds the demo payment methods (accounts `0000-DEMO-nnnn`, wallets
`+880170000nnnn`, all fake) and the examples. Use a month whose run is **finalized** (finalize it as `owner` first).

| # | Steps | Expected |
|---|---|---|
| I1 | Settings → Banks and wallets | The demo banks and the providers bKash, Nagad, Rocket and Upay are listed. Add a bank "Test Bank" with routing number 123456789: it appears. Adding "test bank" again is refused (a bank or provider with this name exists). A routing number with letters is refused. A wallet provider has no routing number field |
| I2 | Settings → Payment files → "Add the example layouts" (skip if the four exist) | Four layouts marked "Example, check with your bank": generic bank CSV, bKash bulk CSV, Nagad bulk CSV, fixed-width bank file. A second click adds none |
| I3 | Open "Example: generic bKash bulk CSV" | The preview shows three lines from fictional people: `Wallet number,Amount,Reference` and rows such as `01700000001,45250.50,Salary 2031-02`. Nothing real appears in the preview |
| I4 | Copy the bank CSV layout (Copy), name it "My bank", add a column "Routing number", move it to the first place, remove "Account name", set the file type to Fixed width | In fixed width each column asks for a width (a column without one is refused with a message on it). The preview follows every change. Save: "Layout added" |
| I5 | Set a column width of 3 for "Employee name" in a fixed-width layout and save; then make a payment file with it (I9) | The layout saves. The file is **not** made: the page lists each person whose name does not fit ("Is 14 characters; the column holds 3."). Nothing is cut or changed silently |
| I6 | In a layout type {nope} in "Lines before the data" and Save | Refused: "{nope} is not known here" with the allowed placeholders ({company}, {run_period}, {date}, {count}, {total}, {debit_account}, {currency}) |
| I7 | Open Sohel Rana's Pay tab (`service.engineer`, E00016) → Payment method | A bank account with `****` and four characters; the routing number whole. `accounts` (salary manage) sees the whole account number; a viewer with only the salary view right sees the note "You see only the last four characters." |
| I8 | As `accounts` choose "Change payment method" on Sohel: Mobile wallet, provider bKash, number `01712345678`, reason "New wallet", Send for approval. Then try to ask again | "Sent for approval". The card says a change is waiting and the button is disabled. Nothing changed yet. The number `12345` is refused (Bangladesh mobile number such as 01712345678). `accounts` cannot approve it. Sign in as `owner`: Payroll → Salary changes shows "Payment method changes" with Approve, Reject, Withdraw. Approve: Sohel's card now shows the wallet `****5678` and the old bank account under "Earlier methods" with an end date. Rejecting needs a note |
| I9 | Open a **finalized** run as `accounts`: section "Payment files". Choose "Example: generic bKash bulk CSV", Make file | A summary: how many people are in the file and the total, and "Left out of this file" with names and reasons (people paid by bank are "Paid by a different kind of method than this layout"; cash: "Paid by cash or cheque"; none recorded: "No payment method recorded"). Download saves `payment-<month>-….csv`. First line `Wallet number,Amount,Reference`; every following line `01…,<net>,Salary <month>`, net with two decimals and no thousands mark |
| I10 | Choose the bank CSV layout and make a file | Only people with a bank account are in the file; their account numbers are whole in the file. The total equals the sum of those people's net pay on the Pay lines tab |
| I11 | Make the same file twice; look at "Earlier files" | Two entries with time, layout, people and total; each downloads the same content again |
| I12 | Open a run that is **not** finalized | No "Payment files" section. The API answers "Finalize the payroll run before making a payment file" (409) |
| I13 | Sohel's wallet was approved with a start date after the run's month (or approve a bank change starting next month) and make the file for that older month | The file still uses the method in force on the last day of that month, not the new one |
| I14 | A layout filtered to one bank ("Only people paid through") | Only people of that bank are in the file; people of the other bank are left out as "Paid through a bank or provider this layout does not include" |
| I15 | A name that starts with `=` (edit an employee's name for the test) in a CSV layout | The file shows it with a leading apostrophe so a spreadsheet cannot run it as a formula; account and wallet numbers are never changed |
| I16 | Sign in as `finance`, `hr.head`, `service.engineer`, `admin` and open the same run and /payroll/settings | None sees Payment files or the Banks and wallets and Payment files tabs ("Page not found"); the API answers 403/404. `hr.head` has no payroll right. `admin` never sees pay data. The export right belongs to the Payroll Officer level and `owner` only |
| I17 | As `owner` open Administration → Audit log, filter on Payroll | `payment_file.export` (security level, with period, layout, count, excluded count and total; no account numbers), `payment_method_change.*` and `payment_layout.*` entries. Account and wallet numbers show nowhere, not even hidden in the log |
| I18 | Android, as `service.engineer` (or any person with a method): Me → Payroll → My payslips | A card "How you are paid" with the kind, bank or provider and the number as `****1111` or `+880…` last four, and the line that only the last four characters are shown. A person with none sees "No payment method is recorded for you yet." |
| I19 | Android, as `accounts`: Me → Payroll → Payroll runs → a finalized run | Section "Payment files" lists the files already made (people, total, layout, date, how many were left out) with "Share file": the system share sheet opens with the CSV. Making a file and editing layouts are done on the web. Without the export right the section is absent |
| I20 | Company overview and reports as `owner` | Unchanged: payment files add no figures there |

**Assumptions to confirm with the PO** (also in the delivery note): an approver sees the last four characters of a new number (the full number
is for holders of the salary manage right); routing numbers are shown whole; one payment method is in force at a time (no split pay); the file is
made on demand and kept, no "paid" marking; a layout never calls a bank by name, so the examples are generic.

## J. Attendance effects on pay (PO decisions 2026-12-24 10:05, 10:23, 20:21, delivery 2; sign in as `accounts` unless stated, web; phone for J14)

Everything is **off** until payroll turns it on (Settings → **Attendance effects**). **One day's pay** is the basic or the gross salary divided by the days
of the month, the working days of the month or a fixed number (for example 30 or 26), rounded half up to two decimals; every rule uses it.
Gross for this purpose = basic plus the fixed and percent-of-basic allowances before pro rata (not overtime, bonuses or per-day lines).

| Rule | Formula |
|---|---|
| Lates, every N | after the free lates, (lates carried in + lates) / N whole groups, each group = one day's pay; the rest is carried to next month or dropped |
| Lates, per late | (lates - free lates) x the amount |
| Half days | half days x (one day's pay / 2, rounded) |
| Unapproved absence | days x one day's pay |

Example: basic 30,000, 26 days: one day = 1,153.85. Four lates, 3 = 1 day: one day = 1,153.85, one late carried. Taking lates from **leave** first is
**not built** (Payroll never reads or changes Leave); the settings page says so.

**Set-up for an existing test database (`orgflow_zoje`).** After migrating (`payroll.0008`) nothing else is needed. The counts come from Attendance
(`late_count`, `half_days`, `absent_unapproved_days`) or are typed or imported (new columns "Half days" and "Unapproved absence days"). Use a month
that is not finalized (or start a new one). Dhaka basic salaries: `service.engineer` Sohel Rana (E00016) is the example person.

| # | Steps | Expected |
|---|---|---|
| J1 | Settings → Attendance effects, nothing changed | Late: "No effect on pay"; half days, absence and both options off; Save is disabled; the leave note says "Not built" |
| J2 | Choose "Every few lates cost one day's pay", lates that make one day 3, leftovers carry; day: Basic, a fixed number of days 26; example fields salary 30000, lates 4 | The example reads "BDT 30,000.00, 26 days: one day = BDT 1,153.85. 4 lates, 3 = 1 day: BDT 1,153.85, 1 carried to next month." Save: "Saved. Open payroll runs need to be calculated again." |
| J3 | Payroll inputs for the month: type 4 in "Times late" for Sohel (manual). Start or recalculate the run | His pay lines show **Late arrival** = one day's pay with the text "Late: 4 times, 1 day's pay (3 lates = 1 day) x ..., 1 carried on". With the rule off the same run has no such line |
| J4 | Free lates 2 with the same 4 lates (every 3) | 2 counted: nothing charged, 2 carried. With 5 lates: 3 counted = one day |
| J5 | A fixed amount per late (50.00), free lates 2, 5 lates | Late arrival 150.00, "Late: 5 times, 2 free, 3 x 50.00" |
| J6 | Finalize the month (as `owner`), then run the **next** month with 2 lates for Sohel (rule: every 3, carry) | The next month's line reads "... 1 carried in" and charges one day (1 carried + 2 = 3). If the earlier month is not finalized nothing is carried. With "Drop them" nothing is carried |
| J7 | Turn on "A half day costs half of one day's pay"; enter 2 half days | "Half days: 2 x <half a day> (half of <one day>)" |
| J8 | Turn on unapproved absence; enter 1 unapproved absence day. If a salary component of kind "per absent day" exists and the person also has absent days | One day's pay is charged as **Unapproved absence**; the component is not charged; the line carries the warning that the rule replaced it (payslip warnings list) |
| J9 | Turn on "Count the provident fund on the basic left after absence and half-day charges" (the provident fund must be on and the person eligible) | The fund line reads "10% of basic <basic less the charges>" and is smaller by 10% of the absence and half-day charges. Late charges do not reduce it |
| J10 | Turn on "Take unapproved absence days off the years of service for gratuity", finalize a month with 3 unapproved absence days for a person near an anniversary; open Settings → Gratuity or the person's gratuity | Service is shorter by those days, day by day (the eligible-on date moves later by the same number of days). The days come from finalized runs only |
| J11 | The Attendance module's counts (people who really came late): Payroll → Inputs shows them as "OrgFlow modules"; type a different number as manual | Manual wins and the override is shown, as for every input |
| J12 | Import: download the sample file | It has the columns "Half days" and "Unapproved absence days"; import values and see them as "Import" |
| J13 | Change any rule after a run was calculated; look at the run | The run says it is out of date; its figures are unchanged until Calculate again. A finalized run never changes |
| J14 | Android, `accounts`: Me → Payroll → Attendance effects | Read only: one day's pay, the late rule, half days, absence, provident fund and gratuity options, the same example sentence, "Change these rules on the web." |
| J15 | `finance`, `hr.head`, `service.engineer` open /payroll/settings and the API `payroll/settings/attendance-effects` | No tab, "Page not found"; the API answers 403. `owner` has the right; `admin` never sees it |
| J16 | Audit log (as `owner`), filter on Payroll | `payroll_attendance_effects.update` (security level) names the fields that changed; counts and amounts do not appear in the entry |
| J17 | New bonus type (Settings → Bonuses → Add) | "Counts as taxable income" starts **unticked** (PO 2026-12-24 20:21); tick it when the bonus is taxable. Bonus types created before this change keep their saved choice |

**Assumptions to confirm with the PO**: "gross" for the day's pay excludes per-day lines, overtime and bonuses; a part-month person's day is the same
figure (never scaled); the provident-fund option affects only percent-of-basic contributions; `policy_absent_days` (a day lost to a very late arrival
and an early leave together) is not charged by any rule here; lates carried to next month are read only from the finalized run of the month before.

## Known limits (not bugs)

- Payslips use a plain built-in PDF layout (a nicer layout needs a PDF library, open question DR-17).
- Income tax, provident fund, gratuity and bonuses are HR-configured and off by default (section H); gratuity is shown, not paid out
  (the payout comes with final settlement), the fund has no withdrawal, and the confirmation date is not used (the joining date is).
- Absent days and overtime from the Attendance module, and splitting a mid-month salary change by days,
  wait for the PO's decision.
