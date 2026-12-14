# Decisions Log (memory summary)

Authoritative ADRs: docs/adr/. Open items: docs/planning/decision-register.md. Never edit history; supersede with a new dated entry.

## 2026-12-10: Phase 0 recommendations (all PROPOSED; none ACCEPTED)
| ADR | Recommendation | Differs from PO's candidate? |
|---|---|---|
| 001 | Python 3.12, Django (6.1 then 6.2 LTS), DRF, drf-spectacular | No |
| 002 | React + TypeScript SPA built with Vite, static files on nginx | **Yes** (instead of Next.js) |
| 003 | React Native + Expo SDK 58, one codebase for Android/iOS | No |
| 004 | PostgreSQL 18 (min 16) | No |
| 005 | Modular monolith; PostgreSQL-backed job queue, no Redis/Celery in baseline | **Yes** (Celery/Redis not adopted) |
| 006 | Monorepo with pnpm workspaces + uv | No |
| 007 | Session cookies (web) + opaque rotating tokens (mobile); scoped RBAC | n/a |
| 008 | Module registry in code, state in DB, API/service/job gates | n/a |
| 009 | Single-client self-hosted, systemd + nginx (model CONFIRMED by PO; ADR still PROPOSED pending PO sign-off) | No |
| 010 | REST /api/v1 + OpenAPI, uniform error shape | No |

## Confirmed by PO (master prompt, 2026-12-10)
Single-client self-hosted; no multi-tenancy; no Docker; no microservices; Web+Android+iOS in the roadmap; Payroll independent of Attendance; module availability separate from permissions.

## 2026-12-10: Phase 0 final review (no PO approvals recorded; all items remain PROPOSED/OPEN)
- Review changes recorded as revision notes in ADR-001..010 (no status change). New decision items: DR-40 (module taxonomy; `notifications.push` configurable), DR-41 (refresh grace window), DR-42 (milestone gates).
- Findings: TypeScript 7 incompatible with typescript-eslint/openapi-typescript and Expo's pin (use ~6.0.3); React must be 19.3.0; drf-spectacular lacks declared Django 6.1 support; Django 6.1 needs PostgreSQL 15+.
- Git: commit 5a478a9 exists on main and origin/main (made by the PO after the Phase 0 report). Kiro commits nothing without explicit permission.
- Decision register reorganized into confirmed requirements, recommended-awaiting-approval, needs-PO-input, deferrable.

## 2026-12-10: Revision 2 after PO review of the decision brief (no approvals recorded)
- Proposed (not decided): DR-10f Administrator separation; DR-43 responsibility for installation/upgrades/maintenance/support (no recommendation on the business model). ADR statuses unchanged. Brief: docs/planning/product-owner-decision-brief.md.

## 2026-12-10: PO approvals recorded (source: PO message; log in decision-register.md Part H)
- APPROVED: DR-24 Python 3.12; DR-02 Django 6.1 (Django 5.2 LTS fallback if S1 fails); DR-01 Vite SPA; DR-34 toolchain pins; DR-42 sequential gated milestones; plan 2.4 dependency list (rev 2).
- PO will select the full Xcode before P1-A; Kiro changes no machine configuration. P1-A gate NOT yet authorized; no implementation started. ADR statuses unchanged (PROPOSED).

## 2026-12-10: P1-A execution notes (no new approvals)
- PO instruction recorded: Android priority, iOS out of current scope (C-11 unchanged pending PO confirmation); P1-A authorized. Deviations needing PO acknowledgement: @jest/globals, pnpm js-yaml override, auto-install-peers=false. Moderate audit findings waived (Expo/Jest tooling).

## 2026-12-10: P1-A G1 approved (source: PO message "Approve all" plus written instruction; log in decision-register.md Part H)
- P1-A APPROVED at G1; S5-iOS NOT RUN / DEFERRED (conditional exit). iOS deferred beyond Phase 1, not removed (C-11 long-term direction unchanged). Phase 1 mobile = Android. Web and Android both mandatory; Android higher implementation priority.
- Approved deviations: .npmrc auto-install-peers=false, @jest/globals, root pnpm override for js-yaml. Eight moderate advisories (5 distinct, minimatch/glob via Expo CLI and Jest tooling) accepted; revisit at fixes and Expo SDK upgrades (security-architecture.md 11a).
- Plan revision 3: milestone order A-G, I (Android), H (Web), J, K, L; P1-I depends on P1-G and DR-06 (not P1-H); P1-J needs both H and I approved. P1-B is next and NOT started. ADR statuses unchanged.

## 2026-12-10: Governance reconciliation (documentation only; no new decisions)
- Obsolete pre-G1 statements reconciled (plan opening and approval record, register Part H earlier rows marked SUPERSEDED, P1-A report marked resolved-by-G1, ADR-003 Phase 1 testing wording). Recorded PO scope clarification: invite/server-connection links opened through OS link handling; QR may encode the same link; no in-app QR scanning and no camera dependency in Phase 1. P1-B still NOT started and needs separate written PO authorization. ADR statuses unchanged.

## 2026-12-10: DR-40a approved, ADR-008 ACCEPTED (source: PO instruction; log in decision-register.md Part H)
- DR-40a APPROVED (four categories, four gates, four design rules) with clarifications: platform services are always available as infrastructure, execution and processing depend on enabled consumers, no independent business workflows; `notifications.push` is a feature governed separately by DR-40b (configurable, default on, unchanged). DR-40b and DR-09 approved earlier the same day.
- ADR-008 ACCEPTED with scope limited to DR-40a/40b/09. ADR-005 stays PROPOSED (potential acceptance limited to the modular-monolith decision; DR-03/04/07/17 open). P1-B NOT authorized. The "always running" wording for platform services in earlier memory entries is superseded by "always available as infrastructure".

## 2026-12-11: PO decisions D-1..D-7 and G-1..G-6 recorded (source: PO message of 2026-12-11; log in decision-register.md Part H)
- PR #1 merged (merge commit 9d02342). main protected (PR required, no force push, no required checks). F-05 accepted with conditions; F-02/F-03 (contract generation) and F-12 (cross-spawn, dev-only advisories) authorized as separate PRs; audit policy approved (prod and dev reported separately, waivers with owner and review-by date).
- P1-B scope clarified (manifest, registry, ModuleStateProvider, in-memory provider, four gates, route-declaration enforcement; DB module-state tables, enable/disable, org-level module config, toggle API stay in P1-G). ADR-008 unchanged (ACCEPTED, limited scope). UUIDv7: stdlib helper, no strict monotonicity. P1-B remains NOT started and NOT authorized.

## 2026-12-12: Phase 1 implementation authorized; P1-B implemented (log in decision-register.md Part H)
- PO message of 2026-12-11 authorized P1-B and the remaining Phase 1 milestones, gate reviews in a comprehensive Phase 1 review, no merge to main without PO approval, no production actions. Kiro builds milestones on stacked branches. Phase 2-7 capabilities listed in that message are NOT added without a PO decision. Open DRs still gate P1-D/E/F/I/K.
- P1-B technical choices: `SYSTEM` module for /health and /system/info; `access = PUBLIC | AUTHENTICATED | RequiresPermission(code)`; routes enforced at URLconf load, WSGI start, manage.py check (orgflow.E001) and meta-test; custom import-linter contract `module_interfaces` (only `<module>.interface` across modules); ORGFLOW_ENV defaults to production; tests use backend/tests/settings.py; migration modules.0001 grants orgflow_app DML (default privileges), no DDL.

## 2026-12-12: PO approved the recommended options (log in decision-register.md Part H)
- DR-12 configurable org settings (English first, no hard-coded values); DR-20 tree + one manager; DR-21 (a) one primary dept/branch, no EmployeeAssignment; DR-11 separate employee/user; DR-05 web session + mobile rotating tokens; DR-18 email login, SMTP optional, admin reset always; DR-10 a-f as recommended (union, sub-depts, targets on assignment, org-scope admin, transitive reports, Administrator baseline A/f1/f2 baseline/f3 second account); DR-36 CLI bootstrap; DR-06 shared app (org name on /system/info still open, not exposed). Phase 1 scope unchanged. DR-43 open.

## 2026-12-12: P1-L review fixes (no ADR change)
- Acting on an account that holds the Administrator role (reset password, deactivate, sign out everywhere) needs accounts.admin_role.assign; on an account with sensitive permissions needs accounts.role.grant_sensitive. A holder of a role may narrow but not widen it. Nobody links their own account to an employee. Open policy questions are in decision-register Part I (proposals, not decisions).

## 2026-12-13: Android visual redesign (mobile/, no ADR change)
- Android UI follows DESIGN.md: src/theme.ts (light/dark palettes, Figtree roles via useFonts in app/_layout.tsx), src/ui/* (Screen, AppBar, AuthFrame, Button, TextField, SearchField, SegmentedControl, Avatar, PersonRow, SectionCard, ListRow, Chip, StatusPill, EmptyState, Skeleton, Snackbar, Notice, NavigationBar). Session, discovery, serverUrl and secureStorage are unchanged.
- Navigation: Material 3 bar with Home, People, Organization, Me (app/(app)/(tabs)); employee detail (/employee/[id]) and /password are stack screens. src/navigation.ts: accessFor and tabsFor replace sectionsFor. Organization profile is the About segment (testID section-organization). The server info page moved into Me.
- No new dependencies. expo-splash-screen is not installed, so no splash config. `userInterfaceStyle: automatic` is set in app.json; expo prebuild warns it needs expo-system-ui, but the emulator still follows the system theme. Jest maps lucide-react-native to its CJS build (package.json moduleNameMapper).

## 2026-12-13: Web visual redesign (web/, no ADR change)
- Web follows DESIGN.md: src/styles/{tokens,app}.css (light + prefers-color-scheme dark), Figtree via @fontsource-variable, lucide-react icons. Components: components/{ui,Avatar,Menu,Dialog,Toast,Layout}.tsx; format.ts holds dates, relative time and audit sentences (strings `audit.verb.*`, `audit.noun.*`).
- Nav label "Employees" is now "People"; Departments and Branches stay separate nav items. Sign out is in the account menu; deactivate/reset password/delete use native <dialog> confirms; saves use toasts; module and feature toggles are switches (accessible name = module name, e.g. "Dummy A").
- Menus use the Popover API (top layer, fixed coordinates) and fall back to plain fixed positioning. Employee list "recently joined" is sorted client-side (API orders by name/code only). Table headers are not sticky (no inner scroll container).

## 2026-12-13: Android rework to DESIGN.md revision 2 (mobile/, no ADR change)
- Classic pass: radii 6/8/12, hairline-bordered cards without shadows, white app bar with hairline, underline TabsBar, rectangular SegmentedControl. New UI: charts.tsx (StatStrip, BarList, ColumnChart via react-native-svg), Picker.tsx (searchable bottom sheet; search shown above 7 options), FilterChip, PageHeader.
- Home (people.employee.view): headline tiles, headcount by department (top 5 + Others), 12-month new hires, anniversaries, then You/Reports to/Your team/Shortcuts. New routes: org-chart, department/[id], branch/[id]. Organization rows navigate; the chevron (department-toggle-<code>) collapses. Profile has Job and Contact tabs. People has Department and Branch filter pickers. Country and currency names come from referenceData (src/referenceData.ts).

## 2026-12-13: Web rework to DESIGN.md revision 2 (web/, no ADR change)
- Classic shell (white sidebar, Settings group), centred sign-in card. Every fixed or long list is a searchable ARIA combobox (components/Combobox.tsx; reference data from /reference-data; time zones grouped by region with UTC offset). Roles are "Access levels": plain-language editor with templates over the same grants API (src/access.ts maps answers to grants; unknown grants are kept unchanged). Profile has Personal/Job/Access tabs; Add employee is 3 steps with optional account and access level (employee, then user, then assignment; partial failure points to the Access tab). Dashboard uses /employees/summary with CSS/SVG charts and hidden data tables. New pages: /org-chart, /departments/:id, /branches/:id.
- Link colour token --link (contrast on hover backgrounds). playwright.config honours E2E_WEB_PORT (default 4173) because a stale vite preview held 4173.

## 2026-12-13: PO decisions after device testing (decision-register Part H)
- Ubuntu/deployment/hosting work and tests postponed until the initial phases are finished; do not remind the PO before then. Test locally and on the PO's phone.
- Mobile accepted for now; admin functions on mobile not built yet (scope to confirm). Phase 1 security accepted by the PO; human reviewer not pursued now.
- Approved Phase 1 additions: step-by-step add-department flow; phone fields with country code; employee placement order Branch -> Department -> suggested Manager.

## 2026-12-13: Web phone codes, add department/branch flows, placement order (web/, no ADR change)
- PhoneField (components/PhoneField.tsx, phone.ts): country-code combobox + number; value is E.164, one leading 0 dropped; code defaults to the field's country (branch country) else the organization's country; existing values split by longest calling code. Reads show "+880 1712345678" with tel: links. Without a code the server rejects the number (field error).
- Add department (/departments/new, 3 steps) and add branch (/branches/new, 2 steps) replace the create dialogs (pages/StructureCreate.tsx, shared components/Stepper.tsx); edit dialogs remain. Top level option only with organization-scope department manage.
- Placement order is Branch, Department, Manager (add employee, transfer form). ManagerPicker suggests department head, then people of the department and branch, then same department in other branches, then search. Transfer saves a changed manager with it (transfer, then employee update).

## 2026-12-13: Incident and fix: emulator scripts touched the PO's phone
- While the emulator was booting, unaddressed adb commands in scripts/e2e-mobile.sh and e2e-cross.sh reached the PO's connected phone: they set the developer setting hide_error_dialogs=1 and Maestro installed its driver app (dev.mobile.maestro). Both were reverted the same evening (driver uninstalled, setting deleted; OrgFlow app untouched). Fix: every adb/Maestro call now names the emulator serial (ORGFLOW_EMULATOR_SERIAL, default emulator-5554), refuses non-emulator serials and checks ro.kernel.qemu=1. Verified by running both scripts with the phone attached.

## 2026-12-14: Web: personal contact, reporting line with dotted line, branch head, inline add (web/, no ADR change)
- Add employee step 1 is Personal (first/last name, personal email and phone); work email/phone moved to step 2; sign-in email defaults to work, else personal email. Step 2 has Reports to + optional Dotted-line manager, preselected from GET /employees/manager-suggestions (`recommended`) until the user chooses (a choice, even clearing, is never overwritten). ManagerPicker no longer computes suggestions client-side (hook useManagerSuggestions).
- Departments and branches are chosen with DepartmentSelect/BranchSelect (components/OrgChoice.tsx): typing a new name offers "Add ... as a new department/branch" (Combobox `onCreate`) and opens a small dialog (portal, so it never submits the page form). Shown only with organization.department.manage / organization.branch.manage. Used in add employee, transfer, add/edit department parent. Roles (access levels) are not offered inline (heavy editor).
- Profile: Personal contact section only when the API sends personal_email/phone; reporting line edits both managers; header chip "Dotted line to X". Branch head shown/editable on the branch page and in add-branch. Access editor: people.employee.view_personal ("See personal contact details") is in PEOPLE_ACTIONS and the HR template; a 403 on role save with it shows a specific message.
- Tests: web vitest 81, 21 journeys x chromium/firefox/webkit (incl. branch head + department head dotted-line journey and inline add journey), screenshots spec updated.

## 2026-12-14: Android people and structure administration (mobile/, no ADR change)
- Android now has the web's people and structure administration for users with the matching permissions: add employee (FAB on People; 3 steps: Personal with own email/phone, Job and placement with automatic code preview, inline new job title/branch/department, suggested Reports to + Dotted-line manager, optional OrgFlow access with one-time password), profile actions (edit personal/contact/job, change reporting line, transfer, deactivate with leaving date and replacement manager, reactivate), Access tab (give access, reset password, deactivate/activate account, access levels and their department/branch targets), departments and branches (3-step and 2-step create, edit, heads, deactivate/reactivate with server confirmations).
- Code: `src/admin/*` (api.ts call/useLoad/fieldErrors, data.ts, EmployeeCreate/Edit/Access, StructureCreate/Edit, QuickCreate, PersonPicker, fields, phone.ts mirrors web/src/phone.ts), new building blocks in `src/ui/forms.tsx` (PickerField, PhoneField, DateField calendar sheet, Stepper, ConfirmDialog, SwitchRow, OneTimePassword, Fab, StepActions) and Picker extensions (group headings, server search, "Add ..." create row). Strings in `src/strings.admin.ts` merged into strings.ts. Routes: employee/new|edit, department/new|edit, branch/new|edit.
- Suggestions prefill the manager and dotted-line manager only until the user chooses; a choice (even clearing) is never overwritten. Personal contact is shown and sent only when the API returned it. Copy of the one-time password uses the system share sheet (no clipboard package installed). Inline add rows show only with organization.branch.manage / department.manage; a new department needs a parent (Top level only with organization-wide management).
- Not done: access-level (role) editor and the other web admin pages (users, roles, modules, audit, organization settings) are part 2; Maestro flows admin-create-employee.yaml and admin-create-department.yaml exist but are not wired into scripts/e2e-mobile.sh and were not run.

## 2026-12-14: Android administration part 2 (mobile/, no ADR change)
- Android now has the web's remaining administration areas for users with the matching permissions, reached from an "Administration" section on the Me tab (only the areas the user may open; the 4 bottom tabs are unchanged): organization settings, users, access levels, modules, audit log, login history. Routes under `app/(app)/admin/*`, each wrapped in `src/admin/Guard.tsx` (same permission as the web route).
- Code: `src/admin/{OrganizationSettings,Users,Roles,Modules,Audit}.tsx`, `access.ts` (port of web/src/access.ts incl. people.employee.view_personal; keep in step), `auditFormat.ts` (port of the web audit helpers, no Intl needed), `refOptions.ts` (country, currency, language, time zone lists), `paging.ts` (`useFeed`: page-number and cursor "Load more"), `directory.ts`, `EffectiveAccess.tsx`; `Assignments` of the employee Access tab is reused on the account page. New UI: `src/ui/choices.tsx` (CheckRow, RadioRow). Strings: `src/strings.manage.ts` (merged; `__tests__/manageUnits.test.ts` fails on a duplicate key across the three dictionaries).
- Fixed lists (country, currency, time zone, language, weekdays, reach, module state, outcomes) are chosen, never extended. Differences from the web: read-only profile or settings show as detail rows instead of disabled inputs; the Action filter of the audit log appears once a record type is chosen; paging uses "Load more" buttons; the access-level summary and rights are one scrolling column. The web has no confirmation for module and feature switches, so neither has Android.
- Found in web/src/access.ts `summarize`: with no people access the first sentence has no full stop ("...directory They have no other rights."). Android adds the stop; the web is unchanged (web/ was not in scope).
- Maestro flows `admin-create-user.yaml` and `admin-organization-settings.yaml` exist and were NOT run.

## 2026-12-14: Phase 1 work merged into main (PO "approve")
- PRs #6 to #18 merged in milestone order (retargeted to main, merge commits) and PR #19 (p1o design round). main = 4153952, identical to the tested branch. No force-push, no branch deleted. Milestone approval fields, ADR statuses and the Phase 1 completion / Phase 2 start remain for the PO.

## 2026-12-14: P2-A backend (files, notifications, approvals, leave) on feature/orgflow-phase2-p2a-platform
- New patterns: consumers plug into platform services through registrations made in their `apps.py` `ready()`: `files.interface.register_policy(purpose, FileAccessPolicy)` (attach permission, can_read, can_attach_to) and `approvals.interface.register_subject_handler(subject_type, handler)` (summary, describe, can_view, on_approved/rejected/cancelled). Purposes and subject types are declared in the consumer manifest `consumes`; a startup check (orgflow.E002) fails when a files purpose has no policy. Approval requests snapshot the workflow; one open request per subject (partial unique index). `accounts.user_deactivated` is a new in-process event; approvals subscribes to re-route pending steps (BR-66).
- Tradeoffs: `approvals.workflow.manage` (management category, organization-only) joins the Administrator baseline (28 grants); leave permissions do not (Administrator stays no data viewer). A blocked request is closed by withdrawing it (no admin "retry" yet). Leave ledger and approval history are append-only for the runtime role (migrations leave.0002, approvals.0002, deploy/db-grants.sql). `ORGFLOW_FILES_DIR` is required in production (new config; also ORGFLOW_FILES_MAX_BYTES, ORGFLOW_FILES_ALLOWED_TYPES, ORGFLOW_FILES_ACCEL_PREFIX). Leave working assumptions are DR-44 recommendations, still not PO-decided. Web and Android parts of P2-A are not part of this backend commit.

## 2026-12-14: P2-A web (notifications, approvals, Leave) (web/, no ADR change)
- Routes: /notifications, /approvals (tabs To decide / My requests), /approvals/:id, /settings/approvals (approvals.workflow.manage), /leave, /leave/request, /leave/applications/:id, /leave/team (Calendar, Applications), /leave/report, /leave/settings (types + holidays). These match the links the backend puts in notifications (/approvals/<id>, /leave/applications/<id>, /settings/approvals). Employee profile gets a "Leave" tab (leave.balance.view; adjust with leave.balance.adjust).
- Visibility: Leave nav and pages need the module, the feature (leave.types|applications|balances|reports in /me.modules[].features) and the permission. Approvals nav (with pending count, polled every 60 s and on focus) exists while a consumer module (leaveData.APPROVAL_CONSUMERS, now `leave`) is enabled. The bell shows when notifications.in-app is on. Home gets "Who is away today" (leave.application.view) and "Pending approvals" (only when something waits).
- Code: strings.leave.ts (merged in strings.ts; keys must not collide with strings.ts or strings.more.ts), styles/leave.css, leaveData.ts, components/{Notifications,LeaveBits,LeaveTab,LeaveHome}.tsx, pages/{Notifications,Approvals,ApprovalWorkflows,Leave,LeaveTeam,LeaveAdmin,LeaveReport}.tsx. Notification links are followed only when they are in-app paths. File upload uses filesUpload (purpose leave.attachment); CSV/attachment download goes through apiFetch.
- Tests: leave.test.tsx (35, helpers in test-utils.tsx), 5 new Playwright journeys; scripts/e2e-web.sh seeds employee/manager/hr users linked to employees with E2E leave roles. Approval notification titles come from the engine ("Request approved").

## 2026-12-14: P2-A Android (notifications, approvals, Leave) (mobile/, no ADR change)
- Android has the P2-A features of the web. Bell with unread badge in the tab app bars (`Screen trailing`; count polled every 60 s in the foreground and on resume via `UnreadProvider` in `app/(app)/_layout.tsx`; no push). Routes: /notifications, /approvals, /approval/[id], /admin/workflows, /admin/workflow/[key], /leave, /leave/request, /leave/application/[id], /leave/types, /leave/type/new|[id], /leave/holidays, /leave/report. Employee profile has a Leave tab. Home cards: pending approvals, my leave, who is away today. Me tab has a "Leave and approvals" section; Approval workflows is under Administration.
- Visibility: `src/features.ts` (feature on + permission). Notification links (web paths) map to mobile routes by `routeForLink`. The requester's outcome notification is titled "Request approved" by the engine.
- Differences: no attachment upload (a type that requires one shows "Attachments can be added on the web" and submit is disabled); the report CSV goes through the system share sheet; team calendar is a list by day (14-day pages).
- Tests: 200 jest (33 new), Maestro `leave-request-and-approve.yaml` wired into scripts/e2e-mobile.sh (9 flows pass). `structure.yaml` now scrolls to "Technology" (it sits below the fold on the emulator).

## 2026-12-14: P2-A review fixes (no ADR change; assumptions recorded in phase-2-implementation-plan.md section 5)
- New patterns: `ApprovalSubjectHandler.approve_permission` (a user or role named in a workflow must hold it; Administrator role and the saving user are refused; role approvers resolve through `accounts.interface.holders_reaching`: assignment targets plus the role's grant scope against the requester); handler callbacks receive the acting user; `approvals.interface.lock_open_request` fixes the lock order request -> subject -> employee; steps carry `closed`; saving a workflow retries blocked requests.
- Leave: carry-forward is corrected by further `carry_forward` ledger entries (constraint `uniq_leaveledger_grant` now covers entitlements only, migration leave.0003); started approved leave is shortened (`leave_application.shorten`); apply-again once per rejected application (`can_resubmit`); types and holidays are readable while types, applications or balances is on.
- Files: per-person cap on unattached uploads (config `ORGFLOW_FILES_UNATTACHED_MAX_COUNT/BYTES`, error `UPLOAD_LIMIT_REACHED` 429); `FileAccessPolicy.can_attach_to` is now enforced in `link()`; downloads carry a sandbox CSP.
- Deploy: files directory is a writable path of orgflow-web, `orgflow-purge-files.timer`, nginx 12 MB upload location and internal `/protected-files/` location (tested in scripts/rehearse-install.sh), backups archive the file store (`--files-dir` on restore and verify). `scripts/e2e-web.sh` honours `E2E_WEB_PORT`.
- Web/Android: Approvals needs the consumer's feature (web nav; Android already did); Android shows Waiting only for open steps, a web-attachment hint, level reordering and Apply again.

## 2026-12-14: Approval escalation, superiors and leave notices (PO decision, decision-register Part H row 13:57; BR-61/64/66 amended)
- Engine (approvals): organizational rules that point at a person without an active account walk up the manager chain (`resolve_levels`, `Resolved(user, escalated_from, reason)`); steps carry `decided_as` (approver | superior | notice), `escalated_from`, `escalation_reason`; `approver` is nullable for a notice. Any active user above the requester (manager chain) may see and decide the current level (also a blocked one); `inbox?scope=team` lists such requests, the assigned inbox and pending count are unchanged and carry `team_count`. `is_superior` is part of `_is_involved` (detail, comments) and of `is_approver`/`is_participant` (so the leave handler shows balance and attachments). Migration approvals.0003 (uniqueness now includes `decided_as`).
- Notices: workflow field `notice_only_role_ids` (Administrator refused) plus "no line manager" make a requester notice-only. `submit` records the request approved at once (`ApprovalRequest.is_notice`, step `decided_as=notice`, audit `approval_request.notice`) and calls the handler's optional `on_notice` (leave: book, tell manager and holders of leave.application.manage). Leave preview returns `notice_only`; applications return `is_notice`. Demo seeds write the workflow directly through `approvals.interface.seed_notice_only_roles` (called by `seed_demo_leave --notice-role-id`).
- Tradeoff: people with no line manager who are not top management (for example the first employee of a small installation) now give notice instead of being blocked. Rules `user` and `role` are not escalated.

## 2026-12-14: Review round on superiors and notices (no ADR change; docs in BR-61/BR-64, authorization-model.md section 8, phase-2 plan section 5)
- `approvals.decide(..., level)` is level-guarded: clients send the level they showed; a different current level is 409 (a late click never lands on the next level). A superior (not an assigned approver) must send it. A superior decides one level only and never after deciding an earlier level of the same request; superiors count only while the request is open (a superior who decided keeps access through their step). Bypassed assigned approvers get `approval.superseded`.
- Notices are opt-in per subject handler (`on_notice`); a workflow manager cannot list an access level they hold (`SELF_NOTICE`); workflow bodies show `holders` per notice role. Leave notice audit carries `context.notice`; the notice goes to the first manager up the line with an account. Migration approvals.0004 adds db defaults (code-rollback safe). Escalation reason `inactive_employee` when a head left but kept an account.
- Wording to confirm with the PO: Part H row 13:57 says escalation goes up the requester's line; implemented up the line of the person the rule points at (the PO's words, BR-61a).

## 2026-12-14: Review round 3 on superiors (no ADR change; docs in BR-61, authorization-model.md section 8, phase-2 plan section 5)
- A user who decided a level as superior is "barred" for the rest of that request: later levels that name them (organizational rule, user rule, role) skip them. Organizational rules continue up the line (escalation reason `decided_earlier`); otherwise the level blocks and a higher superior may decide. A superior who arrives after the request closed gets 409 (not 404). Saving a workflow refuses only newly listed notice roles the saver holds. `reroute_steps_of` touches only current-level steps. Leave notice links go only to recipients who may open the application.
- Open for the PO (phase-2 plan section 5, S3): may a superior decide a level whose assigned approver is above them or outside their line? Implemented as the register row reads (yes).

## 2026-12-14: P2-A approved and merged into main (PO "approve and merge both phase to master")
- Phase 2 milestone P2-A (files, in-app notifications, approvals engine with escalation, superiors and leave notices, Leave, seed_demo_company) merged into main by PR. Open: escalation line for head rules, DR-15, DR-44, DR-47.
