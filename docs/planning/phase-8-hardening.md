# Phase 8: hardening notes and numbers

Branch `feature/orgflow-phase8-hardening` (stacked on Phase 7). Part 1 (reports hub, employee report RPT-01, department report RPT-10) is described in
`docs/architecture/module-architecture.md` (Reports hub). This file records Part 2: performance, the security sweep and the upgrade path, with
the numbers a reviewer can reproduce. Test cases for the person who tests are in `docs/testing/test-cases-phase-8.md` (Part 2, sections J to O).

Out of scope by decision of the Product Owner: the Ubuntu VM install, DNS, certificates and production hosting, and the client pilot.

## 1. Performance

### Method

`scripts/perf.sh` drops and recreates **only** the throwaway database `orgflow_perf`, migrates it, seeds the 500-employee company and then the
scaled demo company with `scripts/perf_seed.py`:

| Data | Amount |
|---|---|
| Employees, departments, branches | 500, 14 departments, 4 branches (`seed_demo_data`) |
| Sign-in accounts | 83 (one operator with every permission, one manager with scope `reports`, one Employee-only account, 80 others) |
| Audit entries | about 120,000 over two years |
| Leave | 1,988 applications, 1,500 ledger entries |
| Attendance | 125,241 records (a year of working days) |
| Payroll | 12 finalized runs of about 480 people (calculated through the payroll service), 4,829 payslips |
| Expense claims | 2,000 (4,985 items, 664 payments), 500 advances |
| Sales | 3,000 invoices (60% paid), 1,000 quotations, 150 customers |
| Messaging | 150 conversations, 20,000 messages |
| Others | 1,000 requisitions, 1,000 form submissions, 600 calendar events with 1,800 invitations, 2,000 documents in 40 folders |

Every optional module is switched on. `scripts/perf_measure.py` then runs in process as the runtime role `orgflow_app` (real middleware, real
database): the main calls of Phase 1 (60 runs each) and **every GET endpoint of the OpenAPI schema** (15 timed runs after 2 warm-up runs, plus one
run that counts queries). A list endpoint is also called with `page_size=3` and `page_size=30`; a query count that grows with the rows is reported as
`PER-ROW`. `PERF_REUSE=1 scripts/perf.sh` measures the same data again, which is how before and after are compared. The measurement is on a
developer laptop (Apple silicon, local PostgreSQL): read it as headroom against the 500 ms target of `architecture-overview.md`, not as a VPS result.

### Result

- **195 endpoints answered with data and were timed. The slowest p95 is 234 ms; the median p95 is 7 ms; 187 are under 50 ms.** None is over 500 ms.
- **No list grows its query count with the number of rows** (no `PER-ROW` note on any endpoint).
- 14 routes could not be timed with data: six answered 404 for the sample id (a download of a file that was never stored, a workflow key, and so on) and
  eight have no sample row in the scaled data (approval request, attendance correction, import batch, onboarding template, payroll import template, an
  edited message, a file). Their list endpoints are timed, and the query-count tests of each module (`test_*_query_counts.py`) cover their detail views.
- Slowest: the attendance monthly report (500 people, one month: about 225 ms, 35 queries, 230 KB of JSON, of which the database takes 60 ms), the
  attendance inputs for payroll (same data), then requisition, leave and form reports (40 to 65 ms). The attendance report computes the status of
  every person and day in Python; its query count is constant (35), so it grows with the people and days, not with a per-row query.

### What was changed

One fix: **payroll lists read the whole run snapshot.** A run stores the figures it used (`PayrollRun.snapshot`, BR-54), which is megabytes of JSON
at 480 people. The run list, the payslip lists and the month-over-month report loaded it for every run and never used it (the list needs three
small keys). They now `defer` it, and the run list reads `warnings`, `skipped` and `modules_used` with a JSON key transform. The tests are
`test_the_run_list_never_reads_the_snapshot_but_still_shows_its_summary` (the SQL has no bare snapshot column; the answer equals the detail's) and
the existing payroll query-count tests.

| Endpoint | p95 before (ms) | p95 after (ms) | Queries before and after |
|---|---|---|---|
| `GET /payroll/runs` | 118.7 | 22.4 | 10, 10 |
| `GET /payroll/employees/{id}/payslips` | 102.6 | 7.2 | 8, 8 |
| `GET /payroll/me/payslips` | 63.8 | 3.9 | 3, 3 |
| `GET /payroll/reports/month-over-month` | 102.6 | 11.1 | 18, 18 |
| `GET /payroll/payslips/{id}` | 7.6 | 3.4 | 3, 3 |

No index was added. The queries of the slowest endpoints spend little time in the database (the attendance report: 62 ms of its 217 ms; the
payroll lists after the fix: under 10 ms); the rest is serialization in Python, which an index does not help.

### Main endpoints after the change (p50 and p95 in ms)

| Endpoint | Queries | Size KB | p50 ms | p95 ms |
|---|---|---|---|---|
| employees | 8 | 14.7 | 10.7 | 12.3 |
| employees/summary | 15 | 3.6 | 10.5 | 12.4 |
| employees/{employee_id} | 9 | 0.6 | 7.5 | 8.4 |
| users | 7 | 7.9 | 5.9 | 6.2 |
| roles | 8 | 10.3 | 6.4 | 7.3 |
| audit-entries | 6 | 21.8 | 4.9 | 5.6 |
| leave/me/balances | 18 | 0.8 | 8.4 | 9.2 |
| leave/applications | 10 | 17.3 | 11.4 | 13.0 |
| leave/calendar | 6 | 49.1 | 10.4 | 12.9 |
| leave/reports/summary | 9 | 8.2 | 41.1 | 60.2 |
| attendance/board | 15 | 12.5 | 35.2 | 53.9 |
| attendance/me/history | 20 | 12.6 | 12.2 | 13.4 |
| attendance/reports/monthly | 35 | 229.2 | 223.0 | 229.1 |
| attendance/inputs | 35 | 102.6 | 225.3 | 233.6 |
| payroll/runs | 10 | 6.2 | 12.1 | 14.8 |
| payroll/runs/{run_id} | 8 | 0.5 | 12.7 | 14.4 |
| payroll/runs/{run_id}/lines | 9 | 33.6 | 17.9 | 18.6 |
| payroll/me/payslips | 3 | 7.1 | 2.7 | 3.1 |
| payroll/reports/month-over-month | 18 | 2.1 | 8.9 | 9.5 |
| payroll/reports/run-summary | 8 | 2.4 | 15.4 | 18.1 |
| finance/expenses | 11 | 38.8 | 14.2 | 16.3 |
| finance/expenses/{claim_id} | 16 | 1.7 | 11.5 | 12.1 |
| finance/budgets | 10 | 14.8 | 16.1 | 35.6 |
| finance/reimbursements | 12 | 10.1 | 8.2 | 8.8 |
| finance/advances | 9 | 18.4 | 10.3 | 12.9 |
| finance/reports/expenses | 8 | 0.9 | 11.2 | 12.2 |
| sales/invoices | 8 | 24.3 | 13.7 | 14.3 |
| sales/invoices/{invoice_id} | 18 | 2.9 | 10.5 | 12.6 |
| sales/quotations | 7 | 21.4 | 9.5 | 11.8 |
| sales/reports/aging | 9 | 37.0 | 14.5 | 16.9 |
| sales/reports/invoices | 9 | 0.5 | 12.6 | 14.6 |
| sales/parties | 8 | 8.7 | 5.8 | 6.3 |
| requisitions | 8 | 24.9 | 11.1 | 12.9 |
| requisitions/reports/summary | 7 | 0.4 | 60.3 | 64.1 |
| tasks | 12 | 13.0 | 11.4 | 11.9 |
| tasks/me | 13 | 8.6 | 11.2 | 13.5 |
| tasks/reports/summary | 9 | 0.4 | 14.8 | 38.3 |
| projects | 11 | 2.2 | 7.6 | 8.2 |
| projects/reports/summary | 12 | 2.7 | 7.4 | 8.2 |
| forms/submissions | 7 | 12.0 | 10.7 | 12.4 |
| messaging/conversations | 8 | 31.9 | 18.0 | 20.3 |
| messaging/conversations/{conversation_id}/messages | 11 | 23.5 | 10.3 | 11.2 |
| messaging/search | 7 | 9.9 | 19.7 | 21.3 |
| messaging/summary | 6 | 0.0 | 4.7 | 5.3 |
| announcements | 6 | 0.8 | 3.5 | 4.2 |
| announcements/summary | 6 | 0.0 | 3.6 | 4.1 |
| documents/folders | 11 | 8.7 | 7.3 | 9.7 |
| documents/search | 10 | 10.8 | 9.8 | 22.9 |
| calendar/events | 16 | 35.5 | 19.2 | 21.0 |
| calendar/invitations | 4 | 0.0 | 1.9 | 2.1 |
| notifications | 2 | 0.0 | 0.8 | 0.9 |
| notifications/unread-count | 2 | 0.0 | 0.7 | 0.7 |
| approvals/inbox | 4 | 0.1 | 5.4 | 5.7 |
| reports | 5 | 3.2 | 4.2 | 4.6 |
| reports/employees | 8 | 2.8 | 10.6 | 11.5 |
| reports/departments/{department_id} | 52 | 3.3 | 35.4 | 37.8 |
| modules | 58 | 18.0 | 8.4 | 8.8 |
| me | 8 | 7.4 | 5.2 | 5.8 |

The first table of the script's output (the Phase 1 calls: employees, audit feed, login history) is unchanged from P1-J: every row is under 40 ms
except the deliberate Argon2 verification of a failed login (about 38 ms).

<details><summary>Every endpoint that answered with data, after the change</summary>

| Endpoint | Status | Queries | KB | p50 ms | p95 ms |
|---|---|---|---|---|---|
| announcements | 200 | 6 | 0.8 | 3.5 | 4.2 |
| announcements/managed | 200 | 6 | 0.0 | 4.7 | 5.3 |
| announcements/summary | 200 | 6 | 0.0 | 3.6 | 4.1 |
| announcements/{announcement_id} | 200 | 11 | 1.2 | 7.1 | 7.4 |
| announcements/{announcement_id}/attachments | 200 | 7 | 0.0 | 5.7 | 6.1 |
| announcements/{announcement_id}/readers | 200 | 8 | 5.6 | 7.9 | 9.5 |
| announcements/{announcement_id}/report | 200 | 11 | 1.8 | 8.7 | 10.7 |
| approvals/history | 200 | 2 | 0.0 | 1.5 | 1.7 |
| approvals/inbox | 200 | 4 | 0.1 | 5.4 | 5.7 |
| approvals/workflows | 200 | 11 | 2.6 | 7.1 | 7.5 |
| attendance/board | 200 | 15 | 12.5 | 35.2 | 53.9 |
| attendance/corrections | 200 | 6 | 0.0 | 4.7 | 5.2 |
| attendance/employees/{employee_id}/history | 200 | 18 | 13.1 | 10.1 | 10.6 |
| attendance/geofences | 200 | 6 | 0.1 | 4.6 | 5.0 |
| attendance/inputs | 200 | 35 | 102.6 | 225.3 | 233.6 |
| attendance/me/corrections | 200 | 7 | 0.0 | 6.5 | 6.9 |
| attendance/me/history | 200 | 20 | 12.6 | 12.2 | 13.4 |
| attendance/me/today | 200 | 19 | 0.5 | 11.5 | 11.7 |
| attendance/reports/monthly | 200 | 35 | 229.2 | 223.0 | 229.1 |
| attendance/reports/monthly/export | 200 | 35 | 33.2 | 220.0 | 226.7 |
| attendance/settings | 200 | 6 | 0.2 | 4.4 | 5.2 |
| attendance/shift-assignments | 200 | 6 | 0.0 | 4.6 | 4.9 |
| attendance/shifts | 200 | 7 | 0.2 | 4.7 | 5.2 |
| attendance/shifts/{shift_id} | 200 | 7 | 0.2 | 4.7 | 5.1 |
| audit-entries | 200 | 6 | 21.8 | 4.9 | 5.6 |
| branches | 200 | 3 | 0.8 | 1.3 | 1.4 |
| branches/{branch_id} | 200 | 2 | 0.2 | 1.1 | 1.2 |
| calendar/events | 200 | 16 | 35.5 | 19.2 | 21.0 |
| calendar/events/{event_id} | 200 | 10 | 1.1 | 7.3 | 8.4 |
| calendar/export.ics | 200 | 13 | 68.9 | 20.0 | 23.8 |
| calendar/invitations | 200 | 4 | 0.0 | 1.9 | 2.1 |
| calendar/people | 200 | 7 | 3.5 | 5.7 | 6.7 |
| departments | 200 | 3 | 2.8 | 2.0 | 2.2 |
| departments/{department_id} | 200 | 2 | 0.2 | 1.5 | 1.6 |
| documents/documents/{document_id} | 200 | 11 | 0.8 | 4.2 | 4.4 |
| documents/folders | 200 | 11 | 8.7 | 7.3 | 9.7 |
| documents/folders/{folder_id} | 200 | 13 | 0.5 | 6.5 | 8.0 |
| documents/folders/{folder_id}/documents | 200 | 9 | 10.7 | 6.0 | 6.8 |
| documents/search | 200 | 10 | 10.8 | 9.8 | 22.9 |
| employees | 200 | 8 | 14.7 | 10.7 | 12.3 |
| employees/manager-suggestions | 200 | 17 | 2.6 | 8.5 | 9.1 |
| employees/next-code | 200 | 6 | 0.0 | 4.8 | 6.1 |
| employees/summary | 200 | 15 | 3.6 | 10.5 | 12.4 |
| employees/{employee_id} | 200 | 9 | 0.6 | 7.5 | 8.4 |
| finance/advances | 200 | 9 | 18.4 | 10.3 | 12.9 |
| finance/advances/me | 200 | 9 | 0.8 | 5.8 | 6.3 |
| finance/advances/{advance_id} | 200 | 11 | 0.8 | 9.9 | 10.6 |
| finance/budgets | 200 | 10 | 14.8 | 16.1 | 35.6 |
| finance/budgets/{budget_id} | 200 | 13 | 1.1 | 8.4 | 11.2 |
| finance/categories | 200 | 2 | 1.1 | 2.1 | 2.4 |
| finance/categories/{category_id} | 200 | 3 | 0.2 | 1.3 | 1.6 |
| finance/expenses | 200 | 11 | 38.8 | 14.2 | 16.3 |
| finance/expenses/me | 200 | 11 | 2.8 | 6.3 | 7.1 |
| finance/expenses/me/{claim_id} | 200 | 20 | 1.6 | 17.2 | 17.9 |
| finance/expenses/{claim_id} | 200 | 16 | 1.7 | 11.5 | 12.1 |
| finance/reimbursements | 200 | 12 | 10.1 | 8.2 | 8.8 |
| finance/reimbursements/payable | 200 | 11 | 39.1 | 13.8 | 15.6 |
| finance/reimbursements/{payment_id} | 200 | 11 | 0.4 | 5.0 | 5.5 |
| finance/reports/advances | 200 | 8 | 9.3 | 10.0 | 14.2 |
| finance/reports/budgets | 200 | 9 | 15.8 | 19.1 | 31.8 |
| finance/reports/expenses | 200 | 8 | 0.9 | 11.2 | 12.2 |
| finance/reports/export | 200 | 10 | 0.3 | 10.5 | 11.7 |
| finance/reports/unpaid | 200 | 11 | 8.8 | 11.7 | 15.9 |
| finance/settings | 200 | 6 | 0.0 | 4.3 | 4.5 |
| forms | 200 | 6 | 1.9 | 5.5 | 6.0 |
| forms/access-levels | 200 | 6 | 0.2 | 4.4 | 4.7 |
| forms/me/submissions | 200 | 6 | 0.0 | 4.7 | 5.0 |
| forms/open | 200 | 6 | 1.7 | 4.4 | 4.9 |
| forms/open/{form_id} | 200 | 6 | 0.8 | 4.5 | 4.9 |
| forms/submissions | 200 | 7 | 12.0 | 10.7 | 12.4 |
| forms/submissions/export | 200 | 8 | 37.7 | 33.8 | 49.2 |
| forms/submissions/{submission_id} | 200 | 10 | 0.5 | 8.7 | 9.6 |
| forms/{form_id} | 200 | 7 | 0.9 | 4.5 | 5.0 |
| hr/document-types | 200 | 2 | 0.4 | 0.8 | 0.8 |
| hr/documents/expiring | 200 | 8 | 0.0 | 4.9 | 5.5 |
| hr/employees/{employee_id}/documents | 200 | 8 | 0.0 | 6.4 | 7.5 |
| hr/employees/{employee_id}/history | 200 | 7 | 0.0 | 6.0 | 7.9 |
| hr/employees/{employee_id}/onboarding | 200 | 8 | 0.0 | 5.9 | 7.3 |
| hr/employees/{employee_id}/profile | 200 | 8 | 5.8 | 6.8 | 7.2 |
| hr/fields | 200 | 6 | 5.5 | 4.8 | 5.3 |
| hr/fields/types | 200 | 1 | 1.0 | 0.8 | 0.9 |
| hr/me/documents | 200 | 3 | 0.0 | 1.6 | 2.1 |
| hr/me/history | 200 | 2 | 0.0 | 1.2 | 1.3 |
| hr/me/onboarding/tasks | 200 | 7 | 0.0 | 4.9 | 5.7 |
| hr/me/profile | 200 | 4 | 5.9 | 2.7 | 3.2 |
| hr/onboarding/templates | 200 | 7 | 0.9 | 4.3 | 4.9 |
| job-titles | 200 | 6 | 0.0 | 4.3 | 4.9 |
| jobs/failed | 200 | 6 | 0.0 | 3.5 | 4.0 |
| leave/applications | 200 | 10 | 17.3 | 11.4 | 13.0 |
| leave/applications/{application_id} | 200 | 9 | 0.7 | 5.5 | 7.1 |
| leave/calendar | 200 | 6 | 49.1 | 10.4 | 12.9 |
| leave/employees/{employee_id}/balances | 200 | 18 | 0.8 | 8.3 | 9.0 |
| leave/employees/{employee_id}/ledger | 200 | 9 | 0.8 | 7.3 | 7.8 |
| leave/holidays | 200 | 2 | 0.3 | 1.1 | 1.1 |
| leave/me/applications | 200 | 11 | 2.1 | 8.6 | 9.4 |
| leave/me/applications/{application_id} | 200 | 9 | 0.7 | 5.5 | 6.5 |
| leave/me/balances | 200 | 18 | 0.8 | 8.4 | 9.2 |
| leave/reports/summary | 200 | 9 | 8.2 | 41.1 | 60.2 |
| leave/reports/summary/export | 200 | 9 | 1.2 | 42.3 | 59.8 |
| leave/types | 200 | 2 | 0.9 | 1.0 | 1.1 |
| leave/types/{type_id} | 200 | 6 | 0.2 | 4.4 | 4.8 |
| login-events | 200 | 6 | 1.9 | 4.4 | 4.9 |
| me | 200 | 8 | 7.4 | 5.2 | 5.8 |
| messaging/conversations | 200 | 8 | 31.9 | 18.0 | 20.3 |
| messaging/conversations/{conversation_id} | 200 | 8 | 0.9 | 5.0 | 5.6 |
| messaging/conversations/{conversation_id}/messages | 200 | 11 | 23.5 | 10.3 | 11.2 |
| messaging/people | 200 | 6 | 0.0 | 5.9 | 6.7 |
| messaging/reports | 200 | 6 | 0.0 | 4.5 | 5.0 |
| messaging/search | 200 | 7 | 9.9 | 19.7 | 21.3 |
| messaging/summary | 200 | 6 | 0.0 | 4.7 | 5.3 |
| modules | 200 | 58 | 18.0 | 8.4 | 8.8 |
| notifications | 200 | 2 | 0.0 | 0.8 | 0.9 |
| notifications/unread-count | 200 | 2 | 0.0 | 0.7 | 0.7 |
| organization | 200 | 6 | 0.3 | 2.7 | 3.2 |
| payroll/components | 200 | 6 | 1.5 | 2.9 | 3.3 |
| payroll/components/{component_id} | 200 | 6 | 0.2 | 3.1 | 3.7 |
| payroll/employees/{employee_id}/payslips | 200 | 8 | 7.1 | 6.9 | 7.7 |
| payroll/employees/{employee_id}/salary | 200 | 8 | 0.3 | 5.9 | 6.8 |
| payroll/import-fields | 200 | 5 | 0.4 | 4.2 | 4.6 |
| payroll/import-templates | 200 | 6 | 0.0 | 4.5 | 5.3 |
| payroll/imports | 200 | 6 | 0.0 | 4.7 | 5.0 |
| payroll/me/payslips | 200 | 3 | 7.1 | 2.7 | 3.1 |
| payroll/payslips/{payslip_id} | 200 | 3 | 1.2 | 2.1 | 2.7 |
| payroll/periods/{month}/inputs | 200 | 10 | 13.7 | 17.3 | 19.3 |
| payroll/reports/components | 200 | 7 | 0.6 | 15.9 | 17.7 |
| payroll/reports/export | 200 | 8 | 0.7 | 12.4 | 13.6 |
| payroll/reports/month-over-month | 200 | 18 | 2.1 | 8.9 | 9.5 |
| payroll/reports/run-summary | 200 | 8 | 2.4 | 15.4 | 18.1 |
| payroll/runs | 200 | 10 | 6.2 | 12.1 | 14.8 |
| payroll/runs/{run_id} | 200 | 8 | 0.5 | 12.7 | 14.4 |
| payroll/runs/{run_id}/adjustments | 200 | 7 | 0.0 | 11.8 | 12.7 |
| payroll/runs/{run_id}/lines | 200 | 9 | 33.6 | 17.9 | 18.6 |
| payroll/salaries | 200 | 9 | 13.8 | 10.0 | 12.3 |
| payroll/structures | 200 | 8 | 1.3 | 4.9 | 5.3 |
| payroll/structures/{structure_id} | 200 | 9 | 1.3 | 5.2 | 5.4 |
| permissions | 200 | 7 | 4.6 | 4.6 | 5.1 |
| projects | 200 | 11 | 2.2 | 7.6 | 8.2 |
| projects/people | 200 | 6 | 2.8 | 8.3 | 10.5 |
| projects/reports/summary | 200 | 12 | 2.7 | 7.4 | 8.2 |
| projects/reports/summary/export | 200 | 12 | 0.4 | 8.0 | 8.5 |
| projects/{project_id} | 200 | 10 | 1.4 | 5.7 | 6.3 |
| projects/{project_id}/board | 200 | 9 | 3.3 | 5.8 | 6.1 |
| projects/{project_id}/tasks | 200 | 9 | 3.1 | 5.7 | 6.2 |
| reports | 200 | 5 | 3.2 | 4.2 | 4.6 |
| reports/departments | 200 | 6 | 1.6 | 5.2 | 5.6 |
| reports/departments/{department_id} | 200 | 52 | 3.3 | 35.4 | 37.8 |
| reports/departments/{department_id}/export | 200 | 52 | 0.9 | 32.6 | 37.2 |
| reports/employees | 200 | 8 | 2.8 | 10.6 | 11.5 |
| reports/employees/export | 200 | 8 | 0.3 | 13.2 | 14.2 |
| requisitions | 200 | 8 | 24.9 | 11.1 | 12.9 |
| requisitions/me | 200 | 8 | 1.0 | 5.4 | 5.9 |
| requisitions/me/{requisition_id} | 200 | 15 | 1.0 | 9.6 | 10.3 |
| requisitions/reports/summary | 200 | 7 | 0.4 | 60.3 | 64.1 |
| requisitions/reports/summary/export | 200 | 7 | 0.1 | 62.5 | 68.8 |
| requisitions/types | 200 | 2 | 1.9 | 1.7 | 2.1 |
| requisitions/types/{type_id} | 200 | 3 | 0.6 | 1.1 | 1.4 |
| requisitions/{requisition_id} | 200 | 15 | 1.0 | 7.9 | 8.8 |
| role-assignments | 200 | 8 | 0.8 | 4.4 | 5.2 |
| role-assignments/{assignment_id} | 200 | 7 | 0.2 | 4.4 | 4.8 |
| roles | 200 | 8 | 10.3 | 6.4 | 7.3 |
| roles/{role_id} | 200 | 8 | 2.0 | 4.7 | 5.3 |
| sales/invoices | 200 | 8 | 24.3 | 13.7 | 14.3 |
| sales/invoices/{invoice_id} | 200 | 18 | 2.9 | 10.5 | 12.6 |
| sales/invoices/{invoice_id}/documents | 200 | 10 | 0.0 | 8.6 | 10.2 |
| sales/invoices/{invoice_id}/payments | 200 | 11 | 0.3 | 8.1 | 9.0 |
| sales/invoices/{invoice_id}/pdf | 200 | 10 | 3.4 | 7.7 | 8.6 |
| sales/items | 200 | 7 | 1.1 | 5.4 | 5.6 |
| sales/items/{item_id} | 200 | 7 | 0.3 | 4.8 | 5.3 |
| sales/parties | 200 | 8 | 8.7 | 5.8 | 6.3 |
| sales/parties/{party_id} | 200 | 9 | 0.4 | 5.4 | 5.9 |
| sales/parties/{party_id}/activity | 200 | 17 | 3.1 | 12.8 | 16.2 |
| sales/parties/{party_id}/documents | 200 | 8 | 0.0 | 5.2 | 5.8 |
| sales/parties/{party_id}/notes | 200 | 8 | 0.0 | 5.3 | 5.8 |
| sales/quotations | 200 | 7 | 21.4 | 9.5 | 11.8 |
| sales/quotations/{quotation_id} | 200 | 14 | 1.4 | 13.8 | 16.6 |
| sales/quotations/{quotation_id}/documents | 200 | 9 | 0.0 | 8.3 | 9.9 |
| sales/quotations/{quotation_id}/pdf | 200 | 9 | 2.4 | 10.4 | 11.5 |
| sales/reports/aging | 200 | 9 | 37.0 | 14.5 | 16.9 |
| sales/reports/export | 200 | 10 | 0.2 | 12.9 | 14.5 |
| sales/reports/invoices | 200 | 9 | 0.5 | 12.6 | 14.6 |
| sales/reports/quotations | 200 | 9 | 0.6 | 8.1 | 9.6 |
| sales/reports/sales | 200 | 8 | 1.8 | 9.2 | 10.5 |
| sales/settings | 200 | 8 | 0.4 | 4.9 | 5.4 |
| sales/tax-rates | 200 | 6 | 0.1 | 5.0 | 5.5 |
| sensitive-access | 200 | 8 | 5.4 | 6.5 | 7.4 |
| tasks | 200 | 12 | 13.0 | 11.4 | 11.9 |
| tasks/assignable | 200 | 6 | 2.8 | 10.1 | 10.7 |
| tasks/lists | 200 | 6 | 0.0 | 4.6 | 5.2 |
| tasks/me | 200 | 13 | 8.6 | 11.2 | 13.5 |
| tasks/reports/summary | 200 | 9 | 0.4 | 14.8 | 38.3 |
| tasks/reports/summary/export | 200 | 9 | 0.1 | 13.6 | 38.3 |
| tasks/{task_id} | 200 | 17 | 0.7 | 10.4 | 12.6 |
| users | 200 | 7 | 7.9 | 5.9 | 6.2 |
| users/{user_id} | 200 | 7 | 0.3 | 4.8 | 5.6 |
| users/{user_id}/effective-access | 200 | 11 | 0.2 | 6.0 | 6.4 |

</details>

## 2. Security sweep

Tests are in `backend/tests/test_security_sweep.py` and use the same world and the same route specifications as `test_authz_matrix.py`; a new
route without a matrix entry already fails `test_matrix_covers_every_route`, so the sweep covers every route by construction.

| Check | How | Result |
|---|---|---|
| The Administrator gets no business data | For every route whose permission is outside the Administrator baseline (reads and writes, inside and outside scope) the Administrator is refused (403 or 404). For every read route that is in the baseline the answer has no personal contact, date of birth, salary or bank field at any depth. | **No defect.** More than 300 calls refused; the 15+ baseline routes and the "authenticated" routes (no permission; they answer with the caller's own data) read without private keys; on the "authenticated" routes the Administrator's answer names no other person, except the documented directory pickers (`DIRECTORY` in the test: departments, branches, `me`, `calendar/people` and `projects/people`, which list people through `people.employee.view`, a right the Administrator holds). The Administrator role holds exactly the baseline. |
| An Employee-only account sees only its own data | The demo "Employee" access level (every grant at scope `own`) calls every GET route of the matrix with its own and with another person's record. No answer may contain the id or sign-in address of any other employee or user. Documented directory routes (departments, branches, `/me`) are excluded; the two pickers `calendar/people` and `projects/people` are excluded only from the Administrator test (they stay in this scan). | **No defect.** More than 40 answered routes scanned. A second test gives the account organization-wide `people.employee.view` and proves the scan then finds the leak (the scan is not vacuous). A third test checks that organization-wide write routes stay closed to it. |
| Audit masking | (a) Canary values go through the services and routes of People (personal e-mail and phone), HR (a private field value, a private document title), Payroll (basic salary, an adjustment amount, label and note, attendance inputs), Accounts (the one-time passwords of a new account and of a reset) and Messaging (a message and its edit); none appears in any audit entry. (b) Every write route of the matrix is called by a user holding every permission, then every audit entry (changes and context) of 12 or more modules is checked: a key that names a secret (password, token, salary, bank, ...) holds only the mask. | **No defect.** Nine secrets stayed out; a control test shows an ordinary field is stored and a secret-looking key is masked. |
| File purposes | For each of the 15 purposes: its policy exists, its attach permission exists and is not in the Administrator baseline; a stranger and the Administrator cannot upload; a holder uploads (a failed upload fails the test; nothing is skipped), then anonymous gets 401, a stranger and the Administrator get 404, the holder gets 200; unknown owner records grant nothing. The list of purposes in the test equals the registered ones. | **No defect.** |
| CSV formula safety | One parametrised test calls all 11 export routes in all 28 report variants (finance and sales: four reports each, payroll: four, projects: two, grouped exports: each grouping tested). Before the call every free-text column of every record is set to `=cmd|'CANARY'!A0 <id>`. No cell may start with `=`, `+`, `-`, `@`, tab or CR unless it is a plain number, and the planted text must arrive with the leading apostrophe. | **No defect.** Every export that carries text received the planted text neutralized; the month-over-month payroll report holds figures only. A unit check shows the detector flags `=1+1`. |
| `make check-security` | bandit, pip-audit, audit policy, secret scan | See the verification list at the end of this file. |

Not found, therefore not changed: no route leaked, no audit entry kept a secret, no file purpose was open, no export was unsafe. The sweep is now a
regression test for all four.

## 3. Upgrade path

- `scripts/drill-backup-restore.sh` now seeds the whole demo company (Meghna: every module's demo data), switches every optional module on, backs up
  with a concurrent writer, restores into an empty database and verifies: **130 tables and 62 migrations match the manifest**, the file store matches,
  tamper and refusal cases behave, the restored runtime role keeps the append-only audit, and `orgflow_verify_install` passes on the restored
  database (including the new per-module migration check). Ends "drill passed".
- `scripts/rehearse-install.sh` installs release 0.1.0 as production, switches **every optional module on** (`scripts/enable_all_modules.py`) and runs
  the worker: **all 16 periodic tasks succeed**, a killed worker's job is taken back, `orgflow_verify_install` sees the worker, the files directory
  and all 23 modules' migrations, the upgrade to 0.1.1 and the rollback work, a release that fails at start-up is switched back by itself, and the nginx checks pass. Ends "rehearsal passed".
- Two defects of the rehearsal itself were fixed: the stand-in file server of the nginx check used a fixed port that an earlier run had left occupied (a
  stale probe could answer in place of the new one; it now takes a free port and is stopped at the end), and the "worker is gone" check assumed a dead
  worker without stopping it (with all modules on the live worker took the stuck job; the script now stops the worker first).
- `orgflow_verify_install` now checks:
  - **every module's migrations**: each module that is on has all its migrations applied and is installed in this release; a stored switch for a
    module this release does not have is a warning (`PASS  module migrations: 23 modules on, every migration applied`);
  - **the jobs worker**: `jobs.health()` reports `periodic_tasks`, `scheduled_ago_seconds` and `worker_problem`. Only periodic tasks of modules and features
    that are on count, and the worker is called silent when nothing was scheduled for three times the shortest interval (at least 15 minutes). A silent
    worker is a **warning** (right after an upgrade it has just restarted);
  - **the files directory**: must exist and be writable (a failure in production, a warning elsewhere), a warning when other users can read it or
    less than 1 GiB is free; nothing is written;
  - **push**: switched off, Expo, or Firebase with the key file's mode re-checked (a warning when it has become readable by others or unreadable);
  - **services** (only with `--services` on a host with systemd): `orgflow-web` and `orgflow-worker` must be active.

## 4. Open items

- The Ubuntu 24.04 VM install (systemd units, nginx, TLS, firewall) is still untested; the rehearsal shows the scripts, not systemd.
- N-1 (streaming parse of an XLSX sheet), N-3 (now done for lists), N-4 and N-8 of the payroll review notes remain as recorded in `phase-3-implementation-plan.md`.
- Attendance reports compute in Python per person and day. At 500 people this is 225 ms; if a customer has several thousand people, move the
  status computation of a month into one SQL query or cache the finished months.
- The perf seed writes payslips without PDF files, so the download endpoints answer 404 in the sweep.

## 4a. Review fixes (2026-12-18)

| Finding | Fix |
|---|---|
| B1 Department report showed budget figures with Finance's Budgets feature off | The Finance provider skips the budget query, figures and note unless `finance.budgets` is on (`test_budget_figures_follow_the_budgets_feature`). |
| S1 Payroll section read the run snapshot; the perf sweep sent no month | `.defer("snapshot")`; `perf_measure.py` sends `month=` for the department report and its export (the scaled data has runs for the past months); `test_the_payroll_section_never_reads_the_run_snapshot`. |
| S2 Budget figures ignored the viewer's reach | Shown only when the scope is organization-wide or names the department; a branch scope reaches no budget, as in Finance (`test_budget_figures_need_the_department_in_the_viewers_reach`). |
| S3 Employment type grouping showed HR data without HR access | Needs `hr.profile.view` over every person counted (one count query), plus `hr.private.view` when private (`test_the_employment_type_grouping_needs_hr_profile_access_to_every_person`). `chairman@` loses the grouping; `hr.head@` keeps it. |
| S4 Administrator sweep skipped routes without a permission | Both Administrator reads include them; a new test scans them for other people's ids and addresses. |
| S5 Silent skip in the file purposes test | The skip is now an assertion that the upload succeeds. |
| S6 Employee report used the server's date | `organization.interface.organization_today()` (clock plus the organization's time zone), also used by the department report. |
| S7 Test-case document | Corrected (C6, E4, L1 to L5, F1, N2, O1, O2) and new cases for the budget and HR rules. |
| N1 | `run_body(..., snapshot=)` takes the three list keys; the deferred field is never assigned. |
| N3 | Import-linter contract: Organization and People never import an optional module. |
| N4 | `files_dir_checks` reports an unreadable directory as WARN (FAIL in production) instead of raising, and a non-writable one as WARN outside production. |
| N5, N6 | The export test asserts the exact route list; the unused counter is gone; a test covers pending migrations. |
| N7 | The perf seed generates its password hash from a random value. |

Not changed: N2 (the Payroll section follows `payroll.report.view` reach and the other sections follow `organization.report.view` reach; stated in the test cases, rule 3).

## 5. Verification record (2026-12-18, after the last code change)

| Gate | Result |
|---|---|
| `make schema` then `make test-contract` | contract check passed (no API change) |
| `make test-backend` (`check`, `makemigrations --check`, pytest) | 3841 passed in 19 min 20 s (after the review fixes; the changed security, reports and install tests were re-run once more after the last edit: 122 passed) |
| `make lint`, `make typecheck`, `make check-boundaries` | passed; 10 import contracts kept, 0 broken |
| `make check-security` | bandit clean (after replacing a partial `systemctl` path), pip-audit and audit policy passed (no high or critical; the moderate dev-tooling advisories are the accepted ones of `security-architecture.md` 11a), secret scan exit 0 |
| `make check-lockfiles` | lockfiles reproduce the baselines |
| Web: vitest and build | 503 passed; build succeeds |
| Mobile: jest | 845 passed |
| Web journeys (`E2E_WEB_PORT=4273`, API on 8100) | 76 passed, 4 skipped (screenshots) in each of chromium, firefox and webkit, run one after the other on a quiet machine |
| Android: rebuilt debug APK, `timeout 3600 env ORGFLOW_E2E_API_PORT=8200 bash scripts/e2e-mobile.sh` | all 26 flows passed on `emulator-5554` (the first run failed once on an immediate `assertVisible "Partly paid"` right after a payment reversal in `sales-payment.yaml`, which reloads the invoice; the flow now waits for the status with `extendedWaitUntil` and the whole run passed); database connections stayed at 10 (below 60); ports 8081 and 8200 were free before and after |
| `scripts/perf.sh` | no row slower than 500 ms at p95, no `PER-ROW` note; the department report is now measured with a month that has a run: 58 queries, p95 44 ms |
| `scripts/drill-backup-restore.sh` | drill passed with every module on |
| `scripts/rehearse-install.sh` | rehearsal passed with every module on |

Ports 8000 and 4173, the database `orgflow_demo` and the physical phone were not used. No dependency was added.
