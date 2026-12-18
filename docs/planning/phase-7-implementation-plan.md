# Phase 7 implementation plan: Communication and collaboration

Branch `feature/orgflow-phase7-communication`, stacked on `feature/orgflow-phase6-sales`. This document records what the backend
builds for Announcements, Messaging, Documents and Calendar and every assumption made where the product documents are silent.
Nothing here is a PO decision; the open questions are listed in section 8. The web and Android clients are separate work items
(section 9).

Scope source: `docs/product/feature-catalogue.md` ANN-01..05, MSG-01..05, DOC-01..05, CAL-01..05 and NTF-06; business rules BR-90..BR-99;
working assumption DR-16 (messaging by polling plus push, no websocket, no new dependency).

## 1. Shape

Four optional modules (`available=True`, all require `people`). No dependency was added. None of the 12 permissions is in the Administrator
baseline (the Administrator is not a data viewer).

| Module | Features | Consumes | Permissions |
|---|---|---|---|
| `announcements` | `announcements` | files (`announcements.attachment`), jobs, notifications, audit | `announcements.announcement.publish` (scoped), `announcements.announcement.manage` (scoped), `announcements.report.view` (scoped) |
| `messaging` | `direct`, `groups` | files (`messaging.attachment`), notifications, audit | `messaging.message.send` (own), `messaging.group.create` (own), `messaging.admin.moderate` (**organization only, sensitive**) |
| `documents` | `folders`, `sharing` | files (`documents.file`), audit | `documents.folder.create` (scoped), `documents.document.upload` (own), `documents.admin.manage` (**organization only**) |
| `calendar` | `events`, `invitations` | notifications, jobs, audit; optional: leave, tasks | `calendar.event.create` (own), `calendar.organization.manage` (**organization only**), `calendar.department.manage` (scoped) |

Boundaries (import-linter): the four modules never import each other; Calendar never imports Leave or Tasks. Leave and Tasks register
providers with `calendar.interface` in `apps.ready` (holidays, approved leave, task due dates), the same pattern as the approvals
availability and attendance providers. Calendar asks a provider only while its module (and feature) is enabled and a failing provider
shows nothing instead of breaking the calendar.

Append-only tables for the runtime role (migrations `0002_append_only_records`, restated in `deploy/db-grants.sql`):
`announcements_announcementread`, `announcements_announcementacknowledgement`, `messaging_messageedit`, `documents_documentversion`.
No service locks or updates them (the Phase 6 rule); `tests/test_phase7_runtime_role.py` runs the services on a connection opened as the
application role.

Shared code (no business logic): `orgflow/common/inputs.py` (input parsers), `orgflow/common/shapes.py` (OpenAPI shapes, file body).

## 2. Announcements (ANN-01..05, NTF-06)

- An announcement has a title, a plain-text body (blank line = paragraph, a line starting `- ` = bullet; no HTML is stored and clients
  draw it as text; control characters are refused; 10,000 characters), an audience, optional `publish_at` and `expires_at`, `pinned`,
  `requires_acknowledgement`, attachments (purpose `announcements.attachment`) and a status `draft | scheduled | published | archived`.
- **Audience is the publisher's targeting, not access.** `organization` (everyone with an active account) or `targeted` with any mix of
  departments (with sub-departments), branches, access levels and selected people. It is resolved when the announcement is published (to
  notify people, `notified_count`) and **checked again on every read** (feed, detail, mark read, acknowledge, attachment download), so a
  person who moves to another department stops seeing what was aimed at the old one. It never opens anything else.
- **Publisher scope.** `publish` at organization scope may address everyone, access levels and any person. A narrower scope may address
  only departments and branches the scope reaches and people whose employee record it reaches; access levels and "everyone" need
  organization scope. The author's rights are checked when the draft is saved and again when it is published or when the scheduled job
  runs (a draft that can no longer be sent goes back to draft and its author is told).
- Only the **author publishes or unschedules**. `manage` (scope reaches the author through the placement saved with the draft) may edit,
  archive and attach files; `report.view` reads the status report. The author keeps their own.
- Scheduled publishing: periodic job `announcements.publish_due` (every 5 minutes, gated by the module and feature).
- Read status: `AnnouncementRead` and `AnnouncementAcknowledgement` (two tables instead of one with a nullable column, so both are
  append-only); report per department (audience, read, acknowledged) and a reader list filtered by `read | unread | acknowledged |
  unacknowledged`. The report shows names to whoever may see it.
- A published announcement can still change its title, text, expiry and pin; its audience and acknowledgement requirement are fixed.

## 3. Messaging (MSG-01..05)

- Conversations are `direct` (one per pair, key `smaller-id:larger-id` is unique) or `group`. Participants have a role (`member|admin`),
  `visible_from_seq` (what was written before they joined is never shown, also after being removed and added again), `last_read_seq`
  and `muted`.
- **Who may message whom.** Both people need `messaging.message.send`, the target must be active, and the target must be visible to the
  caller in the directory (`people.employee.view` reaches their employee record) or share a group with the caller. Groups need
  `messaging.group.create`; the creator is admin; admins add people (by the same rule) and remove, promote and rename. A group always keeps
  one admin (the longest-standing member takes over when the last admin leaves); the last person leaving archives it.
- **Polling, cheap and correct (DR-16).** Message numbers (`seq`) and change numbers (`rev`) are assigned while the conversation row is
  locked, so they follow commit order. `GET /messaging/conversations?since=` returns conversations with activity from that time and a
  `next_since` that is 5 seconds earlier than the answer, so a change committed while the answer was built is not missed (clients drop
  what they have). `GET .../messages?after=<message id>` returns later messages; `?changed_since=<cursor>` returns every message written,
  edited or removed after the cursor and a new cursor. `?before=` pages back. Indexes: `(conversation, seq)` unique, `(conversation, rev)`.
  A suggested client cadence: the open conversation every 3 to 5 seconds while in the foreground, the list every 30 to 60 seconds.
- Edit: sender only, no time limit; the earlier text goes to `MessageEdit` (append-only) and is shown to the sender only, never for a
  deleted message. Delete: sender only; the text is cleared, attachments are removed, the message stays as "deleted".
- **Push without text (BR-99).** A new message creates one in-app notification (and so one push, through the existing notifications
  service) for each other participant who is not muted **and has no unread message** in that conversation; a run of unread messages
  produces one notification. The in-app title names the sender (or the group), the body is empty; the push payload carries ids only.
  "Offline" is approximated by "has unread".
- Attachments (purpose `messaging.attachment`, at most 5 per message) are read by the conversation's members only.
- Search: `ILIKE` over the caller's own conversations from the moment they joined, deleted messages excluded, two letters at least.
- Moderation: `messaging.admin.moderate` (organization, sensitive) lists **reported** messages and removes one with a reason (audited with
  security severity; the sender is told). A moderator cannot open a conversation or list its messages; the only thing outside their
  conversations they can read is a message that is reported and still open (and its attachments).
- Retention: none automatic.

## 4. Documents (DOC-01..05)

- Folder tree. A top-level folder always has its own access; a subfolder **follows the folder above until it sets its own**
  (`access_mode inherit|own`). Access entries name a person, a department (reaching its sub-departments), a branch, an access level or
  everyone, at `view`, `edit` or `manage` ("everyone" cannot be given manage). The folder's owner has manage.
- **Department default (DOC-05).** A folder tied to a department is open for viewing to that department's members (and sub-departments)
  by default, on top of its entries, wherever that folder is the one whose access applies.
- Levels: `view` lists, reads, downloads. `edit` also makes subfolders, uploads documents and versions (with `documents.document.upload`),
  renames and moves documents (edit on both folders) and deletes documents it uploaded. `manage` also renames, deletes (empty) and sets
  access of the folder and deletes any document.
- `documents.folder.create`: a top-level folder needs a department the scope reaches (organization scope: any, or none); a subfolder needs
  edit access to its parent. `documents.document.upload` is an extra permission (own) that the brief did not name: the files service needs
  a registered permission to accept an upload.
- **`documents.admin.manage`** lets someone see every folder (names only) and set its access. It never reads: documents, search and
  downloads still need a level. Every access change is audited with security severity (the holder could name themselves, and the audit
  entry shows it).
- Versions (`DocumentVersion`, append-only): number, uploader, note, time; name, type and size are read from the stored file. Deleting a
  document removes the stored files and keeps the version records.
- **Confidential folders** (the folder or one above it): downloads must go through `GET /documents/documents/{id}/download`, which writes an
  audit entry (`document.download`, with version, folder and title). The generic `GET /files/{id}` is refused for those files.
- Sharing (DOC-03): there are no public links. Sharing means giving a person, department, branch or access level access to a folder; the
  in-app path of a document only works for people who have it.
- Search by title within folders the caller may read.

## 5. Calendar (CAL-01..05)

- Calendars: personal (one per person), organization (one) and department (one per department), made on first use. Events are stored in
  UTC; all-day events run from local midnight of the first day to local midnight after the last day. The organization time zone is used for
  display, repetition and all-day days.
- Visibility: personal events only to their owner and invitees (the Administrator included); organization events to everyone signed in;
  department events to the department's members (sub-departments included) and to people whose `department.manage` scope reaches it;
  invited people see the event wherever it is.
- Rights: `event.create` makes personal events; `organization.manage` organization events; `department.manage` events of the departments in
  its scope. Changing or deleting needs the same right (a personal event: its owner).
- Repetition: `none | daily | weekly | monthly`, with an optional last day (inclusive, the day an occurrence starts on, at most 5 years).
  Weekly keeps the weekday; monthly keeps the day of the month and uses the last day of a shorter month (31st becomes 28th/29th, 30th, 31st;
  the 30th becomes the 28th in February and is the 30th again in March). Occurrences are expanded on the server for the asked range
  (at most 62 days, at most 1,000 per event). There are no exceptions to single occurrences: a change applies to the series.
- Invitations: invitees must be active people visible in the caller's directory; up to 200; answer `accepted | declined | tentative`; the
  invited are told of an invitation, a change of time, title or place, and a cancellation.
- Reminders: `reminder_minutes` (0 to 10,080) on the event reminds the organizer and the invited who have not declined; an invitee can set
  their own. Periodic job `calendar.reminders` (every 5 minutes) sends one in-app notification (and push) per person per occurrence, while
  the occurrence has not started; `ReminderSent` remembers it, so a repeated run sends nothing. Organization and department events remind
  only the organizer and the invited, not everyone.
- On the calendar: holidays and approved leave (Leave provider; whose leave the person sees follows `leave.application.view`; others' leave
  shows as "On leave" without its type, own leave with its type), task due dates (Tasks provider; own open tasks). With Leave or Tasks off
  nothing of theirs appears.
- ICS export: `GET /calendar/export.ics` (a copy, not a subscription; at most 400 days, default 30 days back to a year ahead) lists each
  occurrence as its own event (no repeat rules), escapes `\ ; ,` and line breaks, drops control characters, folds lines at 75 octets and
  never writes a line the person's text could have added. Holidays, leave and tasks are not in the file.

## 6. API (64 operations)

Announcements (17): `GET|POST /announcements`; `GET /announcements/summary`; `GET /announcements/managed`; `GET|PATCH|DELETE
/announcements/{id}`; `POST /announcements/{id}/publish|unschedule|archive|read|acknowledge`; `GET /announcements/{id}/report|readers`;
`GET|POST /announcements/{id}/attachments`; `DELETE /announcements/{id}/attachments/{file_id}`.

Messaging (22): `GET|POST /messaging/conversations`; `GET|PATCH /messaging/conversations/{id}`; `POST .../archive|leave|read`;
`POST .../members`; `PATCH|DELETE .../members/{user_id}`; `GET|POST .../messages`; `PATCH|DELETE /messaging/messages/{id}`;
`GET /messaging/messages/{id}/history`; `POST /messaging/messages/{id}/report|remove`; `GET /messaging/people|search|summary|reports`;
`POST /messaging/reports/{id}/dismiss`.

Documents (14): `GET|POST /documents/folders`; `GET|PATCH|DELETE /documents/folders/{id}`; `PUT .../access`; `GET|POST
.../documents`; `GET /documents/search`; `GET|PATCH|DELETE /documents/documents/{id}`; `POST .../versions`; `GET .../download`.

Calendar (11): `GET|POST /calendar/events`; `GET|PATCH|DELETE /calendar/events/{id}`; `POST .../invitees`; `DELETE
.../invitees/{user_id}`; `POST .../respond`; `GET /calendar/invitations|people|export.ics`.

Routes that name no record answer 200 to any signed-in person while the module is on (feed, folders, search, calendar) and show only what
the person may see; record routes outside the person's reach answer "not found".

## 7. Seeds and demo levels

`seed_demo_announcements`, `seed_demo_messaging`, `seed_demo_documents` and `seed_demo_calendar` are called by `seed_demo_company` and are
idempotent (they do nothing when their data exists). `seed_demo_access_levels --prefix announcements.|messaging.|documents.|calendar.`
adds the grants and level assignments to an older demo database (tested: it restores exactly the seeded grants, is idempotent and never
touches `admin@`). Demo grants: **Employee** gets send (messaging), event create and document upload; **Department Head** gets publish,
manage and report (department), group create, folder create (department) and department calendar; **Branch Manager** gets publish, manage and
report (branch), group create and folder create; **HR Manager** gets publish, manage and report (organization), group create, moderation,
folder create, documents administration and the organization calendar; **Management** gets publish, report and the organization calendar.
Data: a pinned organization-wide announcement that asks for acknowledgement, one for the Chittagong branch, one scheduled for Sales and
one draft; the group "Sales team" (the six sales people with an account) and two direct conversations; folders Company policies (everyone
may view), HR (tied to Human Resources), Sales (tied to Sales, with a confidential "Price lists") and Chittagong Branch (the branch may
edit); organization events (all-hands monthly, safety training, quarter-end close), a weekly Sales meeting with five invitations and a
personal event of the head of Sales.

## 8. Assumptions and open questions (for the PO)

1. **Directory rule and the Employee level.** The Employee demo level sees only its own record, so an employee cannot start a direct message
   or invite anyone, only answer and write in groups. Giving the directory (`people.employee.view`) to everyone is a PO decision; the
   messaging rule follows whatever the directory shows.
2. "Offline participant" is not measured. A person is told when they have no unread message in that conversation and have not muted it.
3. Edit history is kept and shown to the sender only; moderators see the current text of a reported message, not its history.
4. Group members who are removed lose all history; one added later sees only what is written after.
5. `documents.document.upload` is an addition to the permissions the brief named. Without it the files service cannot take an upload.
6. A document deleted by someone is removed from view and its files are deleted; version records stay (append-only).
7. Calendar changes apply to the whole series; single occurrences cannot be cancelled or moved.
8. Reminders go to the organizer and the invited only. A reminder for everyone on an organization event would need an audience rule.
9. Announcement `manage` and `report.view` reach an announcement through the placement of its author when the draft was made (the same
   snapshot idea as Sales documents).
10. The Administrator role gets no Phase 7 permission. It sees, as everybody, the organization-wide announcements and the "everyone" folders
    it is in the audience of, and the organization calendar.
11. DR-16 stays a working assumption: no websocket, no new dependency; the polling endpoints are the contract, a push only wakes the phone.

## 9. Built since, and still not built

The web and Android screens, their unit tests, Playwright journeys and Maestro flows are built, with the notification link targets
(`/announcements/{id}`, `/messaging/{conversation}`, `/calendar/events/{id}`, `/documents/...`). Review round 1 (2026-12-18) added:

12. A reply quote never shows a message at or before the reader's join mark (`reply_to.unavailable`, no id, sender or text).
13. The conversation list, summary and search keep to the messaging features that are on (`messaging.direct`, `messaging.groups`).
14. A report that is no longer open shows no message text; the "muted" flag of a member is shown only to that member.
15. Reminders read events in keyset batches (500), skip repeating events that have ended, and look the time zone up once per run.
16. An organization-wide `calendar.department.manage` holder sees every department calendar.
17. Announcement readers see department and branch targets at most; people and access levels picked are shown to those who may change the
    announcement or read its report.
18. A change of a folder's department, and a move of a document between a confidential and an ordinary folder, are security audit entries
    (for the PO to confirm: the alternative is to require manage access on the confidential source folder).
