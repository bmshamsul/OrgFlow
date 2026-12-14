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
