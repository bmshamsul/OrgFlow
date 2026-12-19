# Test cases: Phase 8, Reports consolidation and release hardening, by role

Test server: https://relaxed-gelding-ideally.ngrok-free.app (also the Android server address), database `orgflow_zoje`.
Company: ZOJE (sewing machinery sales). Every email ends with `@zoje.test`; the account list is in [test-accounts.md](test-accounts.md).
Passwords are not in this repository: they are in the Product Owner's environment file.

This is the one test-case document of Phase 8. Each part of the phase adds its own section below: **Part 1 (reports hub, employee report
and department report)** and **Part 2 (hardening: what you can see of speed, access and safety)**. Every case names the screen action and, in brackets, the API route behind it. A case passes only if the
*result* matches; the route is a hint, not part of the expectation.

## Part 1: Reports hub, employee report (RPT-01) and department report (RPT-10)

### What exists

- **Reports hub** (web: Reports in the menu; phone: Me > Reports). It lists the reports of the modules that are on, limited to the ones
  the person's access level includes (`GET /reports`). Reports stay in their own modules; the hub only lists them and opens them.
  The Administrator holds no business permission, so the hub is empty for `admin@`.
- **Employee report** (permission `people.report.view`, scope-limited): headcount, joiners and leavers, grouped by department, branch, job
  title and (while HR is on and the person also holds `hr.profile.view` for everyone counted) employment type, with filters and a CSV (`GET /reports/employees`, `/reports/employees/export`).
- **Department report** (permission `organization.report.view`, scope-limited): one department and its sub-departments, one section for each
  module that is on (People, Leave, Attendance, Expenses and budget, Requisitions, Tasks, Projects; the budget figures only while Finance's Budgets feature is on and the department is in the person's own reach) and, **only for a person who also holds
  `payroll.report.view`**, a Payroll section. Totals only: no person is listed (`GET /reports/departments`, `/reports/departments/{id}`,
  `.../export`). The month defaults to the current one in the organization's time zone.

Rules the cases check:

1. A report appears only while its module **and** feature are on and the permission is held in any scope.
2. The department report shows a section only for a module that is on. A section never names a person.
3. Payroll figures are visible only with `payroll.report.view`, and only for the people that permission reaches. (The Payroll section is limited by that permission's reach, the other sections by the `organization.report.view` reach, so for a branch viewer the People and Payroll figures can cover different people.)
4. The Employment type grouping and filter need `hr.profile.view` for every person counted, as well as the report permission (and `hr.private.view` when the field is private). `chairman@` holds no HR permission, so use `hr.head@` for them.
5. Budget figures in the department report need Finance's Budgets feature on and the department inside the viewer's own reach Each budget counts only when its own department is in that reach: an access target without sub-departments hides the budgets of the departments below, and a branch scope reaches people, not a department's budget.
6. Everything is limited to the people the person's own report permission reaches. A department outside that reach is "not found".
7. A CSV never opens as a formula in a spreadsheet (a cell starting with `=`, `+`, `-` or `@` is written with a leading `'`).

### Setup on an existing demo database

A fresh `seed_demo_company` already has the two new permissions in the access levels. On a demo database made before them the person who runs
the test server does these steps once, in this order, in `/Users/shamsul/Developments/OrgFlow/backend`:

```
cd /Users/shamsul/Developments/OrgFlow/backend
export ORGFLOW_ENV=development ORGFLOW_DB_NAME=orgflow_zoje
export ORGFLOW_SECRET_KEY="$(cat ~/.cache/orgflow/testenv/secret_key)" ORGFLOW_FILES_DIR=~/.cache/orgflow/testenv/files

# 1. Migrate (registers organization.report.view and people.report.view)
ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py migrate

# 2. Access levels: one run per new permission group (adds missing grants; never touches admin@)
for prefix in organization.report. people.report.; do
  ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py seed_demo_access_levels --prefix "$prefix"
done
```

Step 2 prints `Added N grants and M level assignments.` the first time and `Added 0 grants and 0 level assignments.` when run again. Then
restart the API and rebuild the web app (the phone needs the new APK). Sign out and in once on every account you test, so the menu reloads.

For the Payroll and Leave sections, sign in as `admin@zoje.test`, open Administration > Modules and make sure **Leave**, **Attendance**,
**Finance**, **Requisitions**, **Tasks**, **Projects** and **Payroll** are on, and that Payroll has a calculated run for the month you test
(Payroll > Runs, as `accounts@` or `shamsul@`; the run covers the 27 Bangladesh people, the 7 China Head Office people have no salary). A module you leave off simply has no section: that is also a case below.

### Who is who

The demo company has 34 people: China Head Office 7, Dhaka Office 22, Chittagong Sales Office 5. Departments: Management (the top one;
Sales, Technical Service, Spare Parts & Warehouse, Finance & Accounts, HR & Admin and IT are its sub-departments), headcount Management 4,
Sales 12, Technical Service 6, Spare Parts & Warehouse 3, Finance & Accounts 5, HR & Admin 3, IT 1.

| Account | Level | Reports reach |
|---|---|---|
| `admin@` | Administrator | none (not a data viewer) |
| `shamsul@` | Owner | every report; the Department report for every department, with the Payroll section |
| `chairman@` | Management | Employee report and Department report, whole company |
| `md@` | Management, Line Manager | the same, whole company |
| `hr.head@` | HR Manager, Department Head (HR & Admin), Line Manager | Employee report: whole company. Department report: HR & Admin only. No Payroll section (the payroll report right sits with `accounts@` and the Owner) |
| `intl.sales@` | Department Head (Sales), Line Manager | Employee report and Department report: Sales (China, Dhaka and Chittagong). No Payroll section |
| `country.manager@` | Branch Manager (Dhaka), Line Manager | Employee report and Department report: the people of the Dhaka Office |
| `ctg.manager@` | Branch Manager (Chittagong), Line Manager | Employee report and Department report: the people of the Chittagong Sales Office |
| `accounts@` | Payroll Officer | no Employee or Department report; sees the Payroll reports in the hub |
| `finance@` | Finance Officer, Line Manager | no Employee or Department report; sees Expenses and budgets and Quotations and invoices in the hub |
| `hr.officer@` | HR Officer | no Employee or Department report; sees the Attendance report in the hub |
| `sales.head@` | Sales Manager, Line Manager | no Employee or Department report (the Sales Manager level holds Sales rights only) |
| `dhaka.sales@` | Sales Executive | none |
| `store@` | Employee only | none |

### A. Administrator (`admin@`)

| # | Steps | Expected result |
|---|---|---|
| A1 | Sign in on the web. Look at the menu. | No **Reports** entry. |
| A2 | Type `/reports` in the address bar. | The Reports page opens with "No reports for you yet". (`GET /reports` answers an empty list.) |
| A3 | Type `/reports/employees`, then `/reports/departments`. | "Page not found" both times. (The API answers 403 to `GET /reports/employees` and `GET /reports/departments`.) |
| A4 | On the phone open Me. | No **Reports** section. |

### B. Management: `chairman@` (and `md@`)

| # | Steps | Expected result |
|---|---|---|
| B1 | Open **Reports**. | Cards grouped by module. **People: Employees**, **Organization: Department report** are there. The other cards are the modules that are on and whose report permission this account holds (the Management level holds Leave, Attendance, Requisitions, Tasks, Projects, Finance and Sales reports). No **Payroll** card. |
| B2 | Type `leave` in the search box. | Only reports whose title, text or module mention it remain. Clear the box and type `zzzz`: "No report matches your search". |
| B3 | Open **Employees**. | Headcount, Joiners and Leavers totals; a table grouped by Department. The Headcount total is 34 and equals the number of active people on the People page; the rows read Management 4, Sales 12, Technical Service 6, Spare Parts & Warehouse 3, Finance & Accounts 5, HR & Admin 3, IT 1. |
| B4 | Choose **Branch**, then **Job title**. (**Employment type** is not offered to `chairman@`, who holds no HR permission; B4a below covers it.) | The table changes each time (Branch: China Head Office 7, Dhaka Office 22, Chittagong Sales Office 5); each table's Headcount column adds up to the total. |
| B4a | Sign in as `hr.head@` (HR is on) and open **Employees**. Choose **Employment type**. | The grouping is offered and its Headcount column adds up to the total. |
| B5 | Pick the department **Sales** as a filter. | The total falls to 12 (Sales has no sub-departments). Set the Branch Dhaka Office too: it falls again, to 5. |
| B6 | Set **From** to 1 January of last year and **To** to today. Note the Joiners figure. Open the People page, sort by "recently joined" and count those who joined in that period. | The two numbers are the same (on data seeded in 2026: 4, the Chittagong people E00031 to E00034; nobody joined in the current year). |
| B7 | Make **To** earlier than **From**. | The field says the end is before the start; no table is shown for the invalid dates. |
| B8 | Press **Download CSV** with Department grouping. Open the file. | Header `Department,Headcount,Joiners,Leavers`, one row per department (7), last row `Total` (34). File name `employees-by-department.csv`. |
| B9 | (HR on) Edit an employee's job title to `=SUM(1+1)` (as `hr.head@`, for example Lima Khatun). Reload the report, group by Job title, download the CSV. | The row is written `'=SUM(1+1)` (leading apostrophe), so a spreadsheet shows text, not 2. Put the job title back afterwards. |
| B10 | Open **Department report**. | A department picker. Nothing is shown until one is chosen ("Choose a department to see its report."). Every active department (7) is in the list. |
| B11 | Choose **Sales**. | The title Sales, "Head: Haoran Lin", "Includes its sub-departments." only if Sales has sub-departments, and one section per module that is on. People: "People now" equals the Sales headcount of B5 (12). |
| B12 | Use the month arrows to go back one month, then forward. | The month in the heading changes and the figures reload. The forward arrow is disabled in the current month. |
| B13 | Switch **Tasks** and **Projects** off (Administration > Modules, as `admin@`; Projects first, because it needs Tasks), then reload the Sales department report. | The Tasks and Projects sections are gone. The other sections are unchanged. Switch them on again. |
| B14 | Press **Download CSV** on the department report. | File `department-YYYY-MM.csv`: first row `Department,Sales,YYYY-MM`, second row `Section,Figure,Value,Unit,Currency`, then one row per figure. |
| B15 | Look for a **Payroll** section on any department. | There is none: Management holds no payroll permission. |

### C. HR head: `hr.head@` (HR Manager, Department Head of HR & Admin, Line Manager) and the Owner for the Payroll section

| # | Steps | Expected result |
|---|---|---|
| C1 | Open **Reports**. | Employees, Department report and the Leave and Attendance reports this account holds. No Payroll card. |
| C2 | Open **Employees**. | Whole-company figures (HR Manager reaches the organization). |
| C3 | Open **Department report**. | Only **HR & Admin** in the picker, and it opens at once (one department in reach). |
| C4 | Read the sections. | People (3 now), Leave, Attendance and so on, as in B11, for HR & Admin only. **No Payroll section**: `hr.head@` holds no payroll report right. |
| C4a | Sign in as `shamsul@` (Owner) and open the **HR & Admin** department report, then **Sales**. | **A Payroll section is there** (People paid, Gross pay, Net pay, in the organization's currency) when Payroll is on and the chosen month has a calculated run; with no run it reads "No calculated payroll run for this month." People paid is 3 for HR & Admin and 10 for Sales (the 5 Dhaka and 5 Chittagong Sales people; the 2 China Sales people have no salary) |
| C5 | In Payroll > Runs (as `accounts@`) open the same month's run and add up Gross for the HR & Admin people. | The Payroll section's Gross pay (C4a) is the same figure. |
| C6 | As `chairman@` open the **IT** report and copy the id after `department=` in the address bar. As `hr.head@` open `/reports/departments?department=<that id>`. Then, in the same browser, open `/api/v1/reports/departments/<that id>`. | The page ignores the id and opens **HR & Admin** (the only department in reach); nothing about IT is shown. The second address shows a JSON answer with the code `NOT_FOUND`. |

### D. Department head: `intl.sales@`

| # | Steps | Expected result |
|---|---|---|
| D1 | Open **Reports**. | **Employees** and **Department report** only (plus any other report this account holds). No Payroll card. |
| D2 | Open **Employees**. | Only people of Sales are counted (12, in China, Dhaka and Chittagong). The Department grouping lists only Sales; the Branch grouping lists all three offices. |
| D3 | Open **Department report**. | Sales opens at once. Sections for the modules that are on. **No Payroll section**, even when a payroll run exists. |
| D3a | In Finance > Budgets (as `finance@`) make sure Sales has an active budget for the month (the demo has one for the year); reload the Sales department report as `intl.sales@`. | The **Expenses and budget** section also shows Budget, Budget spent and Budget used. |
| D4 | Compare the People figure with the People page filtered to Sales. | The same number. |
| D5 | On the phone: Me > **Reports** > **Department report**. | Sales opens at once with the same sections and figures as on the web (the sections are lists of figures). |
| D6 | On the phone press **Share as CSV**. | The share sheet offers the CSV text. |
| D7 | On the phone open Me > Reports. | The **Employees** and **Department report** rows open their screens. A report that the phone has no screen for (Payroll) says "Open it on the web" and does nothing when pressed. |

### E. Branch manager: `ctg.manager@` (and `country.manager@` for the Dhaka Office)

| # | Steps | Expected result |
|---|---|---|
| E1 | Open **Employees**. | Only the 5 people of the Chittagong Sales Office are counted, in every grouping. The Branch grouping has one row: Chittagong Sales Office. |
| E2 | Open **Department report**. | The picker lists the departments that have Chittagong people: only **Sales** (all five work in Sales). |
| E3 | Open the **Sales** department report. | People now is 5: only the Sales people who work in Chittagong, not those in Dhaka or China. |
| E4 | (As `chairman@`) note the id of the **IT** department report (the id after `department=` in the address). As `ctg.manager@` open `/reports/departments?department=<that id>`, then open `/api/v1/reports/departments/<that id>` in the same browser. | The page treats the id as no choice and asks to choose a department; nothing about IT is shown. The second address shows a JSON answer with the code `NOT_FOUND`. |
| E4a | As `country.manager@` open **Employees** and **Department report**. | 22 people (the Dhaka Office); the picker lists the seven departments that have Dhaka people. |
| E5 | As `ctg.manager@` open the department report of a department that has an active budget for the month (Finance > Budgets as `finance@` shows which; every demo department has one). | The **Expenses and budget** section shows expenses and waiting claims but **no budget figures**: a branch scope does not reach a department's budget. |

### F. Roles with no department or employee report

| # | Account | Steps | Expected result |
|---|---|---|---|
| F1 | `finance@` | Open **Reports**. | The hub lists **Expenses and budgets** and **Quotations and invoices** (the Finance Officer level includes the sales report), and no Employees or Department report. |
| F1a | `accounts@` | Open **Reports**. | The hub lists the Payroll reports and nothing else. |
| F2 | `finance@`, `accounts@` | Type `/reports/employees`, then `/reports/departments`. | "Page not found" both times. |
| F3 | `hr.officer@` | Open **Reports**. | Only the reports their level holds (the Attendance report); no Employees or Department report. |
| F4 | `dhaka.sales@`, `store@` | Look at the menu, then type `/reports`. | No **Reports** entry for either. The page answers "No reports for you yet". (`sales.head@`, who holds the Sales report for his reports, does see **Quotations and invoices**.) |
| F5 | Any of F1-F4 on the phone | Open Me. | The **Reports** section appears only for an account that holds some report permission; `store@` has none. |

### G. A module that is off

| # | Steps | Expected result |
|---|---|---|
| G1 | As `admin@` switch **Leave** off (Administration > Modules). Sign in as `chairman@`. | The hub has no Leave card. The department report has no Leave section. |
| G2 | Turn the **Reports** feature of Leave off instead (Leave stays on). | The Leave report card is gone from the hub, but the Leave section of the department report stays (it is a different feature: applications). |
| G3 | Switch Leave on again. | Both return. |
| G4 | As `hr.head@` (who sees Employment type) switch **HR** off. Open the Employee report. | The **Employment type** grouping and filter are gone; the other groupings are unchanged. |
| G5 | Switch **Finance > Budgets** off (Administration > Modules, the Finance features) and open a department report that showed budget figures (D3a) as `intl.sales@`. | The budget figures are gone; the expenses figures stay. Switch it on again. |

### H. Privacy

| # | Steps | Expected result |
|---|---|---|
| H1 | In HR settings (as `hr.head@`, whose HR Manager level holds `hr.field.manage`, `hr.profile.view` and HR private access for the whole company) mark **Employment type** private. As `hr.head@` open the Employee report. | The **Employment type** grouping is still offered (private access for the whole company). A person with `hr.profile.view` but without `hr.private.view` would lose it; the automated tests cover that case. Undo the change afterwards. |
| H2 | Look at every section of a department report. | Only totals. No name, email or phone of a person appears anywhere except the department head's name in the heading. |

### I. Phone (Android), parity checks

| # | Account | Steps | Expected result |
|---|---|---|---|
| I1 | `chairman@` | Me > **Reports**. | The same cards as the web, grouped by module. Typing in the search box filters them. |
| I2 | `chairman@` | Open **Employees**. | Totals strip, a Group selector (Department, Branch, Job title; Employment type for `hr.head@`), department and branch filters, From and To dates. The rows read "N now · N joined · N left". |
| I3 | `chairman@` | Set To before From. | A message says the end date is before the start; nothing is requested. |
| I4 | `chairman@` | Open **Department report**, choose **Technical Service**, step back one month. | Sections load for that month; the Next month button is disabled in the current month. |
| I5 | `shamsul@` | Open the department report of HR & Admin. | A Payroll section is listed when a run exists; the figures are in the organization's currency (written `BDT 1,234.00`). `hr.head@` sees none. |
| I6 | `intl.sales@` | Open the department report. | No Payroll section. |
| I7 | any | Open a card that lists a module report (for example **Leave**, **Attendance**, **Tasks**) from the hub. | The module's own report screen opens. |

### Not part of this round

- Reports across all departments in one table, charts, scheduled or e-mailed reports, and report downloads other than CSV.
- Payroll reports on the phone: the hub lists them as "Open it on the web".
- Per-person drill-down from a department report (a department report never lists people).

---

## Part 2: Hardening (speed, access, safe files and exports, audit, upgrade checks)

Nothing in this part is a new screen. These are the checks that the release is safe to hand over: big lists stay fast, the Administrator sees no
business data, an Employee sees only their own data, files and exports cannot be abused, secrets stay out of the audit log, and the install
checks cover every part of the system. The automated version of each check is named in `docs/planning/phase-8-hardening.md`.

Accounts as in Part 1: `admin@` (Administrator), `chairman@`, `hr.head@` (HR Manager), `accounts@` (Payroll Officer), `dhaka.sales@`, `store@`
(Employee only), all `@zoje.test`. Leave, Attendance, Payroll, Finance, Sales, Requisitions, Tasks, Projects and Forms are on, as in Part 1.

### J. The Administrator sees no business data (`admin@`)

| # | Steps | Expected result |
|---|---|---|
| J1 | Sign in on the web. Type `/payroll/runs`, then `/payroll/inputs`, `/leave/team`, `/attendance/team`, `/finance/reimbursements`, `/sales/invoices`, `/sales/customers`, `/reports/employees`, one after the other. | "Page not found" every time. |
| J2 | Open **People** and open any person. | Name, job title, department, branch, work email and phone, manager. There is **no** Pay tab, no Leave tab, no HR or Documents tab, and no personal email or personal phone. |
| J3 | Open **Administration > Access levels** and create a level "Payroll test" that includes payroll rights. Then open **Users**, open `admin@` and try to give yourself that level. | You cannot give yourself a level; the screen refuses. (The Administrator keeps only installation rights, and nobody gives themselves new rights.) |
| J4 | Open **Administration > Audit log** and find an entry of a salary change (made in K3 below, as `accounts@`). Expand it. | The change is listed; the salary values read `***`. |
| J5 | On the phone sign in as `admin@` and open Me. | An **Administration** section (users, access levels, modules, audit log and so on). No Payroll, Leave approvals, Finance, Sales or Reports section. |

### K. Access is limited to what the level allows

| # | Account | Steps | Expected result |
|---|---|---|---|
| K1 | `store@` | Open **People**. Search for `Tanvir`. | Only their own record is listed. The search finds nobody else. |
| K2 | `store@` | Copy the address of a colleague's page from `chairman@` (People > a person; the address ends in a long id). Open it while signed in as `store@`. | "Page not found". |
| K3 | `accounts@` | Open a person (for example Lima Khatun, HR Officer) > **Pay** tab > set a new salary from the first day of next month. | Saved. Then, as `admin@`, J4 shows the entry with `***` for the amounts. |
| K4 | `store@` | Open **Leave**. Then type `/leave/team`, `/payroll/runs`, `/finance/expenses/team`. | **Leave** shows their own balances and applications only. The three addresses answer "Page not found". |
| K5 | `store@` | Open **Attendance** and **My payslips**. | Only their own days and their own published payslips. |
| K6 | `store@` on the phone | Open the **People** tab, then Me. | People shows only themselves. Me has no Administration, Reports or Payroll runs section. |

### L. Files cannot be opened by the wrong person

| # | Steps | Expected result |
|---|---|---|
| L1 | As `store@` (Kamrul Islam) apply for leave and attach a PDF. Open the application with the browser's developer tools (Network tab) open, press the attachment, and note the id (a UUID) in the request address `/api/v1/files/<id>` (an attachment is a button, so there is no link to copy). | The attachment downloads for them. |
| L2 | Sign in as `dhaka.sales@` (no relation to that person) and open `/api/v1/files/<id>` in the address bar. | The browser shows a JSON answer with the code `NOT_FOUND`. No file is sent. |
| L3 | Sign out and open the same address. | A JSON answer with the code `NOT_AUTHENTICATED` (status 401). |
| L4 | Sign in as the person's line manager (`warehouse@`, Anwar Hossain) and open the application. | The attachment downloads. |
| L5 | As `admin@` open `/api/v1/files/<id>`. | `NOT_FOUND`: the Administrator does not read business files. |

### M. A spreadsheet cannot run what a report contains

| # | Steps | Expected result |
|---|---|---|
| M1 | As `admin@` rename the department **IT** to `=1+1 IT` (Administration or Organization > Departments). | Saved. |
| M2 | As `chairman@` download these CSV files, grouped by department where there is a grouping: Employees (Reports > Employees), Department report, Leave report, Attendance report, Expenses report, Requisitions report, Tasks report. Open each in a text editor. | In every file the cell reads `'=1+1 IT` (a leading apostrophe), never `=1+1 IT`. |
| M3 | Open one of the files in a spreadsheet program. | The cell shows the text `=1+1 IT`; nothing is calculated. Negative amounts such as `-120.00` are still plain numbers. |
| M4 | Rename the department back to **IT**. | Saved. |

### N. Speed of big lists

You do not need a big company to check this: the checks run on a separate throwaway database named `orgflow_perf` (500 employees, a year of
leave and attendance, 12 payroll runs, 2,000 expense claims, 3,000 invoices, 1,000 quotations, 20,000 messages). Your own test server is not used.

| # | Steps | Expected result |
|---|---|---|
| N1 | In a terminal: `cd /Users/shamsul/Developments/OrgFlow && scripts/perf.sh` (about 5 minutes; it drops and recreates only `orgflow_perf`). | It prints one table. |
| N2 | Look at the second-to-last column of both tables. | Every timed row says `yes` (95 of 100 requests faster than 500 ms). No row says `NO`. A row that was not timed shows `-`. |
| N3 | Look at the **Note** column (the last column of the second table). | Empty for every list: a list of 30 rows does not ask the database more questions than a list of 3. A line starting `PER-ROW` would be a defect. |
| N4 | Look at the slowest rows. | The attendance monthly report (500 people, one month) is the slowest, about a quarter of a second. Most rows are under 30 ms. |

### O. The install checks cover every part

| # | Steps | Expected result |
|---|---|---|
| O1 | On the machine that runs a server, in `backend` (in a new terminal first run the two `export` lines of the Part 1 setup, `ORGFLOW_SECRET_KEY` and `ORGFLOW_FILES_DIR`): `ORGFLOW_ENV=development ORGFLOW_DB_NAME=<database> ORGFLOW_DB_USER=orgflow_app uv run python manage.py orgflow_verify_install --allow-non-production` (the same command with `deploy/bin/orgflow-manage` on a real server). | Lines `PASS  module migrations: N modules on, every migration applied`, `PASS  jobs worker: N periodic tasks, last scheduled N min ago` (a `WARN` that the worker has not scheduled anything means orgflow-worker is not running), `PASS  files directory is writable`, `PASS  files directory space`, and a `push` line that says whether push is on. The run ends "Installation verification passed". |
| O2 | Stop the background worker for 35 minutes (the warning appears after three times the shortest repeat interval of the modules that are on, at least 15 minutes: Payroll's 10 minutes gives 30; with Calendar or Announcements on it is 15), then run O1 again. | `WARN  jobs worker: the worker has not scheduled its periodic tasks for N minutes (is orgflow-worker running?)`. The run still ends "passed" (a warning, not a failure). |
| O3 | On a server with systemd: add `--services`. | `PASS  service orgflow-web: active` and `PASS  service orgflow-worker: active`; a stopped one is a `FAIL`. |
| O4 | `scripts/drill-backup-restore.sh` (about 2 minutes, uses `orgflow_drill_src` and `orgflow_drill_dst` only). | The whole demo company with every module on is backed up, restored and verified (130 tables match the manifest); ends with "drill passed". |
| O5 | `scripts/rehearse-install.sh` (about 10 minutes, uses `orgflow_rehearse` and its own ports). | Install, worker with all 16 periodic tasks, upgrade, rollback, a release that fails at start-up rolled back by itself, nginx checks; ends with "rehearsal passed". This does not replace installing on the Ubuntu server, which is outside this phase. |

### Not part of this round

- Installing on the Ubuntu server, DNS, certificates and production hosting (postponed by you).
- Penetration testing by a person, and the review by a human security reviewer (not pursued now).


## Part 3: polish journeys (automated)

- `web/e2e/menu.spec.ts` "every menu entry opens a page": run with
  `E2E_WEB_PORT=4273 bash scripts/e2e-web.sh e2e/menu.spec.ts`. Passes when, for each of the ten role
  accounts, every navigation, bell and account-menu entry (and every tab) opens a titled page with no
  error banner, no sideways scroll at 375 px and no search field above 48 px.
- `mobile/__tests__/menuRoles.test.tsx`: `cd mobile && npx jest __tests__/menuRoles.test.tsx`.
- Screenshots: `E2E_SCREENSHOTS=/tmp/sweep E2E_WEB_PORT=4273 bash scripts/e2e-web.sh e2e/sweep.spec.ts`.
- Manual: in the calendar month view, a day with several people on leave shows one "N on leave" line
  after its events; clicking it opens the week with the names. On Android the day list shows the same
  line and expands on tap. See docs/testing/polish-checklist.md.
