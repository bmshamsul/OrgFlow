# Phase 2 Implementation Plan: HR and Workflow Foundations

Status: WORKING PLAN (written by Kiro, 2026-12-14). The PO declared Phase 1 complete and asked Kiro to start Phase 2 on
2026-12-14 (decision-register.md Part H). Items marked **OPEN** below are not decided; where work must proceed, the
listed working assumption is used and stays reversible.

## 1. Scope (from product-roadmap.md and feature-catalogue.md)
| Area | Catalogue items | Clients |
|---|---|---|
| File storage (platform `files`) | BR-90 to BR-92 | used by HR documents, leave attachments |
| Notifications (platform `notifications`) | NTF-01 in-app, NTF-02 push, NTF-03 approval, NTF-05 leave | W, M |
| Approval engine (platform `approvals`) | REQ-05 to REQ-10 (engine part), BR-60 to BR-66, SEC-09 | W, M |
| HR records (optional `hr`) | HR-01 profiles, HR-02 personal and employment information, HR-03 documents, HR-04 history, HR-05 onboarding checklist | W, M |
| Leave (optional `leave`) | LEV-01 to LEV-05, RPT-03, NTF-05 | W, M |
| Attendance (optional `attendance`) | ATT-01 to ATT-05 | M (W optional) |
| Background jobs (platform `jobs`) | background-jobs.md | needed by push and scheduled work |

Out of scope: payroll (Phase 3), requisitions (Phase 4), anything in "Future scope". iOS stays deferred.

## 2. Milestones (in order; each ends with a report and the PO's test)
| Milestone | Content | Depends on decisions |
|---|---|---|
| **P2-A Platform services with Leave as first consumer** | `files` (local disk behind a `FileStorage` interface, purpose registry, authorized download), in-app `notifications` (store, list, read state, unread badge, web and Android), `approvals` engine (workflow definitions with levels, approver rules: user, access level, line manager, department head, branch head; submit, approve, reject with comment, history, inbox; BR-60 to BR-66), web and Android inbox. Platform services are invisible without an enabled consumer (module-architecture.md 0), so Leave (P2-C content) is built in the same milestone to make them usable and testable. | DR-15, DR-44 (working assumptions: the recommendations below) |
| **P2-B HR records** | Employee profile extension, personal and employment information (private fields under a sensitive permission), documents (on `files`), employment history (from audited placement, job and manager changes), onboarding checklist templates and per-employee checklists. | DR-45 (HR fields) |
| **P2-C Leave** | Built with P2-A: leave types, holidays calendar, balances (yearly entitlement, carry-forward), applications on the approval engine, cancellation, history, leave report, notifications. Remaining leave polish after the PO's test. | DR-44 (leave rules) |
| **P2-D Attendance** | Mobile check-in and check-out, history, correction requests on the approval engine (originals kept, BR-41), basic shifts, basic report. | DR-27 |
| **P2-E Jobs and push** | Background job runner, push delivery (`notifications.push`, minimal payloads, BR-99), scheduled reminders. | DR-07, jobs library |
| **P2-F Phase 2 review** | Security and authorization review, cross-client E2E, performance check, report. | none |

Every milestone delivers backend, web and Android together, with tests (pytest, vitest, jest, Playwright, Maestro),
authorization matrix entries and audit for every write.

## 3. Decisions needed (recommendations by Kiro; not decided)
| # | Question | Recommendation | Needed by |
|---|---|---|---|
| DR-15 | File storage | Local disk on the server behind a `FileStorage` interface; nginx `X-Accel-Redirect` for downloads; size and type limits per installation. | P2-A (working assumption) |
| DR-44 | Leave rules | Per leave type: yearly entitlement, leave year = calendar year, optional carry-forward cap, half days allowed, days counted exclude the organization's weekly off days and holidays, no negative balance unless the type allows it, default approval = line manager. | P2-C |
| DR-45 | HR fields | Personal: date of birth, gender, marital status, nationality, national ID, present and permanent address, emergency contacts. Employment: employment type, probation end, confirmation date, work location notes. National ID, date of birth and emergency contacts are private (sensitive permission). | P2-B |
| DR-27 | Attendance details | GPS position recorded at check-in and check-out (with the user's permission); optional geofence per branch that flags, not blocks; no selfie; offline check-in queued and sent later with the device time; web check-in off by default, configurable. | P2-D |
| DR-07 | Push delivery | Expo push service with minimal payloads (type and id only, BR-99); needs a Firebase project for Android owned by the PO; organizations may switch push off (`notifications.push`). | P2-E |
| DR-46 | Background jobs library | Procrastinate (PostgreSQL queue, no Redis) after the spike in background-jobs.md section 7. New dependency. | P2-E |
| DR-47 | New mobile dependencies | `expo-document-picker` (P2-B documents), `expo-location` (P2-D), `expo-notifications` (P2-E). | when the milestone starts |

## 4. Working rules (unchanged from Phase 1)
- Branches stack per milestone (`feature/orgflow-phase2-p2a-platform`, ...). Nothing merges into `main` without the PO's approval.
- No new dependency without the PO's approval (DR-46, DR-47).
- Platform services are consumer-gated (module-architecture.md section 0): with no consuming module enabled, they show nothing and accept nothing.
- Organizational assignment is not access; the approval engine resolves approvers by rule but grants no data access beyond the request it shows.

## 5. Working assumptions of P2-A (implemented; not decided by the PO)
**PO decision of 2026-12-14 (decided; decision-register.md Part H, row 2026-12-14 13:57) and how it is implemented.** The assumptions below that it touches are amended by it.
- Escalation (BR-61, BR-66): when a level's rule (line manager, department head, branch head) points at an employee without an active account, the level goes to the first employee up that person's manager chain who has an active account and is not the requester. The step keeps `escalated_from` and `escalation_reason = no_account`; the history says "Sent to X because Y has no account". The same walk is used when an approver is deactivated and when a blocked request is retried. Rules `user` and `role` are not escalated (a named person or access level is a deliberate choice); a request with such a level and no reachable holder stays blocked, but a superior can decide it.
- Superiors (BR-61): every active account above the requester on the manager chain (transitive, up to the owner) may see the request and decide its current level, including a blocked one. The decision is a step with `decided_as = superior`; the other open steps of the level are closed. A person assigned as approver who is also a superior decides as the approver. The requester and the person who submitted the request never decide (BR-63). `GET /approvals/inbox?scope=team` lists open requests of people below the user that are not assigned to the user; the assigned list (and the pending count) are unchanged and carry a separate `team_count`. A superior sees the request through the subject handler as an approver does (for leave: the details, attachments and the balance), nothing else about the employee.
- Notices (BR-64): `notice_only_role_ids` on the workflow (access levels, never Administrator, edited with the workflow) and "no line manager" make a requester notice-only. Submitting records the request as approved at once; leave is booked; the line manager and the holders of `leave.application.manage` reaching the employee get "X will be on leave". The leave preview answers `notice_only`; clients say "Leave notice" and show "Your leave is recorded and your team is informed; no approval is needed." A cancelled or shortened notice leave behaves like approved leave (nobody is told as a decider, as there was none).
- Seed: `seed_demo_company` lists the Management access level as notice-only (the Chairman and the Managing Director) and gives Ripon Das (`syl.ops`) a line manager without an account (Babul Mia), so his leave escalates to `syl.manager`.
- Review round (same day): a decision names the `level` the person saw and is refused with 409 when the request has moved on; a superior decides one level only and only while the request is open; a superior who decided keeps access through their own step; bypassed assigned approvers get "A superior decided this request"; notices are opt-in per handler (`on_notice`); a workflow manager cannot list an access level they hold (`SELF_NOTICE`) and sees how many people hold each listed level; the leave audit entry of a notice carries `context.notice`; the notice goes to the first manager with an account. Migration approvals.0004 adds database defaults so 0003 stays code-rollback safe.
- Superior limits (review rounds): a superior sees and decides only while the request is open, one level only, and always names the level shown (409 when it has moved on; 409, not 404, when the request closed a moment before). Someone who decided a level as superior is passed over at later levels (`escalation_reason = decided_earlier`; blocked when nobody is above). Saving a workflow keeps notice roles already listed even when the saver holds them; only newly added ones are refused. The leave notice link goes only to recipients who can open the application.
- Open for the PO (S3): may a superior decide a level whose assigned approver is above them or outside their line (for example a department head or HR role)? Implemented as the register row reads (any superior may, at any time). If the PO means the narrower rule, the superior path would be limited to levels whose open approvers are all below the superior, or that are blocked.
- Wording to confirm with the PO: the register row says escalation goes to "the next superior up the requester's reporting line"; the PO's own words ("Mr. X superior") and BR-61(a) go up the line of the person the rule points at. They differ for department-head and branch-head rules (a head is not always on the requester's own line). Implemented as the PO's words and BR-61(a) read.
- Open for the PO: a person with a manager who is inactive keeps working through the manager chain (an inactive middle manager is skipped); a notice for an employee whose line manager has no account is not escalated (the manager is simply not told).

Recorded after the P2-A code review (DR-44 and the approval engine). They stay assumptions until the PO decides.

**DR-44, leave rules**
- Carry-forward follows the earlier year. When a year is first used, the year before is brought up to date first (its own yearly entitlement is granted if it has history but no entitlement), then the carry (up to the type's cap, never negative) is added. Whenever the earlier year's balance changes later (an adjustment, a cancellation, a refund), one corrective `carry_forward` ledger entry is appended to the next year, and so on for the years after it. The ledger stays append-only; a year's carried days are the sum of its `carry_forward` entries. Days already used from a carry that later shrinks can leave the balance below zero; that is shown, not blocked.
- Automatic entries (yearly entitlement, carry-forward and its corrections) are audited with the system as actor (`leave_balance.entitlement`, `leave_balance.carry_forward`).
- Approved leave that has already started is shortened, not cancelled, and only a manager can do it: it ends the day before the cancellation (its start date when it started today) and only the days after that return to the balance. Leave that started on an earlier day gives today back, even on its last day (it then ends yesterday); leave that started today keeps today as taken. Leave that is over, and a single day that has started, has nothing left to cancel (409). The change is audited as `leave_application.shorten`; the employee and the approvers are told.
- Leave dates must lie between the years 2000 and 2100.
- Reports count the days stored on each application (what was granted); only an application that straddles the report period is counted again, for the days inside the period.
- A rejected application can be applied for again once (BR-65): the new application is linked to it; a second resubmission of the same application is refused. A rejected resubmission can itself be applied for again.
- Leave types and holidays can be read while any of the features `types`, `applications` or `balances` is on (applying and balances need the list). Changing them needs `types`.
- The balance shown in an approval request goes to the employee, to the people asked to decide it and to holders of `leave.balance.view` whose scope reaches the employee.

**Approval engine**
- Approvers are fixed when a level opens: people who gain a role later are not added to a level that is already waiting; people who lose it are replaced only when deactivated (BR-66).
- Who can be named an approver. A level that names a person (`user`) or an access level (`role`) must name someone allowed to approve that kind of request: the consumer declares an approve permission (`leave.application.approve`, a business permission with scope). A named user must hold it (any scope) when the workflow is saved; when the level opens, the user is asked only for requesters inside their scope of the permission (organization: everyone; department, branch, reports: that range; own: nobody), so a request with no reachable approver is blocked (BR-64); a named access level must grant it. The person saving a workflow cannot name themselves, and the built-in Administrator access level cannot be named (it is not a data viewer).
- Organizational approvers (line manager, department head, branch head) follow the requester's place in the organization by design (BR-61) and need no permission.
- An access level approver is asked only when the holder's assignment of that role reaches the requester: no access targets, or a target containing the requester's department (with sub-departments when the target includes them) or branch, and the role's grant of the approve permission reaches the requester under its own scope (organization: everyone; department or branch: the holder's own range, or the assignment's targets; own or reports: only when the requester is in it).
- A request blocked for lack of an approver (BR-64) is retried whenever the workflow of its kind is saved: it adopts the saved workflow when that still has the level it is stuck at, and nobody is notified again if it stays blocked. A blocked request can also be withdrawn.
- While a consuming module or feature is off, its requests disappear from the inbox, the history and the pending count; nothing is notified (BR-98); requests stay as they were and return when it is switched on.
- Uploads: at most 20 unattached files or 100 MB per person within 24 hours (`ORGFLOW_FILES_UNATTACHED_MAX_COUNT`, `ORGFLOW_FILES_UNATTACHED_MAX_BYTES`), then `UPLOAD_LIMIT_REACHED` (429). Unattached uploads are removed after 24 hours by `orgflow-purge-files.timer`.
- Android shows attachments of an approval as a hint to open them on the web; opening and uploading attachments on the phone needs a document picker and a file viewer (DR-47).

- Access targets: the access-level approver rule applies a holder's assignment targets even to an organization-scope grant (stricter than the general scope resolution, which ignores targets for organization scope). Requests that lose their approver while Leave is off stay blocked until a workflow of their kind is saved.
- Lowering a leave type's carry-forward cap does not change entries already booked; adjust the balance by hand.

## 6. Chain of command and Android attachments (PO decision 2026-12-14 17:42)

Implemented on `feature/orgflow-phase2-p2b-hr` before the HR work:
- `ApprovalLevel.when_unavailable` (`pass_up` default, `wait`). Availability comes from providers registered in `approvals.interface.register_availability_provider(module, provider, feature=...)`; Leave registers one (approved, full-day leave covering today in the organization time zone). Rule `user` and `role` levels pass up as well: holders of an access level who are away are only dropped while another holder is present.
- Assumptions (not asked of the PO): a half day does not make someone unavailable; when everybody above is away too the level stays with the approver instead of blocking; an open level is moved by the hourly `approvals_reroute_unavailable` command (`orgflow-approvals-reroute.timer`, `OnCalendar=hourly`, so leave that starts mid-day in the organization time zone is caught within the hour) or when leave is approved for the approver (event `leave.application_approved`). The command does not run for levels set to `wait`.
- Android: `expo-document-picker`, `expo-file-system`, `expo-sharing` (approved). Upload goes through `SessionManager.postForm` (XMLHttpRequest with the session token and one token refresh; React Native `Request` cannot carry file parts), download through the same client into `cache/attachments/<file id>/`, then the system share sheet. The Maestro leave flow attaches a PDF through the system chooser.

## 7. Working assumptions of P2-B (implemented; not decided by the PO unless stated)

HR records are an optional module (`hr`: features profiles, documents, history, onboarding). Profile fields are data, as the PO decided on 2026-12-14. The following were assumed and are open for the PO to confirm or change:
- `hr.field.manage` (fields, sections, document types, onboarding templates) is a **sensitive**, organization-only permission and is **not** in the Administrator baseline, because whoever manages the definitions decides which fields are private. The Administrator can read definitions (they hold no personal data) but cannot change them. Making a private field or document type ordinary also needs `hr.private.view` (fields) or `hr.document_private.view` (document types) for the whole organization; every change of `private` is a security audit entry.
- Private data: `hr.private.view`, `hr.private.update` and `hr.document_private.view` are sensitive. Updating a private value needs both update and view. Saving values does not include reading them back: the profile is returned only to a caller whose `hr.profile.view` reaches the employee.
- Employees always see their own HR profile, **their own HR notes and their own private documents** (it is their data); they edit only fields marked `employee_can_edit`, never files.
- Audit: every value of `hr_profile.update` is masked (the entry records which fields changed, never what they held), so the Administrator's audit view shows no HR value.
- A file value belongs to one stored file. Clearing or replacing it retires the old file (it cannot be downloaded by anyone) and its content is deleted after the change commits.
- Required fields are enforced at onboarding and for the sections being saved, never retroactively (a completeness summary shows what is missing). An option or field in use is retired or made inactive, never removed.
- Work location notes are not seeded as a field; an installation that wants them adds a custom text field.
- Onboarding: tasks assigned to "HR" have no assignee; people whose `hr.onboarding.manage` scope reaches the employee see and complete them. Notifications link assignees to `/my-hr?tab=tasks` and HR to `/employees/<id>?tab=onboarding`. At most one checklist per employee and template is in progress; a second start is 409. Ticking tasks locks the checklist first, so the last two tasks completed together still complete it.
- Clients: the Android and web "My tasks" lists are visible to any signed-in account, including accounts without a linked employee (they may hold assigned tasks). An "Expiring documents" list shows documents expiring within 30 days (needs `hr.document.view`).
- The approvals re-route timer runs hourly (not daily), so leave that starts during the day is picked up within the hour.
