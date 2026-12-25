# Training: implementation notes, assumptions and open questions

Source: the PO-accepted design for the `training` module (this branch, `feature/orgflow-training`, based on `feature/orgflow-performance`). Backend only: web and Android are not built. Test cases: `docs/testing/test-cases-training.md`. Nothing here is a PO decision; each item is a working assumption to confirm.

## What was built

- Optional module `training` (requires People; Calendar optional). Features `training.catalogue` (courses, sessions, enrolment, attendance, completion, the report), `training.requests` and `training.certificates`. Migration `training.0001`.
- A **catalogue** of courses (title, description, provider, in person or online, default hours, cost and currency, prerequisite text, active flag, certificate validity in months). **Sessions** of a course (start and end, venue or https link, trainer, capacity, enrolment deadline, hours credited, status scheduled, completed or cancelled).
- **Enrolment** by HR (people or a whole department), with a **waiting list**: when a session is full the next people wait in the order they joined and move up when a seat frees. A person cancels their own place before the session starts.
- **Attendance** (present, absent, excused) and **completion** (completed or not completed, optional score 0 to 100 and feedback) recorded by HR in scope or by the session's trainer. A completion issues a **certificate record** with an expiry (issue day plus the course validity) and an optional scan (files purpose `training.certificate`).
- **Requests**: any employee asks for a course (optionally a session) with a reason. It goes through the approval engine to the line manager.
- A **calendar event** per scheduled session for the enrolled people and the trainer (read-only, through `calendar.interface.upsert_module_event`, same pattern as recruitment interviews).
- Two daily periodic jobs, notifications, audit, a **report** (JSON and CSV), `training.interface` for a person's history, demo seed `seed_demo_training`, ready-made access levels, import-linter contracts.

## API (all under `/api/v1/training/`)

| Method and route | Access |
| --- | --- |
| `GET courses` (`q`, `active`, `delivery_mode`) | any signed-in person (others see active courses and no cost; HR sees everything) |
| `POST courses`, `PATCH courses/{id}` | `training.catalogue.manage` |
| `GET courses/{id}/sessions`, `GET sessions` (`course_id`, `status`, `from`, `to`, `open`) | any signed-in person (upcoming scheduled sessions; HR sees all statuses) |
| `POST courses/{id}/sessions`, `PATCH sessions/{id}`, `POST sessions/{id}/cancel` | `training.catalogue.manage` |
| `GET sessions/{id}` | any signed-in person for a scheduled session; HR, the trainer or an enrolled person for others |
| `POST sessions/{id}/complete` | `training.catalogue.manage`, `training.enrolment.manage` or the trainer; the session must have started |
| `GET sessions/{id}/enrolments` | `training.enrolment.manage` (in scope) or the trainer; everyone else 404 |
| `POST sessions/{id}/enrolments` (`employee_ids`, `department_id`) | `training.enrolment.manage`; people out of reach are skipped and listed |
| `GET enrolments` (`scope` mine, team or all; `when` upcoming or history; filters) | `mine` and `team` any signed-in person; `all` needs `training.enrolment.manage` (else 403) |
| `GET enrolments/{id}` (with its history) | the person, people above them, HR in scope, the trainer; else 404 |
| `POST enrolments/{id}/cancel` | the person (before the session starts) or HR in scope |
| `PUT enrolments/{id}/attendance`, `PUT enrolments/{id}/completion` | HR in scope or the trainer; never the person |
| `GET requests` (`scope`, `status`), `POST requests` | any signed-in person with an employee record; `scope=all` needs the enrolment right |
| `GET requests/{id}`, `POST requests/{id}/cancel` | the person, people above, HR in scope, the approvers; only the requester withdraws |
| `GET certificates` (`scope`, `expiring`, `status`) | same scopes as enrolments |
| `POST certificates/{id}/file` | `training.enrolment.manage` in scope (upload with purpose `training.certificate` first) |
| `GET employees/{id}/history` | the person, people above them, HR in scope; else 404 |
| `GET reports/summary` (`from`, `to`, `group` employee or department), `GET reports/summary/export` (CSV) | `training.report.view` (scoped) |

## Permissions

| Key | Scope | Notes |
| --- | --- | --- |
| `training.catalogue.manage` | organization only | courses and sessions; not in the Administrator baseline |
| `training.enrolment.manage` | scoped | enrol, attendance, completion, certificate files, read records in reach; also the right a person must hold to be named an approver |
| `training.report.view` | scoped | the report only; never a record |

No permission is sensitive. The Administrator holds none. HR Manager and HR Officer hold all three at organization scope, Line Manager `report.view` for reports, Department Head `report.view` for the department. The Auditor holds none (listed as left out in `test_access_templates`).

## Assumptions to confirm

1. **Approval path.** The default workflow is one level, the **line manager**, as for recruitment position requests. HR is not a default final level. A workflow manager can add HR (a person or access level that holds `training.enrolment.manage`) in Approvals settings; a test proves a two-level flow. Chosen because most trainings need only the manager's yes, and HR still sees every request in scope.
2. **What an approval does.** If the request named a session that is still scheduled and not started, the person is enrolled at once (or put on the waiting list when it is full). Otherwise, or if the session closed meanwhile, the request stays `approved` with no enrolment and the HR responsible for the person is told to choose a session. The approval engine tells only the requester about the decision, and the requester also hears about their seat.
3. **Notifications go only to whoever has to act.** Enrolled or waitlisted people hear about their seat, a move up the list, a changed time or place, a cancelled enrolment or session, and the day-before reminder. HR is told only to choose a session for an approved request and about certificates that run out (together with the person). Nothing carries a score or feedback. A person who is waitlisted is not told about time changes.
4. **Who may see a record.** A person's enrolments, requests and certificates are visible to the person, to **everyone above them in the reporting line** (direct and indirect reports, as `reports` scope; this is the team view), and to holders of `training.enrolment.manage` whose scope reaches them. A holder never reaches their own record through the right (they see it as the person). The trainer sees the roster of their own session so they can mark attendance. Anyone else, the Administrator included, gets 404. `training.report.view` shows the aggregated report with names but no record.
5. **No self-service by HR.** Nobody enrols, records attendance for, or completes themselves through the right (`OWN_ENROLMENT` skip; 403 for the other two). An HR person asks for a training like anybody else.
6. **Deadline and start.** The enrolment deadline binds **requests** (a session past its deadline cannot be asked for). HR may still enrol people until the session starts. After the start nobody can be enrolled. A person cancels only before the start; HR may cancel until the session is completed or cancelled.
7. **Capacity.** A seat is taken in a transaction that locks the session, so two people can never share the last seat. Lowering the capacity below the people enrolled is refused (409). Raising it promotes the waiting list. A cancelled enrolment can be made again (a new row).
8. **Attendance and completion.** Both need the session to have started (and not cancelled), and the person to be enrolled. `completed` needs attendance `present`. Setting attendance to absent or excused, or the outcome to not completed, withdraws a certificate (`void`); completing again restores it. Marking a session completed closes its waiting list and does not complete anybody.
9. **Certificates.** Issued by a completion when the feature `training.certificates` is on (with it off, completion still works and issues nothing). Expiry is the issue day (the organization's date) plus the course validity in months, cut back to the end of a shorter month; no validity means no expiry. Status is stored (`valid`, `expired`, `void`) and also worked out on every read, so a certificate never shows valid after its last day while the daily job is late. A scan replaces the previous one.
10. **Reminders.** Session reminder: sent once per enrolment when the session starts today or tomorrow in the organization's time zone and has not started (the job runs daily, so a session created for tomorrow is reminded at the next run). Certificates: one warning when the expiry is within 30 days, to the person and the HR responsible; none if a newer certificate of the same course for the same person lasts longer, none for withdrawn or expired ones. Expired ones are marked by the same daily job. Both jobs do nothing and remember nothing while the module or their feature is off, and a queued job is skipped with the reason recorded.
11. **Cost** is shown to people who hold the catalogue or enrolment right; ordinary employees browsing the catalogue see no cost. The meeting link of a session is shown only to enrolled and waitlisted people, HR and the trainer.
12. **Report.** Hours are the hours credited for sessions a person completed in the period (the session's `hours`, the course's default). The completion rate is completed divided by places on sessions already held, in the period, counting people enrolled (not waitlisted or cancelled) in scheduled or completed sessions. Certificates running out within 30 days are listed (at most 200) with counts of expiring and expired ones. The period defaults to this year, at most five years. Names in the CSV are neutralized for spreadsheet formulas.
13. **History for other modules.** `training.interface.history_of(employee_id)` and `certificates_of(employee_id)` return plain data and do **not** check who asks; the caller decides. HR is untouched for now, as asked. The route `employees/{id}/history` applies the visibility rule above.
14. **Deleting.** Courses are switched off, never deleted; sessions are cancelled. The history of an enrolment (`EnrolmentEvent`) is append-only for the runtime role (`deploy/db-grants.sql`, migration). No code may `select_for_update` it.

## Left for later

- Web and Android screens, the Training tab on the profile (through `training.interface`), a printable certificate (a print kind), a hub entry for the training report.
- A trainer who is not an employee (external) can be named but cannot sign in to record attendance; HR records it.
- Prerequisites are text only; no rule stops someone from enrolling without them.
- Multi-day sessions are one session with a start and an end; recurring sessions are not built.
- On an existing demo database: migrate `training.0001`, `manage.py seed_demo_access_levels --prefix training.`, then `manage.py seed_demo_training` (new `seed_demo_company` runs it).
- The mobile role fixtures (`mobile/test-support/roleFixtures.json`) and the permission catalogue were regenerated (a test compares them with the demo levels); no mobile code reads the new keys yet.
