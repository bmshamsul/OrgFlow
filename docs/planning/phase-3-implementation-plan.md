# Phase 3 Implementation Plan: Payroll

Status: WORKING PLAN (written by Kiro, 2026-12-16). The PO agreed the rules in section 2 on 2026-12-15 and asked for
payroll across backend, web and Android. Items marked **OPEN** are not decided; the working assumption stays reversible.
Branch: `feature/orgflow-phase3-payroll` (from `main`). Nothing merges into `main` without the PO's approval.

## 1. Scope (feature-catalogue.md PAY-01 to PAY-21, INT-03, NTF-07; business-rules.md BR-50 to BR-57, BR-95 to BR-99)
| Area | Catalogue items | Where |
|---|---|---|
| Components, structures, salary history | PAY-01 to PAY-05 | `payroll.structures` |
| Monthly runs, calculation, history, adjustments | PAY-06 to PAY-08 | `payroll.runs` |
| Payslips (PDF, own list, download) | PAY-09, NTF-07 | `payroll.payslips` |
| Reports and CSV export | PAY-10 | `payroll.reports` |
| Input sources: Attendance module, Excel, CSV, manual | PAY-11 to PAY-14, PAY-21 | `payroll.runs` (manual, modules), `payroll.imports` |
| Import: mapping, validation, preview, errors, history, templates | PAY-15 to PAY-20, INT-03 | `payroll.imports`, `orgflow/common/tabular.py` |

Out of scope: bank files, loans and advances (DR-31), multi-currency, iOS.

## 2. Rules agreed by the PO (2026-12-15)
1. Monthly pay. One run per calendar month.
2. Tax and statutory items were out of scope here; they are delivery A of the PO decision 2026-12-24 (section 10). `SalaryComponent.taxable` now marks income that counts for income tax.
3. Unpaid leave reduces salary (DR-32 answered yes).
4. Input precedence manual > import > OrgFlow modules (DR-37); every override is visible in the run.
5. Payroll currency is the organization's base currency.
6. Amounts are `Decimal(12, 2)`, rounded half up (not banker's) to 2 decimals, line by line.
7. Working days of a month: the organization's weekly off days, minus holidays only while Leave is enabled.

## 3. Working assumptions (implemented; not decided by the PO)
Calculation (`payroll/calc.py`, a pure function of one employee's snapshot):
- **Basic** is built into every payslip (item `BASIC`, "Basic salary"), not a component. The demo seed therefore has no "Basic" component.
- **Pro rata**: a person employed part of the month is paid `employed calendar days / calendar days of the month`. Employment starts on the joining date and the leaving date counts as worked. `fixed` and `percent_of_basic` amounts are scaled by that fraction; the percentage is taken of the full basic, then scaled (the same as a percentage of the pro rata basic before rounding).
- **Day counts** (`per_day`, unpaid, absent) are real days and are not scaled. `per_day` multiplies the amount by payable days = working days of the person - unpaid - absent.
- **Daily rate** = full-month basic / working days of the whole month for a person employed the whole month; for a part-month person, the pro rata basic / the person's working days in the month (so a day without pay never costs more than the person earns). It is used by `per_unpaid_day` and `per_absent_day` components that have no amount of their own and by the built-in deduction below.
- **Unpaid leave always reduces salary**: when the person's lines hold no `per_unpaid_day` component and there are unpaid days, the built-in deduction `UNPAID_LEAVE` (daily rate x days) is added. Absent days reduce pay only through a `per_absent_day` component.
- `per_overtime_hour` needs an amount (component, structure line or employee override). Attendance does not compute overtime, so overtime comes from manual entry or import.
- Unpaid and absent days are capped at the person's working days in the month (a warning is recorded). A negative net is allowed and flagged (`negative_net`).
- Zero-amount lines are left out (Basic always stays). Lines are listed earnings first, then deductions.
- The salary in force on the person's last day of employment in the month applies to the whole month. A mid-month change is paid from the next month's run (no split by salary period).
- A person with no salary in force is skipped and listed on the run (`skipped`, reason `no_salary`). People who left before the month or join after it are not in the run. A leaver with a leaving date in the month is included (status inactive is fine).
- Value of an override: an employee override replaces the structure line, which replaces the component default; an override may add a component the structure does not list. Inactive components are not paid.

Inputs and sources:
- Sources are `manual`, `import` and `attendance` (label "OrgFlow modules": the merged answer of the Attendance and Leave providers). The strongest source with a value wins **per field**; weaker values that differ are kept as overrides on the run line.
- Attendance sends present, absent and late days (the monthly report, up to today); Leave sends the working days of approved unpaid leave inside the month (half day 0.5) and holidays. Payroll asks them through providers they register while enabled and never imports them. With both off, payroll works from manual entries and imports.
- The module answers are copied into payroll's own table (source `attendance`) at each calculation and replaced at the next; the input grid shows them live.
- A failing provider never stops payroll: its values are absent and the failure is logged.

Runs:
- One run per month (`PayrollRun` 1:1 `PayrollPeriod`). Statuses `draft`, `calculating` (background job), `calculated`, `finalized`. `finalized` is immutable (BR-55): services refuse changes with `RUN_FINALIZED` and database triggers (migration 0002) refuse them for the run, its lines, items and adjustments. A correction is an adjustment in a later run (`corrects_run`).
- The run stores a snapshot (BR-54): per employee the salary, resolved lines, resolved inputs with sources and overrides, days and adjustments. `calc.compute` reads only the snapshot, so `runs.lines_from_snapshot` reproduces every line.
- Changing inputs, adjustments, salaries, components or structures marks a calculated run `stale`; a stale run cannot be finalized until recalculated.
- More than 200 eligible employees: calculation is queued as the job `payroll.calculate_run` (response 202, status `calculating`); a failure returns the run to `draft` with `calculation_error`.
- **Separation of duties**: whoever holds `payroll.run.finalize` may finalize a run they calculated. A run that contains the finalizer's own salary line needs `confirm_own_line: true` (else 403 `SELF_PAYROLL`); the audit entry (severity security) records it. Finalizing, processing, components, structures and imports need organization-wide permissions.
- Publishing payslips (`payroll.run.finalize`, finalized runs only) queues `payroll.publish_payslips`: per line a PDF is generated, stored through the files service (purpose `payroll.payslip`, uploaded by the publisher) and the employee is notified once (title "Your payslip for <month> is ready", no pay data, link `/payroll/payslips/<id>`). Re-publishing only handles lines without a payslip. The publisher must still hold the right when the job runs.
- Employees see their own published payslips without any permission. `payroll.payslip.view` (scoped) reaches others. The Administrator has no payroll permission and sees nothing.

Imports (`payroll/importing.py`, `orgflow/common/tabular.py`, `xlsx.py`):
- Steps: upload (kept via files, purpose `payroll.import`), validate (mapping, every row, preview of the first 50), commit (once). Kinds `attendance` and `adjustments`; both belong to a month.
- CSV uses the `csv` module (UTF-8 or Windows-1252, delimiter `,` `;` or tab). XLSX is read by an in-house reader (`zipfile` + `xml.etree`): shared and inline strings, first or named sheet, numbers as stored, no formulas evaluated. Limits: 5000 rows, 50 columns, per-part and total inflated size, 200 parts. A part with a `DOCTYPE` or `ENTITY` declaration (or a UTF-16 part that could hide one) is refused before parsing.
- A column is mapped by header name or 1-based number. Row problems name the row of the user's file. A file with problems commits only with `skip_invalid`. Committing a committed batch changes nothing. An attendance import replaces the earlier import rows of the same people for that month.
- CSV files are stored by the files service as `.txt` (its sniffed type); the original name stays on the batch.

PDF (`orgflow/common/pdf.py`): PDF 1.4, A4, Helvetica and Helvetica-Bold, WinAnsi text (other characters become `?`), every string escaped, deterministic. No PDF library (DR-17 stays open).

Reports: run summary per department or branch, totals per component, month over month (net change and percent), CSV export (text cells neutralized with a leading `'`). Every figure covers only the caller's `payroll.report.view` scope.

## 4. API (all under `/api/v1/payroll/`)
| Area | Routes |
|---|---|
| Components | `GET/POST components`, `GET/PATCH/DELETE components/{id}` |
| Structures | `GET/POST structures`, `GET/PATCH/DELETE structures/{id}` (lines replaced when sent) |
| Salaries | `GET salaries`, `GET/POST employees/{id}/salary` |
| Runs | `GET/POST runs`, `GET/DELETE runs/{id}`, `POST runs/{id}/calculate`, `/finalize`, `/publish`, `GET runs/{id}/lines`, `/lines/{line}`, `GET/POST runs/{id}/adjustments`, `DELETE runs/{id}/adjustments/{adj}` |
| Inputs | `GET/PUT periods/{YYYY-MM}/inputs` |
| Imports | `GET import-fields`, `GET/POST import-templates`, `GET/PATCH/DELETE import-templates/{id}`, `GET/POST imports`, `GET imports/{id}`, `POST imports/{id}/validate`, `/commit` |
| Payslips | `GET me/payslips`, `GET employees/{id}/payslips`, `GET payslips/{id}`, `GET payslips/{id}/download` |
| Reports | `GET reports/run-summary`, `/components`, `/month-over-month`, `/export` |

## 5. Permissions
| Code | Sensitive | Scope | Allows |
|---|---|---|---|
| `payroll.component.manage` | no | organization only | components |
| `payroll.structure.manage` | no | organization only | structures |
| `payroll.salary.view` | yes | scoped | salary history and list |
| `payroll.salary.manage` | yes | scoped | assign salaries |
| `payroll.input.manage` | yes | scoped | manual inputs |
| `payroll.import.manage` | yes | organization only | imports and templates |
| `payroll.run.view` | yes | scoped | runs, lines, adjustments (own scope only) |
| `payroll.run.process` | yes | organization only | create, calculate, adjust, discard |
| `payroll.run.finalize` | yes | organization only | finalize, publish payslips |
| `payroll.payslip.view` | yes | scoped | payslips of others |
| `payroll.report.view` | yes | scoped | reports |
None is in the Administrator baseline (AGENTS.md rule 11). Reading components and structures is also open to the holders of the salary and run permissions that need them.

## 6. Audit (BR-95, BR-97)
Every write is audited: `payroll_component.*`, `payroll_structure.*`, `employee_salary.assign|close`, `payroll_run.create|calculate|finalize|publish|discard`, `payroll_adjustment.add|remove`, `payroll_input.update|clear`, `payroll_import.upload|validate|commit`, `payroll_import_template.*`. Salary amounts, adjustment amounts, labels and notes and run totals are recorded as "changed" and masked. Finalizing is a security-severity entry.

## 7. Milestones
| Milestone | Content | Status |
|---|---|---|
| P3-A Backend | module, calculation, runs, inputs, imports, payslips, reports, jobs, seeds, tests | built (this branch) |
| P3-B Web | components, structures, salaries, inputs grid, runs and review, imports wizard, payslips, reports | built (this branch) |
| P3-C Android | my payslips (list, detail, PDF), payroll officer review, inputs, setup | built (this branch) |
| P3-D Review | security and authorization review, cross-client E2E | first review done; its fixes are in (section 9) |

## 8. Open for the PO
- DR-17 (PDF engine): the in-house writer is plain (no logo, no custom fonts, no non-Latin text). A library or a template needs a decision and a dependency approval.
- DR-19 (labor and statutory rules per market) and DR-31 (advances, loans) are untouched.
- Should a mid-month salary change be split by days (assumption: no)? Should absent days reduce pay automatically like unpaid leave (assumption: only through a component)?
- Should Attendance send overtime (assumption: no; overtime is manual or imported)?
- Should the finalizing person be barred from a run with their own line instead of confirming (assumption: confirmation flag)?
- Bank transfer files, payslip emailing and tax tables are future scope.
- **Own pay (needs a decision, review S1).** Holders of `payroll.salary.manage`, `payroll.input.manage` and `payroll.run.process` can currently change their own salary, inputs and adjustments (finalizing a run with your own line already needs a second confirmation). Implemented as the minimum: such work is a security-severity audit entry with `own_record` in its context. Refusing it (SELF_SALARY, SELF_INPUT, SELF_ADJUSTMENT, as Attendance refuses SELF_RECORD) is a business rule and is not built until the PO decides.

## 9. Review fixes (2026-12-16)
- Imports: a cell is at most 1,000 characters and a file at most 10 million characters of text (XLSX and CSV); the sheet is read as a stream. A comma is accepted only as thousands grouping ("5,000"); "1,5" or "1.234,50" is refused ("Use a point for decimals"). The preview shows the numbers that will be saved.
- Calculation: for a person employed part of the month a day without pay costs the pro-rata basic over their working days, so unpaid and absent days never take more than the pro-rata basic. A line gets the warning `no_attendance_records` when the OrgFlow modules report every working day as absent and none as present.
- Components: the calculation of a component used by a structure or an override cannot change; per-unpaid-day and per-absent-day components must be deductions.
- Reproducibility: a run line stores the person's code, name, job title, department and branch of the month (migration payroll.0003, filled from the snapshot of existing runs). Reports, the line API, filters and the payslip PDF read those. A finalized month's input grid shows what its run used.
- Jobs: a run marked `calculating` whose job ended (failed, skipped, recovered) returns to `draft` through a periodic task (`payroll.reconcile_runs`, every 10 minutes) and when someone calculates or discards it. The month is locked before its run everywhere; a change made while a background calculation runs marks the run stale.
- Data: a scoped viewer sees only the skipped people their scope reaches; the run list uses grouped queries; pay inputs are masked in the audit log; the adjustment note says the employee sees it; a PDF value is at most 230 points wide.
- Clients: the Pay tab of a profile shows with the salary right or the payslip right on both clients; the current month follows the organization's time zone.

## 10. Statutory items, delivery A (PO decision 2026-12-24 06:30)

Built on `feature/orgflow-statutory-pay`: configurable income tax, provident fund, gratuity and bonuses. Nothing statutory is fixed in code;
every switch is off by default; the shipped values (`payroll/defaults.py`) are common Bangladesh figures and are all **to confirm**.

- **Code.** `statutory.py` (pure arithmetic), `statutory_config.py` (settings, tax years, bonus types, declarations, resolution into the
  snapshot, ledger, gratuity), `defaults.py` and `manage.py payroll_statutory_defaults [--mark-earnings-taxable]` (idempotent). `calc.compute` stays
  a pure function of the stored snapshot; a snapshot with no `tax`, `pf` or `bonuses` key computes exactly as before, so runs made earlier never change.
- **Tables** (migration `payroll.0006`): `TaxYear` (slabs and exemptions as JSON), `TaxDeclaration`, `BonusType`; new `PayrollSettings` columns;
  `PayrollRun.bonus_type_ids`; `RunLine.statutory` (tax memory, fund contributions, information lines).
- **Income tax.** Slabs are cumulative bands (`up_to`, `rate`), the first normally the 0% threshold. Yearly tax = slab tax - rebate, at least the
  minimum tax when any tax is due. Monthly = (yearly tax - withheld so far - paid elsewhere) / months left, never below zero, rounded half up. The
  projection is year-to-date taxable income of **finalized** runs + this month + the full-month rate x the months left + one-off income (overtime,
  taxable bonuses, adjustments) + declared other income. Exempt parts are per component (yearly amount / 12 and a percent of basic, the lower
  applies). Unpaid leave and absence lower the month's taxable income. Basic is always taxable; a component counts when `taxable` is on.
- **Provident fund.** Employee part is a deduction (`PF_EMP`); the company part is an information line (`PF_CO`, in `RunLine.statutory`, not in gross
  or net). Eligibility counts whole months of service from the joining date (no confirmation date exists in People). Vesting is a schedule of
  years -> percent; the ledger is the sum of finalized lines.
- **Gratuity.** Months of basic per completed year x completed years x current basic once the minimum service is reached; shown only.
- **Bonuses.** Chosen on the run (`bonus_type_ids`, kept for recalculation); percent of basic, percent of gross pay before adjustments, or fixed;
  eligible after N whole months; pro rata by the months of service in the last 12; taxable on or off.
- **Assumptions to confirm.** The deductions already in a structure (such as a "Provident fund" 10% component) are not removed: use one or the
  other. Tax withheld in months that are calculated but not finalized is not counted. A person with no joining date gets no fund or bonus that needs
  service (warning `no_joining_date`). Reserved item codes: INCOME_TAX, PF_EMP, PF_CO, BONUS. Overtime is always taxable.
- **Permissions.** Settings, tax years, bonus types and declarations need `payroll.component.manage` (organization-only); the fund ledger, the
  gratuity report and the pay-tab figures need `payroll.run.view` in scope (the person sees their own ledger). No new permission. The company
  overview shows no individual amount.
