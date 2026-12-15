# Backlog (memory summary)

Detail: docs/product/feature-catalogue.md, docs/planning/phase-1-implementation-plan.md.

| Phase | Name | Status |
|---|---|---|
| 0 | Discovery, architecture, planning (docs) | Documentation complete 2026-12-10; awaiting PO review |
| 1 | Core Organization Platform | Proposed; blocked on PO decisions DR-01, 02, 05, 06, 10, 11, 12, 18, 20, 21, 24, 36 |
| 2 | HR and workflow foundations (files, notifications, approvals, employee detail, attendance, leave) | Proposed |
| 3 | Payroll | Proposed |
| 4 | Requisitions, tasks, projects, forms | Proposed |
| 5 | Finance | Proposed |
| 6 | Sales and business records | Proposed |
| 7 | Communication and collaboration | Proposed |
| 8 | Reports consolidation and release hardening | Proposed |

Phase 1 acceptance criteria: see phase-1-implementation-plan.md section 9.
Append status changes below with date.

- 2026-12-10: Phase 0 documents created (see docs/planning/phase-0-report.md). No code exists.
- 2026-12-10: Phase 0 final review complete (docs only). Phase 1 plan reissued with strictly sequential milestones P1-A..P1-L, each with scope, dependencies, deliverables, tests, security, verification commands, exit criteria and a PO gate. Awaiting PO decisions (decision register Parts B, C) and gate approval for P1-A.
- 2026-12-10: Plan revision 2 (P1-A spikes S1..S8, Xcode prerequisite, finalized dependencies, Administrator separation tests). Still awaiting PO decisions and approval; P1-A not started.
- 2026-12-10: PO approved the P1-A decisions and dependency list; awaiting the PO's explicit authorization of the P1-A gate (and Xcode selection by the PO). Phase 1 not started.
- 2026-12-10: P1-A executed on branch feature/orgflow-phase1-p1a (Android + web + backend skeleton, spikes S1-S8 except S5-iOS not run per PO instruction). Report: docs/planning/phase-1-milestone-reports/P1-A.md. Awaiting PO G1 decision, confirmation of the iOS conditional exit, and acknowledgement of dependency deviations. P1-B not started.
- 2026-12-10: P1-A approved at G1. Next: P1-B (not started; needs PO to review/commit the governance update and authorize in writing). Order now P1-I (Android) before P1-H (Web).
- 2026-12-10: Governance documents reconciled after G1 (see decisions-log). P1-B not started; awaiting PO review/commit and separate written authorization.
- 2026-12-11: PR #1 merged. Maintenance PRs authorized (docs reconciliation, F-02/F-03, F-12). P1-B still NOT started and NOT authorized; needs separate written authorization.
- 2026-12-12: PRs #2, #3, #4 merged (761bfa5, 0c20f74, f562b2d). F-12 docs reconciled (remediation merged; closure awaits PO). P1-B still NOT started and NOT authorized.
- 2026-12-12: P1-B implemented on feature/orgflow-phase1-p1b (report P1-B.md, 167 backend tests). Next: P1-C (audit). P1-D needs DR-12/20/21/11 from the PO.
- 2026-12-12: P1-C implemented on feature/orgflow-phase1-p1c (stacked on P1-B; 191 backend tests). P1-D blocked on PO answers DR-12, DR-20, DR-21, DR-11.
- 2026-12-12: PO approved the recommended options (DR-05/06/10/11/12/18/20/21/36; Part H). P1-D implemented on feature/orgflow-phase1-p1d (stacked; 231 backend tests). Next P1-E.
- 2026-12-12: P1-E implemented on feature/orgflow-phase1-p1e (289 backend tests; demo-auth.sh). Next P1-F.
- 2026-12-12: P1-F implemented on feature/orgflow-phase1-p1f (F.1 5fa4005 then F.2; 598 backend tests; demo-admin.sh). Seed roles await PO (G2). Next P1-G.
- 2026-12-12: P1-G implemented on feature/orgflow-phase1-p1g (652 backend tests; demo-modules.sh with 2 gunicorn workers). Next P1-I (Android).
- 2026-12-12: P1-I implemented on feature/orgflow-phase1-p1i (51 mobile tests; Maestro E2E on emulator passed; release manifest INTERNET only). PO: expo-doctor patch drift (expo 58.1.3, expo-router 58.1.0). Next P1-H (web).
- 2026-12-12: P1-H (web) implemented on feature/orgflow-phase1-p1h (654 backend, 20 web tests; 11 Playwright journeys with axe pass; CSP in served build). Default roles created at bootstrap (PO). Permissions API now returns organization_only. Next P1-J.
- 2026-12-12: P1-J implemented on feature/orgflow-phase1-p1j (665 backend tests; scripts/ci.sh local pipeline, gate-proofs 7/7, perf all p95 < 15 ms on dev machine, cross-client E2E passed, N+1 fixed). Open: DR-23 (CI host), pytest-cov dependency (PO). Next P1-K (needs VM and DR-43).
- 2026-12-12: P1-K built and rehearsed locally on feature/orgflow-phase1-p1k (674 backend tests; deploy/ templates, orgflow_verify_install, release build, upgrade/rollback with auto switch-back, age-encrypted backups, nginx tested). NOT complete: needs PO-provided Ubuntu 24.04 VM, DR-43, domain/cert decision, `age` confirmation. Next P1-L.
- 2026-12-12: P1-L review done on feature/orgflow-phase1-p1l (685 backend, 20 web, 52 mobile tests). Three reviewer agents found 1 High (fixed), 9 Medium (7 fixed). Phase 1 NOT ready for sign-off: acceptance item 11 (Ubuntu VM install) unmet; human reviewer not yet named. Next: PO provides VM, names reviewer, decides Part I items; G2 reviews; merge the PR stack in order (#6..#15, then P1-L).
- 2026-12-13: Hardening round on feature/orgflow-phase1-p1m-hardening (691 backend, 20 web, 53 mobile; 13 web journeys pass in Chromium, Firefox, WebKit; Android flows and cross-client re-run on emulator: pass). Fixed Z-07, Z-08, Z-09, A-03, A-04, O-06, O-07, responsive layout. Still blocked: Ubuntu VM (criterion 11), human review (12), PO decisions (Part I).
- 2026-12-13: Development completion on feature/orgflow-phase1-p1n-completion (f34824e; 693 backend, 26 web, 60 mobile; 14 web journeys x3 browsers; 4 Maestro flows and cross-client pass on emulator). Added Android org/departments/branches/direct reports (catalogue M read), web reset-password pages (DR-18 a), display-name edit, sign out everywhere; Z-13, A-10. Report: PHASE1-DEVELOPMENT-COMPLETION.md. Deferred: physical device, Ubuntu VM, human review; PO decisions open.
- 2026-12-13: Android client visual redesign done in the working tree (not committed): 72 mobile tests, typecheck, eslint and prettier pass; emulator screenshots in /tmp/mobile-shots. Maestro flows smoke, structure and cross-1 updated for tab navigation; lead runs e2e.
- 2026-12-13 (PO, deferred "not now"): review what data each screen shows; the PO finds some of it unnecessary. Do a data-relevance pass per screen (web + Android) before or early in Phase 2. PO will approve Phase 2 only after Phase 1 is completely done, and wants a written list of Phase 2 work before it starts.

## 2026-12-14: employee code and job titles (PO request) - Done
- Employee code is automatic and sequential (E00060 -> E00061); "Enter a code myself" allows a typed code. Server assigns under an advisory lock.
- Job title is chosen from a shared list; a typed new title is added once (case-insensitive) and offered to later onboarding. Backfilled from existing employees.
- Verified: backend 736, web 67, mobile 86, journeys 19/19 in Chromium/Firefox/WebKit. Commit 90e5cd3 on feature/orgflow-phase1-p1o-design. Live test env migrated (people.0003) and restarted.
- 2026-12-14: Android administration part 2 done in the working tree (organization settings, users, access levels, modules, audit log, login history; Administration section on Me). 167 mobile tests, typecheck, eslint, prettier pass; Maestro flows written, not run. Part of the PO request "Android gives admins the same features as the web".
- 2026-12-14: PO round done for testing (not merged): personal contact at onboarding (people.employee.view_personal, sensitive), add-new on job title/department/branch/parent lists, branch head, dotted-line manager + hierarchy suggestions (GET /employees/manager-suggestions), Android admin parity (people, structure, organization settings, users, access levels, modules, audit, login history). Verified: backend 753, web 81, mobile 167, journeys 21/21 x3 browsers, Maestro 8/8 on emulator (scripts/e2e-mobile.sh now runs 4 admin flows; ORGFLOW_E2E_API_PORT). Test env: migrated, department/branch heads set to the earliest employee, HR Officer given view_personal (direct DB grant, not audited); release APK installed on the PO's phone. Merge only after the PO tests.
- 2026-12-14: Phase 2 started (PO). P2-A built on feature/orgflow-phase2-p2a-platform (pushed, not merged): files, in-app notifications, approvals engine, Leave (types, holidays, balances, applications, team calendar, report) on web and Android. Two review rounds (blockers B1 approver self-assignment/Administrator, B2 role-target scope fixed). Verified: backend 1139, web 125, mobile 208, journeys 27/27 x3 browsers, Maestro 9/9, rehearsal and backup drill. Test env: migrated, Leave enabled, leave grants added to Employee/Line Manager/Department Head/HR Officer roles, staff@ (Nadia) now reports to head@ (Tanvir). Open for PO: DR-44 working assumptions, DR-15, organizational approvers who are Administrators (review item 7).
- 2026-12-14: P2-B HR records backend built on feature/orgflow-phase2-p2b-hr (configurable fields, documents, employment history, onboarding; 1511 backend tests). Web and Android screens and the add-employee integration (GET /hr/fields?onboarding=true, POST /hr/values/validate, PUT /hr/employees/<id>/values) still to do.
- 2026-12-14: P2-B built on feature/orgflow-phase2-p2b-hr (pushed, not merged): approvals chain of command (pass up when the approver is on leave or has no account; hourly reroute timer), Android attachments (expo-document-picker, expo-file-system, expo-sharing; PO approved), HR module with admin-configurable fields (14 types, required, onboarding, private, self-edit), documents, employment history, onboarding checklists, web and Android. Three review rounds, final PASS. Verified: backend 1540, web 211, mobile 318, journeys 34/34 x3, Maestro 11/11. Test env orgflow_demo migrated, HR enabled, HR grants added, seed_demo_hr run. Open for PO: stray file links before the fix (dev data only), DR-44, DR-15.
- 2026-12-15: P2-D Attendance backend built on feature/orgflow-phase2-p2d-attendance (committed, not pushed): check-in/out with offline queue and geofence flags, corrections through approvals, shifts and assignments, board, history, monthly report, CSV and payroll inputs, auto-close timer, demo seeds. Web and Android parts and P2-E (jobs and reminders) still to do.
- 2026-12-15: P2-D Attendance (backend, web, Android) and P2-E jobs and reminders built on feature/orgflow-phase2-p2d-attendance (committed, not pushed): in-house job queue and worker, periodic jobs replace three timers, failed-jobs list with retry (web, Android), reminders (approval waiting, onboarding, expiring documents, check-out). Push not built (DR-07/DR-47 pending). Verified: backend 1829 (before the last small edits; jobs and reminders re-run), web 249, mobile 401, journeys 40 x 3 browsers, Maestro 13 flows, install rehearsal with worker.

