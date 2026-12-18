# Test cases: Phase 7, Communication and collaboration (Announcements, Messaging, Documents, Calendar) by role

Test server: the web address in `~/Desktop/OrgFlow-test-environment.txt` (also the Android server address). Company: Meghna Trading Ltd.
Passwords are in that file; every email ends with `@meghna.test`.

**What exists now.** The four backends (64 API operations, background jobs, demo data), the web screens and the Android screens (section F
covers what differs on the phone). Every case names the screen action and, in brackets, the API route behind it. A case passes only if the
*result* matches; the route is a hint, not part of the expectation.

## Setup on the existing demo database

A fresh `seed_demo_company` already does steps 2 and 3. On the **existing** test database (made before Phase 7) the person who runs the
test server does these steps, in this order, once. All commands run in `/Users/shamsul/Developments/OrgFlow/backend`.

```
cd /Users/shamsul/Developments/OrgFlow/backend
export ORGFLOW_ENV=development ORGFLOW_DB_NAME=orgflow_demo
export ORGFLOW_SECRET_KEY="$(cat ~/.cache/orgflow/testenv/secret_key)" ORGFLOW_FILES_DIR=~/.cache/orgflow/testenv/files

# 1. Migrate (announcements, messaging, documents, calendar 0001, and the Phase 7 permissions), as the migration role
ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py migrate

# 2. Demo data (each command does nothing when its data already exists)
ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py seed_demo_announcements
ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py seed_demo_messaging
ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py seed_demo_documents
ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py seed_demo_calendar

# 3. Access levels: one run per new module (adds the missing grants; never touches admin@)
for prefix in announcements. messaging. documents. calendar.; do
  ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py seed_demo_access_levels --prefix "$prefix"
done
```

Step 3 prints `Added N grants and M level assignments.` the first time and `Added 0 grants and 0 level assignments.` when run again. Without
step 3 the demo accounts have no Communication menu and nearly every case below fails. Then stop and start the test environment
(`~/.cache/orgflow/testenv/stop.sh`, then `start-api.sh`, `start-worker.sh`, rebuild the web app and run `start-web.sh`; the phone needs the new
APK). Sign in as `admin@meghna.test`, open Administration > Modules and switch on **Announcements**, **Messaging**, **Documents** and
**Calendar** (all their features are on by default). On the phone sign out and in once afterwards so the Me tab reloads.

## Background checks

The worker runs `announcements.publish_due` and `calendar.reminders` every 5 minutes. `jobs_worker --once` runs a periodic task only when its
interval has passed, so wherever a case says "run the check", run it directly on the test server instead of waiting:

| Command | What it does | Prints |
|---|---|---|
| `~/.cache/orgflow/testenv/run-check.sh announcements` | Publishes scheduled announcements whose time has come and tells their audience | How many it published; `0` the second time |
| `~/.cache/orgflow/testenv/run-check.sh calendar` | Sends the event reminders that are due now, once per person and occurrence | How many notifications it sent; `0` the second time |

The script uses the test server's database and settings. It also keeps `budgets`, `advances` and `quotations` (Finance and Sales checks).
A reminder is sent only while an occurrence has not started and its reminder time has come (for example a 30 minute reminder is sent between
30 minutes before and the start).

## How to read the cases

Reading rule for every role: something outside your reach is "not found" (404, a page that says so), never "forbidden". A conversation you
are not in, a draft that is not yours, a folder you cannot open and another person's personal event all answer 404, also for `admin@`. A menu
entry or card appears only while the module, the feature behind it and the permission are all present. Server messages show next to the field
or in a banner. A push message never carries message text.

Rules to check on every screen (not repeated below): no page scrolls sideways at phone width (375 px) and dark mode stays readable; every
status is written in words; text typed by people (announcements, messages, event titles) is drawn as text, never as markup.

| Section | Depends on | Why |
|---|---|---|
| A (announcements) | nothing | A3 and A6 change the demo announcements; A9 changes the scheduled one; A12 moves `ctg.sales` to Sylhet and its last step moves her back, so do not stop in between |
| B (messaging) | nothing | B2 creates the direct conversation B3 and B4 use; B7 creates the group B9 and B19 use |
| C (documents) | nothing | C3 uploads the document C5 to C9 use |
| D (calendar) | nothing | D4 creates the event D8 uses; D6 creates the event D7 uses |
| E (cross checks) | A to D | Gates and the Administrator. E1 to E4 switch things off: switch them on again before the next case |
| F (phone) | A to E done, or the same accounts on the phone | F7 repeats B3 on the phone |

## Demo data you will use

| Item | Detail |
|---|---|
| Announcements | "Office closed for the Eid holidays" (everyone, pinned, asks for acknowledgement, by Arif Hossain `hr.head`; read by Mitu Das, Shirin Akter, Rafiq Islam; acknowledged by Mitu and Rafiq). "Chittagong branch: fire drill on Thursday" (branch Chittagong, by Mahbub Alam `ctg.manager`). "Sales kickoff next week" (scheduled in 2 days for the Sales department, by Tanvir Ahmed `sales.head`). "New leave application steps" (draft by Arif Hossain) |
| Conversations | Group **Sales team** (admin Tanvir Ahmed; Mitu Das, Rafiq Islam, Shirin Akter, Sharmin Nahar, Mamun Mia; Shakil Mahmud has no account); direct Tanvir Ahmed and Mitu Das; direct Farida Rahman (`md`) and Arif Hossain |
| Folders | **Company policies** (everyone may view; subfolder Leave and attendance; owner Arif Hossain). **HR** (tied to Human Resources). **Sales** (tied to Sales; subfolder **Price lists**, confidential). **Chittagong Branch** (the Chittagong branch may edit; owner Mahbub Alam). No documents: upload some |
| Events | Organization: All-hands meeting (monthly, in 2 days), Safety training (in 9 days), Quarter-end accounts close (in 20 days). Sales calendar: **Sales team weekly meeting** (every Monday 10:00 to 10:30, reminder 15 minutes, five invitations to people with an account: Mitu Das Accepted, Rafiq Islam Maybe, Shirin Akter No answer yet, Sharmin Nahar Declined, Mamun Mia No answer yet; Shakil Mahmud has no account, so he has none). Personal: "Customer visit: Padma Textiles" (Tanvir Ahmed, in 3 days) |
| People | Mitu Das `ho.sales`, Shirin Akter `ctg.sales`, Mamun Mia `syl.sales`, Rafiq Islam `ctg.salesmanager`, Sharmin Nahar `syl.salesmanager`, Tanvir Ahmed `sales.head`, Arif Hossain `hr.head`, Lima Khatun `hr.officer`, Mahbub Alam `ctg.manager`, Ripon Das `syl.ops`, Farida Rahman `md`, Kamal Chowdhury `chairman` |

## Who can do what

The Administrator (`admin`) holds none of the Phase 7 rights except what is open to everyone. Scopes: **own** = only what concerns the person;
**department** = the department and its sub-departments; **branch** = everyone working there; **organization** = all.

| Account (email) | Access levels | Announcements | Messaging | Documents | Calendar |
|---|---|---|---|---|---|
| `admin` | Administrator only | reads what is aimed at everyone | none (403) | sees the folders open to everyone | sees the organization calendar |
| `hr.head` | HR Manager, Department Head, Line Manager, Payroll Officer, Employee | publish, manage, report (organization) | send, groups, **moderation** | create folders (organization), **administration** | organization events, department events (HR) |
| `hr.officer` | HR Officer, Employee | none | send | upload | own events |
| `chairman`, `md` | Management (`md` also Line Manager) | publish, report (organization) | send | upload | organization events |
| `sales.head` | Department Head, Line Manager, Employee | publish, manage, report (Sales department) | send, groups | create folders (Sales), upload | Sales department events |
| `ctg.manager` | Branch Manager, Line Manager, Employee | publish, manage, report (Chittagong branch) | send, groups | create folders, upload | own events |
| `ho.sales`, `ctg.sales`, `syl.sales` | Employee, Sales Executive | none | send | upload | own events |
| `ctg.salesmanager`, `syl.salesmanager` | Employee, Line Manager | none | send | upload | own events |
| `syl.ops` | Employee | none | send | upload | own events |

Every account linked to an employee also holds Employee (it gives sending, uploading and personal events). An Employee sees only their own directory record, so they cannot start a direct message with someone they share no group with, and cannot
invite anyone to an event (they can answer invitations, and write in groups).

## A. Announcements

| # | Account | Steps | Expected |
|---|---|---|---|
| A1 | `ho.sales` | Communication > Announcements, view "For me" [`GET /announcements`] | The Eid announcement is first (pinned) with the chip Acknowledged and no unread dot; the Chittagong and Sales ones are not listed; neither are the draft and the scheduled one |
| A2 | `ctg.sales` | Same ("All"), then the filter "Unread", then "To acknowledge" | "All": Eid (pinned) and the Chittagong fire drill (unread). "Unread": the fire drill. "To acknowledge": Eid only (she has read it but not acknowledged; the fire drill does not ask for acknowledgement). "Only mine" exists only under "Written by me and my people", which she does not have |
| A3 | `syl.ops` | Open the Eid announcement, press "I have read this" [`GET`, `POST .../read`, `POST .../acknowledge`] | Opening the page marks it read by itself (the unread dot is gone from the list; the API `GET` alone does not mark it read); after the button the page says "You acknowledged this on <time>."; repeating changes nothing; the number of announcements to acknowledge on Home goes down by one |
| A4 | `syl.ops` | Open the Chittagong announcement and the draft by their address (`/announcements/<id>`) | Both: not found |
| A5 | `hr.head` | New announcement: title, text, Options "Pin to the top of the list", audience Everyone; Save draft; attach a PDF; Publish > Now [`POST /announcements`, `POST /files` purpose `announcements.attachment`, `POST .../attachments`, `POST .../publish`] | "Draft saved", then "Announcement published"; everyone except the author gets one notification whose title is the announcement's; the file downloads for others |
| A6 | `hr.head` | Edit its text and "Expires on"; try to change the audience of the published one [`PATCH`] | Text and expiry change; the page says "The audience of a published announcement cannot change." and the server refuses an audience change (409) |
| A7 | `sales.head` | New announcement, "Selected people", department Human Resources; Publish | Refused: "You may address only the departments..." on the audience (his scope is Sales). "Everyone" is not offered. (Choosing an access level cannot be done on screen for him; through the API it is refused at Save draft the same way) |
| A8 | `sales.head` | New announcement for the Sales department and one person in it; Publish > Now | Published; Sales people see it and are told once; a person of another department (for example `hr.officer`) does not |
| A9 | `sales.head` | Announcements > "Written by me and my people", open "Sales kickoff next week"; "Take off the schedule"; Publish > Schedule for 5 minutes ahead (time zone shown on the field); then on the server run `run-check.sh announcements` after that time | Back to Draft, then "Scheduled for ..."; the check prints `1` (or `0` when the worker, which runs every 5 minutes, got there first). Either way the announcement is then Published and each Sales person was told exactly once; a second run prints `0` |
| A10 | `hr.head` | Open the Eid announcement, section "Who has read it"; filter Readers by Unread [`GET .../report`, `.../readers`] | The audience is every active account; read 3 or more, acknowledged 2 or more; a row per department (Read and acknowledged by department); Unread lists names without Mitu, Shirin and Rafiq |
| A11 | `ctg.manager` | Open the Chittagong announcement (his) and look for "Who has read it"; then open the Eid one | The first shows "Who has read it". The Eid one opens as a reader (it is addressed to everyone) but has no "Who has read it" section (his branch does not reach its audience; the API `GET .../report` answers 404) |
| A12 | `hr.head` + `ctg.sales` | Transfer `ctg.sales` to Sylhet (employee profile > Transfer), then open the fire drill as `ctg.sales` and press read | The announcement is gone from her list (the audience is checked again at every read); the direct address is not found. Last step: transfer her back (profile > Transfer, branch Chittagong, department Sales, keep Rafiq Islam as her manager) and check that the fire drill is listed again |
| A13 | `sales.head` | Archive "Sales kickoff next week" | It leaves everyone's list; status Archived under "Written by me and my people" |
| A14 | `ho.sales` | Open `/announcements/new` | No "New announcement" button; the address shows "Page not found" (the phone says "You do not have permission to open this page.") |
| A15 | `hr.head` | Write an announcement whose text contains `<b>bold</b>` and a line starting with "- " | The page shows the characters `<b>bold</b>` as typed (no bold); the "- " line is a bullet |
| A16 | `ctg.sales` | Open an announcement aimed at departments and one person (A8's, if she is in Sales; otherwise use `ho.sales`) and look for who was addressed | A reader's Audience row shows the department or branch names at most, never the names of the individual people or access levels picked; the author sees all of them |

## B. Messaging

| # | Account | Steps | Expected |
|---|---|---|---|
| B1 | `sales.head` | Communication > Messages [`GET /messaging/conversations`] | Sales team and the direct conversation with Mitu Das, newest first, each with its unread count and last message |
| B2 | `sales.head` | New message, search "Shirin", choose her; repeat the same [`POST /messaging/conversations`] | The first opens a new conversation, the second opens the same one (one conversation per pair) |
| B3 | `sales.head` | Write "Hello", Send | The message shows on the right; Shirin gets one notification "New message from Tanvir Ahmed" with no text; a second message adds no notification while she has not read |
| B4 | `ctg.sales` | Open the conversation, answer | Her unread goes from 2 to 0; Tanvir's unread becomes 1 |
| B5 | `ho.sales` | New message > search "Lima" (`hr.officer`) | Not offered: an Employee does not see the directory (a direct message by address is refused, `NOT_AVAILABLE`). `ctg.sales` is offered because both are in Sales team |
| B6 | `ho.sales` | Open Sales team and write | The members are listed ("Members"); the others get one notification each when they were up to date |
| B7 | `sales.head` | New group "Pricing" with Mitu and Rafiq; Group settings: add Shirin, Make admin for Mitu, remove Rafiq, rename to "Pricing and offers" | Each step works; Rafiq now gets "not found" on the group; a non-admin member sees only "Leave group" and the list |
| B8 | `ho.sales` | Open Sales team, Group settings > Leave group, confirm | "You left the group"; it disappears from her list; the group keeps an admin |
| B9 | `sales.head` | Add Mitu back to Sales team and write "After" | Mitu sees only "After" and what is written later, nothing from before she was added or while she was away |
| B10 | `ctg.sales` | Message actions > Edit message on her message; then Edit history; then Delete | Others see "edited", later "This message was deleted"; Edit history lists the earlier texts for her only (another person gets not found); a deleted message cannot be edited |
| B11 | `ctg.sales` | Group settings > Mute; then `sales.head` writes | No notification for her; her unread number still goes up |
| B12 | `ctg.sales` | Search messages for a word that was written [`GET /messaging/search?q=...`] | Hits only from her conversations and only from when she joined |
| B13 | `ctg.sales` | Attach a picture ("Attach a file") and send | Members open it; a person outside the conversation gets not found when opening it by address |
| B14 | `ho.sales` | Message actions > Report on a message of Tanvir, with a reason | "Thank you, the message is reported"; reporting your own message is refused |
| B15 | `hr.head` | Messages > Reported messages; "Remove message" with a reason on the reported one | The text shows for the open report; after removal the message is "Removed by a moderator" for everyone; the sender gets a notification; the audit log has a security entry; removing an unreported message is not found |
| B16 | `hr.head` | Open the Sales team conversation by its address | Not found: moderation reads only reported messages |
| B17 | `admin` | Open `/messaging` | "Page not found" (the Messages page needs the right to send); with the right, other people's conversations would still be not found |
| B18 | `ho.sales` + `sales.head` | Keep Sales team open as `ho.sales`; as `sales.head` edit a message | Within 5 seconds the edited text appears for `ho.sales` without reloading |
| B19 | `sales.head`, `syl.sales` | In the group "Pricing and offers" (B7) write "Secret before"; add `syl.sales` (Mamun Mia, not yet a member); reply to "Secret before" with "Answer" | `syl.sales` sees "Answer" with a quote that reads "A message from before you joined": not the text "Secret before" and not its sender. Mitu (a member from the start) sees the quote with the text |
| B20 | `admin` then `ctg.sales` | Administration > Modules > Messaging: switch off the feature "Direct messages" (`messaging.direct`); as `ctg.sales` open Messages, search a word from a direct conversation, look at the unread number on Home | Direct conversations are gone from the list; their unread messages are not counted; search finds nothing from them; groups still work; a new direct message is refused. Switch the feature on again |
| B21 | `ho.sales`, `ctg.sales`, `hr.head` | Make two more reports first (`ho.sales` and `ctg.sales` each report a message of Tanvir, as in B14); `hr.head`: dismiss one, then in Reported messages filter "Dismissed" and "Removed" | Closed reports list who wrote and reported them and the reason, but show no message text; only the open reports show text |
| B22 | `ho.sales` | Group settings of Sales team (API: `GET .../conversations/{id}`) | Each member is listed; whether a member muted the conversation is not shown for others (only your own setting appears) |

## C. Documents

| # | Account | Steps | Expected |
|---|---|---|---|
| C1 | `ho.sales` | Communication > Documents [`GET /documents/folders`] | Company policies and Sales (her department) |
| C2 | `ctg.sales` | Same | Company policies, Sales and Chittagong Branch |
| C3 | `sales.head` | Open Sales > Upload a document: a PDF, title, optional note [`POST /files` purpose `documents.file`, then `POST .../documents`] | "Document uploaded", version 1; `ho.sales` can open and download it |
| C4 | `ho.sales` | Open Sales; look for Upload. Then as `ctg.sales` open Chittagong Branch | `ho.sales` has no Upload (the line says "You can view"); `ctg.sales` can upload (edit) |
| C5 | `sales.head` | Open the document > "Upload a new version" | Version 2 is "(current)"; version 1 still downloads from "Version history" |
| C6 | `sales.head` | Sales > Price lists (confidential): upload and download a document | The page says "Every download is recorded in the audit log."; the audit log (`admin`) has `document.download` with version and folder; opening the stored file directly (`/api/v1/files/<id>`) is refused |
| C7 | `sales.head` | Sales > Manage access: "Chosen people only", add person `ho.sales` with Edit; save | `ho.sales` can now upload to Sales; `ctg.sales` keeps only View (the Sales department still gives its members View on top of the list, so she opens but cannot upload); the audit log has `folder.set_access` with security severity |
| C8 | `sales.head` | New subfolder "2031" in Sales; as `ho.sales` check it; give the subfolder its own list (`ctg.sales` View) | The subfolder follows Sales until it sets its own; afterwards `ho.sales` loses it (the subfolder is not tied to a department) and `ctg.sales` sees it |
| C9 | `sales.head`, `ho.sales`, `syl.ops` | Search documents for "price" | Hits only in folders each can open; `syl.ops` gets none; one letter is refused |
| C10 | `hr.head` | Documents: open Sales; try to list its documents; use Manage access | The folder is listed but "You cannot open this folder"; its documents are not found; setting access works and is audited. The folder row still shows its document count (a known open point for the PO: the count is sent to someone who may not open the folder) |
| C11 | `ho.sales` | Delete a document she uploaded; try to delete one `sales.head` uploaded | The first works and the file is gone; the second is refused |
| C12 | `sales.head` | Delete a folder holding a document; then an empty one | The first is refused (only an empty folder can be deleted); the second works |
| C13 | `syl.ops` | Open the Sales folder by its address | Not found |
| C14 | `admin` | Documents; open HR by its address | Only Company policies is listed; HR is not found |
| C15 | `sales.head` | Open the folder Sales > "Rename folder" and only change the name; then turn "Confidential" on and off again (folder edit); then open the audit log as `admin` | The rename alone is an ordinary audit entry (`folder.update`); each change of "Confidential" is a `folder.update` entry with security severity (a change of the folder's Department is too, but no screen sends it: the API `PATCH /documents/folders/{id}` with `department_id`). Rename the folder back to "Sales" afterwards; C16 and F16 to F18 use that name |
| C16 | `sales.head` | Needs: a subfolder of Price lists with a document in it, and documents in two ordinary folders (upload them first). API only (no screen moves documents): `PATCH /documents/documents/{id}` with `folder_id` of Sales for a document in Price lists (confidential), then for one between two ordinary folders, and one from a subfolder of Price lists to an ordinary folder | The move works; the first and the third have a security-severity audit entry `document.update` (a move out of a confidential folder, also an inherited one, ends download auditing); the second is an ordinary entry |

## D. Calendar

| # | Account | Steps | Expected |
|---|---|---|---|
| D1 | `ho.sales` | Calendar, Month, then Agenda [`GET /calendar/events`] | The organization events, the Monday meetings of Sales with her state (Accepted); not the Customer visit |
| D2 | `syl.ops` | Same | Organization events only; no Sales meeting |
| D3 | `ho.sales` | Open the Sales weekly meeting, choose Decline, then Accept | "You answered Decline", then Accept; Tanvir sees the answer in "Invited" |
| D4 | `ho.sales` | New event: personal, title "Dentist", a time today or tomorrow, "Reminder" 30 minutes before; Save | "Event created"; only she can open it; `admin` and others get not found |
| D5 | `ctg.manager` | New event on the 31st of a month with 31 days, repeats "Every month", no end | Months with fewer days show it on their last day (28th or 29th, 30th) |
| D6 | `sales.head` | New event, Calendar "Department" (Sales), invite Mitu and Rafiq; Save [`POST /calendar/events`] | Both are told once; Sales people see it; a person of another department does not |
| D7 | `sales.head` | Change the time of the D6 event; delete a second event you make first with invitees (not the weekly meeting, later cases use it) | Invitees get a "changed" and a "cancelled" notification |
| D8 | `ho.sales` | After D4, when the reminder time is near, run `run-check.sh calendar` on the server | The script prints `1`, or `0` when the worker (every 5 minutes) got there first. Either way exactly one "Reminder: Dentist" with the start time exists for her; a second run prints `0`; a repeating event reminds once per occurrence |
| D9 | `hr.head`, `ho.sales` | `hr.head`: New event, Calendar "Organization". `ho.sales`: open `/calendar/events/new` | HR may choose Personal, Organization and Department; `ho.sales` can make only personal events |
| D10 | `ho.sales` | Calendar > "Export (.ics)" | A `.ics` file with the events she sees, one entry per occurrence; a title with `;`, `,` or a line break is escaped; it opens in a calendar program |
| D11 | `hr.head` | With Leave on and a holiday defined: month view | Holidays show as "Holiday: <name>"; approved leave of the people HR may see shows as "On leave: <name>" (his own with the type) |
| D12 | `ho.sales`, `admin` | `ho.sales`: under "Show on the calendar" switch "Leave" and "Holidays" off. Then `admin` switches the Leave module off and `ho.sales` reloads the calendar | The overlays stop showing when switched off; with Leave off the switches are gone and nothing of leave or holidays shows; events still show |
| D13 | `ho.sales` | Create a task with a due date (Tasks on); open the calendar | The task shows under "My task due dates" on its day; with Tasks off it does not |
| D14 | `ho.sales` | API: ask for 90 days (`GET /calendar/events?from=<today>&to=<today+90>`), then for a bad date (`from=soon`) | 400 for both with a message (a period is at most 62 days) |
| D15 | `sales.head` | Open the D6 event as the organizer, as Mitu, then as `ctg.sales` and as `hr.officer` | The organizer sees every invited person with the answer; an invited person sees the list too; a Sales person who was not invited (for example `ctg.sales`) can open it but sees no list of invitees; a person outside Sales (for example `hr.officer`) gets not found |
| D16 | `ho.sales` | After D6 open Calendar > Invitations | The D6 event is listed with Accept, Maybe and Decline; answering removes it from the list |

## E. Cross checks

| # | Account | Steps | Expected |
|---|---|---|---|
| E1 | `admin` | Switch Messaging off (Administration > Modules), then open `/messaging` as `sales.head` | "Page not found" on the web for everyone (the phone shows "You do not have permission to open this page."); no new message notifications; switching on restores everything |
| E2 | `admin` | Switch off the feature "Direct messages" | A new direct conversation is refused ("This feature is turned off for your organization."); groups still work; see also B20 |
| E3 | `admin` | Switch off Calendar | The calendar is unavailable; no reminders are sent and none is recorded as sent (`run-check.sh calendar` prints `0`, also when the worker acts; after switching on again a due reminder is still sent by the next run); Leave and Tasks still work |
| E4 | `admin` | Switch off the feature "Sharing and access control" of Documents | Setting access is refused; reading and uploading still work |
| E5 | `admin` | Open the audit log (Administration) | Entries for announcement publish, group changes, folder access changes, downloads from confidential folders, event changes and message removals, each with the person who acted; no message text, no document content |
| E6 | `hr.head` | On the phone with notifications on, receive a message from Tanvir while the app is closed | The notification says there is a new message and nothing of its text |
| E7 | `syl.ops` | Open every area (Announcements, Messages, Documents, Calendar) | Routes that need a right she lacks (for example New announcement, Reported messages) show "Page not found" on the web; routes that show only what she may see show empty lists, never an error |

## F. On the phone (Android)

Sign in on the phone (the app asks for the server address once). The phone shows an area only when its module and feature are on and the
account holds the right: **Me > Communication** lists Announcements, Messages, Documents and Calendar (and "Reported messages" for a
moderator), with the unread numbers; Home shows a card only while something waits (unread messages, announcements for you, today's events or an
invitation). Times are in the organization's time zone. Messages refresh by polling every 5 seconds while the conversation is open and the app is
in front (also a conversation that is still empty); with the app closed a push message only says there is something new (never the text).

| # | Account | Steps on the phone | Expected |
|---|---|---|---|
| F1 | `syl.salesmanager` (has not touched Eid in section A) | Me > Communication; Home | Announcements, Messages, Documents and Calendar rows; no "Reported messages"; Home lists the Eid announcement with "Needs acknowledgement" until it is read and acknowledged |
| F2 | `syl.salesmanager` | Open the Eid announcement from Home, read it, press "I have read this" | Paragraphs and bullets are drawn as text (no markup); the button turns into "You acknowledged this on ..."; the Eid row leaves the Home card and the Me badge goes down by one (other unread announcements, such as the one from A5, still count) |
| F3 | `hr.head` | Announcements > New announcement: title, text, "Selected people" with the department Sales, "Ask people to acknowledge", Publish | Published; its page shows the audience, "People told" and the read report (counts, a row per department, readers filtered by All, Read, Unread, Acknowledged, Not acknowledged) |
| F4 | `sales.head` | New announcement | No "Everyone" choice (department scope): only Selected people; departments other than Sales are refused by the server with a message |
| F5 | `hr.head` | Save a draft, schedule it for tomorrow 09:00, take it off the schedule | The draft shows "Scheduled for ..." in the organization's time zone, then "Draft" again; Delete draft asks first |
| F6 | `ho.sales` | Announcements | No "New announcement" button and no "I look after" tab; a link to the new-announcement address shows "You do not have permission" |
| F7 | `sales.head` | Messages > New message > search "Mitu Das"; write "Hello" and Send | A conversation opens with the message on the right (assumes Mitu has read everything else from section B); Mitu's phone shows a Home card "Messages: 1 unread" within 15 seconds (or on opening the app) and the conversation with "1 unread"; opening it shows "Hello" and clears the badge |
| F8 | `ctg.sales` | In the conversation press "Message actions" under a message of Tanvir, choose Reply, send | The reply quotes the message; on her own message the actions are Reply, Edit, Edit history (after an edit) and Delete; on Tanvir's they are Reply and Report |
| F9 | `ctg.sales` | Edit her message, then delete it | "edited" shows after the edit, then "This message was deleted"; the other phone updates within 5 seconds while the conversation is open |
| F10 | `ho.sales` | Messages > New message | Only the people she may write to are listed (those she shares a group with); an Employee who shares no group sees an empty list |
| F11 | `sales.head` | New message > Group: name "Pricing", add Mitu and Rafiq, Create group; open Members | Group made; as admin: Rename, Add, Make admin, Remove; a member sees only Leave group and the list; "Mute this conversation" stops the notification but not the unread count |
| F12 | `ctg.sales` | Attach a PDF in a message (the system file chooser), Send | The file shows in the message; other members open it through the system sheet; someone outside the conversation cannot |
| F13 | `hr.head` | Receive a message with the app closed (push on) | The notification says there is a new message and nothing of its text; tapping it opens that conversation |
| F14 | `hr.head` | Needs two open reports (earlier cases used them up: report two more messages as in B14). Me > Reported messages: dismiss one, remove another with a reason | Dismissed and Removed lists update and show no message text; the sender is told about a removal; nobody else sees the reported conversation |
| F15 | `ho.sales` | Documents: Company policies; open the folder | Folders she may open only; the line "You can view"; no Upload, no New subfolder, no Manage access |
| F16 | `sales.head` | Documents > Sales > Upload a document (a PDF, title, note); open it; upload a new version with a note | Version 2 is current and version 1 stays in the list; "Open" downloads and opens the system share sheet; each version opens |
| F17 | `sales.head` | Sales > Price lists (confidential): open a document | The page says every download is recorded; the audit log has `document.download` |
| F18 | `sales.head` | Folder > Manage access: give `ho.sales` Edit (Person), save; make a subfolder and choose "Chosen people only" | `ho.sales` can now upload; the subfolder follows the folder above until it has its own list; "Everyone" is offered View and Edit only |
| F19 | `syl.ops` | Documents > search "price" | No results (nothing she may open) |
| F20 | `ho.sales` | Calendar: month view, press a day, switch to Agenda; switch Holidays, Leave, "My task due dates" off and on | Events of the day appear under the grid; the agenda lists the next 30 days; an overlay shows only when its module is on; the day buttons read the date and "n events" for a screen reader |
| F21 | `ctg.sales` | Invitation card (she has not answered yet; Mitu already did): Accept the Sales weekly meeting; open the event; change your own "Remind me" to 30 minutes before | The answer shows on the organizer's event; the invitation card disappears; one reminder arrives before the next meeting |
| F22 | `sales.head` | New event: title, start 09:00, end 10:00, repeat every week, invite Mitu Das; Save | The event repeats; Mitu sees it and is told; an end before the start is refused ("The end must be after the start."); a time such as 25:99 is refused |
| F23 | `hr.head`, `ho.sales` | `hr.head`: New event, kind "Organization". `ho.sales`: open the new-event address | HR may choose Personal, Organization and Department; `ho.sales` may make only personal events |
| F24 | `ho.sales` | Calendar > "Share calendar file (.ics)" | The system share sheet offers the file text; it opens in a calendar program |
| F25 | `admin` | Me and Home | The Administrator sees Announcements (aimed at everyone), the Documents folders open to everyone and the Calendar (organization events); no Messages row, no "New announcement", no "New event" |
| F26 | any | Switch the module off (Administration > Modules) while the app is open; pull to refresh | The area disappears from Me; a direct link shows "You do not have permission" |
| F27 | `sales.head`, `syl.salesmanager` | `sales.head`: Messages > New message > Sharmin Nahar (no earlier case wrote to her), leave the new conversation open and empty. `syl.salesmanager` (a second phone, or the web) opens that conversation and writes "Hi" | Within about 5 seconds "Hi" appears on `sales.head`'s open, empty conversation without leaving it |
| F28 | `syl.sales` | After B19 open the group "Pricing and offers" on the phone | The reply shows the quote "A message from before you joined" and no text of the earlier message |
