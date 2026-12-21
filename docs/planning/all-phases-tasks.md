# OrgFlow: all phases and tasks

Status as of 2026-12-19. Test cases (all written for the ZOJE demo company; accounts in `docs/testing/test-accounts.md`): `docs/testing/test-cases-phase-3-payroll.md`, `test-cases-phase-4.md`, `test-cases-phase-5-finance.md`, `test-cases-phase-6-sales.md`, `test-cases-phase-7-communication.md`, `test-cases-phase-8.md`, `polish-checklist.md`. Updated by Kiro after each milestone. Sources: `docs/product/product-roadmap.md`
(phases) and `docs/product/feature-catalogue.md` (feature IDs). Clients: W = web, M = Android (iOS later).

Legend: **Done** (built, tested, merged into `main`) · **In progress** · **Waiting** (needs a PO decision or
input) · **Planned** (not started).

## Overview

| Phase | Name | Status |
|---|---|---|
| 0 | Discovery, architecture, planning | Done |
| 1 | Core organization platform | Done (PO, 2026-12-14) |
| 2 | HR and workflow foundations | Done (merged 2026-12-15); final Phase 2 review P2-F planned |
| 3 | Payroll | Built, ready for the PO's test (2026-12-16; not merged) |
| 4 | Requisitions, tasks, projects, forms | Built, ready for the PO's test (2026-12-16; not merged) |
| 5 | Finance | Built, ready for the PO's test (2026-12-17; not merged) |
| 6 | Sales and business records | Built on backend, web and Android; reviewed; ready for the PO's test (2026-12-17; not merged) |
| 7 | Communication and collaboration | Built on backend, web and Android; reviewed in three rounds; ready for the PO's test (2026-12-18; not merged) |
| 8 | Reports consolidation and release hardening | Built (reports hub, employee and department reports, hardening sweep, install checks); ready for the PO's test (2026-12-18; not merged). Ubuntu VM and client pilot remain postponed |
| Owner level, ZOJE demo, built-in server address, test accounts | PO decisions 2026-12-19 | Built (branch `feature/orgflow-owner-zoje-demo`, stacked on Phase 8; not merged) |
| Later | Deployment on Ubuntu, iOS app, per-client app builds | Waiting (PO: after the initial phases) |

## Phase 1: Core organization platform (Done)

| Task | Status |
|---|---|
| Repository, tooling, CI scripts, compatibility checks | Done |
| Backend foundation (Django, PostgreSQL), API conventions (INT-01, INT-04) | Done |
| Web app and Android app foundations, redesign (DESIGN.md) | Done |
| Sign-in, sessions, passwords, login history (SEC-03, SEC-06) | Done |
| Organization profile and settings (ORG-01..) | Done |
| Departments (tree, heads) and branches (heads) | Done |
| Employee directory, add employee in steps, automatic codes, job titles, personal contact | Done |
| Reporting line, dotted-line manager, hierarchy suggestions, org chart | Done |
| Users, access levels (roles, scopes, targets), effective access (SEC-01, SEC-02, SEC-05) | Done |
| Module and feature switches | Done |
| Audit log (SEC-07, SEC-08) | Done |
| Android administration parity | Done |
| Install, upgrade, rollback and backup scripts (rehearsed locally) | Done; Ubuntu VM test Waiting |

## Phase 2: HR and workflow foundations (Done)

| Task | IDs | Status |
|---|---|---|
| Files service (uploads, safe downloads, backups) | BR-90..92 | Done |
| In-app notifications | NTF-01 | Done |
| Push notifications through Firebase | NTF-02 | Done (works on the PO's phone) |
| Approval engine: configurable levels, rules, history, inbox | REQ-05..10, SEC-09 | Done |
| Escalation, superiors may decide, top management gives notice, chain of command | PO decisions 2026-12-14 | Done |
| Leave types, holidays, balances, applications, one-calendar request, team calendar, report | LEV-01..05, RPT-03, NTF-05 | Done |
| HR records: admin-configurable fields, documents, history, onboarding checklist | HR-01..05 | Done |
| Attendance: check-in/out with GPS, offline, check-in areas, corrections, shifts, board, report | ATT-01..05, RPT-02 | Done |
| Background jobs and reminders | background-jobs.md | Done |
| Demo company (originally Meghna Trading; replaced by ZOJE on 2026-12-19, see "PO decisions of 2026-12-19") | | Done |
| Leave rules (leave year, carry-forward) | DR-44 | Waiting (assumptions in use) |
| Push-only Firebase key for real servers; shared-key risk reconfirmation | DR-07 | Waiting |
| Phase 2 final review (P2-F) | | Planned |

## Phase 3: Payroll (Built, waiting for the PO's test)

Agreed rules (PO, 2026-12-15): no tax calculation; unpaid leave reduces salary; attendance input precedence
manual > import > Attendance module; monthly pay with earnings and deductions. Payroll never requires the
Attendance module.

| Task | IDs | Status |
|---|---|---|
| Salary components (earnings, deductions; fixed, percentage of basic, per day) | PAY-03..05 | Built |
| Salary structures and assignment to employees, basic salary, history of changes | PAY-01, PAY-02 | Built |
| Payroll period and run: draft, calculate, review, finalize, lock (immutable after finalize) | PAY-06, PAY-07 | Built |
| Attendance inputs: Attendance module, manual entry, CSV and Excel import | PAY-11..14, PAY-21 | Built |
| Import framework: column mapping, validation, preview, errors, history, templates | PAY-15..20, INT-03 | Built |
| Unpaid leave deduction from the Leave module (when enabled) | DR-32 | Built |
| Bonuses and one-off adjustments per run | PAY-04 | Built |
| Payslips (PDF), employee view and download on web and Android | PAY-09 | Built |
| Payroll history and reports, CSV export | PAY-08, PAY-10, RPT-04 | Built |
| Payroll notifications (payslip ready) | NTF-07 | Built |
| Sensitive access: payroll data only for payroll roles, employee sees own payslips | BR-56 | Built |

## Phase 4: Requisitions, tasks, projects, forms (Built, waiting for the PO's test with Phase 3)

| Task | IDs | Status |
|---|---|---|
| Requisition types, creation, attachments, status, approvals through the engine | REQ-01..04, RPT-06 | Built |
| Tasks: create, assign, deadlines, priorities, status, comments, attachments, personal lists | TSK-01..08, NTF-04 | Built |
| Projects: members, tasks in projects, deadlines, progress, reports | PRJ-01..06, RPT-07 | Built |
| Forms: builder, field types, required, attachments, submissions, history, approvals | FRM-01..07 | Built |

## Phase 5: Finance (Backend built; web and Android pending)

Plan: `phase-5-implementation-plan.md`; test cases: `docs/testing/test-cases-phase-5-finance.md`.

| Task | IDs | Status |
|---|---|---|
| Expense claims with categories and receipt photos, approvals, history, reports | FIN-01..06, RPT-05 | Built | Backend built |
| Budgets per department, allocation and utilization | FIN-07..09 | Built | Backend built |
| Employee advances and reimbursements (recorded in Finance, no payroll deduction: DR-31 working assumption) | FIN-10, FIN-11 | Built (advances repaid by recording repayments; no payroll deduction) | Backend built |

## Phase 6: Sales and business records (Built, waiting for the PO's test)

Plan and assumptions: `phase-6-implementation-plan.md`; test cases (one document, cases per role, web and phone): `docs/testing/test-cases-phase-6-sales.md`.

| Task | IDs | Status |
|---|---|---|
| Quotations: customer, items, discounts and taxes, numbering, status and history, revise, convert, expiry job | SAL-01..05 | Built (backend, web, Android) |
| Quotation PDF and quotation report with acceptance and conversion rates | SAL-05, RPT-08 | Built |
| Invoices: draft, issue (frozen in the database too), void, copy, payments with reversing entries, overdue computed | SAL-06..09 | Built (backend, web, Android) |
| Invoice PDF, invoice, aging and sales reports, CSV | SAL-09, RPT-09 | Built |
| Customers and vendors: profiles, contacts, notes, documents, related records, activity | SAL-10..14 | Built (backend, web, Android) |
| Items and tax rates, numbering and company settings | SAL-02, SAL-03 | Built |
| Review round 1: payment reversal under the restricted database role, discount-share tie rule, expiry notice access, catalogue queries, inactive customers, void and line guards in the database, feature gates on reports and activity, empty price, saved tax percent, organization date on the phone | | Fixed (2026-12-17) |
| Review round 2: Android reports for a reports-only user, "customer no longer active" shown as its own message, article in state refusals, web tests for the empty price and the current tax percent, test-case document corrected to the real labels and seed data | | Fixed (2026-12-17) |
| Review round 3: `seed_demo_access_levels` (adds the Sales grants and the Sales Executive level to an existing demo database; idempotent), test-case document order (F6 last), E10 on Surma Tea Estates, inactive-customer test for convert | | Fixed (2026-12-17) |
| Test server `orgflow_demo`: sales migrations 0001 to 0003, `seed_demo_sales`, then `seed_demo_access_levels` (without it no demo account has a Sales menu), then restart of the API, worker and web build | | Waiting for the person who may restart ports 8000 and 4173 |
| Open for the PO: credit notes, fiscal year, Bengali PDF font (DR-17), e-mail delivery, an "Open quotations" card on the phone Home | plan section 14 | Waiting |

## Phase 7: Communication and collaboration (Built; review rounds 1 to 3 fixed 2026-12-18)

Plan and assumptions: `phase-7-implementation-plan.md`; test cases (one document, cases per role, web and phone, setup commands for an existing demo database, background checks): `docs/testing/test-cases-phase-7-communication.md`.

| Task | IDs | Status |
|---|---|---|
| Announcements: organization, department, targeted, attachments, scheduled publishing, read and acknowledgement, status report | ANN-01..05, NTF-06 | Built (backend, web, Android) |
| Messaging: one-to-one, groups, files, polling and push without text, history, edits, moderation of reported messages | MSG-01..05 | Built (backend, web, Android) |
| Documents: folder tree with inherited access, versions, confidential folders, department access, administration right | DOC-01..05 | Built (backend, web, Android) |
| Calendar: personal, department and organization calendars, repeating events, invitations, reminders, Leave and Tasks overlays, ICS export | CAL-01..05 | Built (backend, web, Android) |
| Review round 1, blockers: a reply quote no longer shows what was written before a member joined; an open Android conversation that started empty now polls | | Fixed (2026-12-18) |
| Review round 1, should-fix: department events of an organization-wide manager, conversation list queries, feature gates on list, summary and search, no text in closed reports, reminders after many ended repeating events (keyset batches), invitation list queries, announcement targeting shown to managers only, security audit for folder department changes and moves out of confidential folders, test case F22 | | Fixed (2026-12-18) |
| Review round 1, small items: muted flag private to its owner, mark-read sends the last message shown, phone month grid strings | | Fixed (2026-12-18) |
| Review round 2: a move out of a subfolder of a confidential folder is a security audit entry (inherited confidentiality), reminder test with several batches of live events, reminders are neither sent nor remembered while Calendar is off, Android test for the "before you joined" quote, test-case document corrected to the real data and labels (A2, A3, A12, B7/B19/F28, C6, C7, C10, C15, D15, F21, weekly-meeting answers) | | Fixed (2026-12-18) |
| Test server `orgflow_demo`: migrate as `orgflow_migrator`, the four `seed_demo_*` commands, `seed_demo_access_levels --prefix <module>.` for each module, then restart (setup commands are in the test-case document) | | Waiting for the person who may restart ports 8000 and 4173 |
| Open for the PO: directory rule for the Employee level, "offline" approximation, series-only calendar changes, who audits a move out of a confidential folder (recorded now as a security entry), the folder row count shown to an administrator | plan section 8 | Waiting |

## Phase 8: Reports consolidation and release hardening (Built, 2026-12-18)

Notes and numbers: `docs/planning/phase-8-hardening.md`; test cases (one document, cases per role, plus the hardening checks): `docs/testing/test-cases-phase-8.md`.

| Task | IDs | Status |
|---|---|---|
| Reports hub: reports described by their modules, listed by module, feature and permission | RPT-01 | Built (backend, web, Android) |
| Employee report: headcount, joiners, leavers by department, branch, job title, employment type; CSV | RPT-01 | Built (backend, web, Android) |
| Department report: one department and its sub-departments, a section per module that is on, Payroll only with its own permission; CSV | RPT-10 | Built (backend, web, Android) |
| Performance: scaled demo company (500 people, a year of leave and attendance, 12 payroll runs, 2,000 claims, 3,000 invoices, 20,000 messages) and a timing of every GET endpoint; the payroll run list and payslip lists no longer read the megabytes of run snapshot | | Done: no endpoint over 500 ms, no per-row queries |
| Security sweep: Administrator sees no business data on any route, an Employee-only account sees only its own data, audit masking across modules, every file purpose closed to strangers and the Administrator, formula safety of every CSV export | | Done (tests in `test_security_sweep.py`, no defect found) |
| Install checks: `orgflow_verify_install` covers every module's migrations, the jobs worker, the files directory, the push key and (with `--services`) the systemd units; install rehearsal and backup drill run with all modules on | | Done |
| Installer on the Ubuntu VM, client pilot | DR-13/14 | Waiting (PO: after the initial phases) |

## PO decisions of 2026-12-19: Owner level, ZOJE demo, test builds (Built; not merged)

Branch `feature/orgflow-owner-zoje-demo`, stacked on `feature/orgflow-phase8-hardening`. Decision record: `docs/planning/decision-register.md` Part H.

| Task | Status |
|---|---|
| Built-in **Owner** access level: a second system role that holds every registered permission at organization scope and is re-seeded when permissions change (`authorization-model.md` 6a.3a, BR-29a). The Administrator is unchanged and still sees no business data | Built (backend, web, Android) |
| Only an Owner gives or removes the Owner level, or resets, deactivates or signs out an Owner; both changes are security audit entries; the last active Owner cannot lose the level or be deactivated; `manage.py assign_owner --email` is the bootstrap | Built |
| **ZOJE demo company** replaces Meghna Trading: sewing machinery sales; small China Head Office (7), full Dhaka Office (22), sales-only Chittagong Sales Office (5); 34 people, 20 accounts; every module seed rewritten (leave, HR, attendance, payroll for the Bangladesh offices only, requisitions, tasks, projects, forms, finance, sales, announcements, messaging, documents, calendar) | Built |
| Shamsul is the Owner (account `shamsul`, no employee record); the Chairman is a different person; `admin` stays the Administrator; the Sales Manager level is new | Built |
| Test Android builds carry a built-in server address (`ORGFLOW_DEFAULT_SERVER`, https only): first start goes to sign-in, with a fallback to the server screen and "Use a different server" on sign-in | Built (Android) |
| Test-case documents of phases 3 to 8 and the polish checklist rewritten for ZOJE; `docs/testing/test-accounts.md` lists every account (no passwords), the people tree and the dotted lines | Built (docs) |
| Demo seeds corrected so the scheduled announcement and the Sales folder belong to the Department Head of Sales (Haoran Lin), who holds the publish and folder-create rights; Tanvir Ahmed (Sales Manager level) holds neither | Built |
| Test server database `orgflow_zoje`: seed with `seed_demo_company --passwords-file`, switch the modules on, restart; passwords stay in the PO's environment file | Waiting (done by the person who runs the test server) |

## Open decisions for the PO

| Item | Question |
|---|---|
| DR-44 | Leave year and carry-forward rules (assumptions in use) |
| DR-07 | Reconfirm the shared Firebase key risk; create a push-only key for real servers |
| DR-31 | Are employee advances recovered through payroll? (Phase 5) |
| DR-17 | PDF engine: payslips use a plain in-house PDF writer; a library would give nicer layouts (approval needed) |
| Payroll S1 | Should payroll staff be blocked from changing their own pay, or is the security log entry enough? |
| Payroll rules | Should absent days reduce pay automatically? Should Attendance send overtime? Split a mid-month salary change by days? |
| DR-19 | Labor, tax and invoicing rules per market (tax is out of scope for now) |
| Deferred | Review of unnecessary data on each screen (PO: "not now") |
