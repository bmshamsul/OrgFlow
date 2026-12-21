# Test cases: Phase 7, Communication and collaboration (Announcements, Messaging, Documents, Calendar) by role

Test server: https://relaxed-gelding-ideally.ngrok-free.app (also the Android server address), database `orgflow_zoje`.
Company: ZOJE (sewing machinery sales). Every email ends with `@zoje.test`; the account list is in
[test-accounts.md](test-accounts.md). Passwords are not in this repository: they are in the Product Owner's environment file.

**What exists now.** The four backends (64 API operations, background jobs, demo data), the web screens and the Android screens (section F
covers what differs on the phone). Every case names the screen action and, in brackets, the API route behind it. A case passes only if the
*result* matches; the route is a hint, not part of the expectation.

## Setup

A fresh `seed_demo_company` already creates the demo data (steps 2) and the access levels (step 3) for all four modules. Only on a demo
database made **before** Phase 7 does the person who runs the test server do these steps, in this order, once. All commands run in
`/Users/shamsul/Developments/OrgFlow/backend`.

```
cd /Users/shamsul/Developments/OrgFlow/backend
export ORGFLOW_ENV=development ORGFLOW_DB_NAME=orgflow_zoje
export ORGFLOW_SECRET_KEY="$(cat ~/.cache/orgflow/testenv/secret_key)" ORGFLOW_FILES_DIR=~/.cache/orgflow/testenv/files

# 1. Migrate (announcements, messaging, documents, calendar 0001, and the Phase 7 permissions), as the migration role
ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py migrate

# 2. Demo data (each command does nothing when its data already exists)
ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py seed_demo_announcements
ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py seed_demo_messaging
ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py seed_demo_documents
ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py seed_demo_calendar

# 3. Access levels: one run per new module (adds the missing grants; never touches admin@ or the Owner)
for prefix in announcements. messaging. documents. calendar.; do
  ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py seed_demo_access_levels --prefix "$prefix"
done
```

Step 3 prints `Added N grants and M level assignments.` the first time and `Added 0 grants and 0 level assignments.` when run again. Without
step 3 the demo accounts have no Communication menu and nearly every case below fails. Then restart the API and the worker, rebuild the web
app (the phone needs the new APK). Sign in as `admin@zoje.test` (or `shamsul@zoje.test`, the Owner), open Administration > Modules and
switch on **Announcements**, **Messaging**, **Documents** and **Calendar** (all their features are on by default). On the phone sign out
and in once afterwards so the Me tab reloads.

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
| A (announcements) | nothing | A3 and A6 change the demo announcements; A9 changes the scheduled one; A12 moves `ctg.sales` to the Dhaka Office and its last step moves her back, so do not stop in between |
| B (messaging) | nothing | B2 creates the direct conversation B3 and B4 use; B7 creates the group B19 uses |
| C (documents) | nothing | C3 uploads the document C5 to C9 use |
| D (calendar) | nothing | D4 creates the event D8 uses; D6 creates the event D7 uses |
| E (cross checks) | A to D | Gates and the Administrator. E1 to E4 switch things off: switch them on again before the next case |
| F (phone) | A to E done, or the same accounts on the phone | F7 repeats B3 on the phone |

## Demo data you will use

| Item | Detail |
|---|---|
| Announcements | "Office closed for the Eid holidays" (everyone, pinned, asks for acknowledgement, by Arif Hossain `hr.head`; read by Mitu Das, Shirin Akter, Mahbub Alam; acknowledged by Mitu and Mahbub). "Chittagong Sales Office: showroom fit-out on Thursday" (branch Chittagong, by Mahbub Alam `ctg.manager`). "New product training for Sales" (scheduled in 2 days for the Sales department, by Haoran Lin `intl.sales`). "New leave application steps" (draft by Arif Hossain) |
| Conversations | Group **Sales Bangladesh** (admin Tanvir Ahmed `sales.head`; members Mitu Das, Mahbub Alam, Shirin Akter; Shakil Mahmud and Nusrat Jahan have no account, so they are not members; Tanvir, Mitu and Mahbub have read everything, Shirin has not). Group **Service team** (admin Rezaul Karim `service.manager`; Sohel Rana `service.engineer`, Anwar Hossain `warehouse`; Rezaul has read everything). Direct: Tanvir Ahmed and Mitu Das; Mingyu Chen (`md`) and Iftekhar Rahman (`country.manager`); Rezaul Karim and Anwar Hossain |
| Folders | **Company policies** (everyone may view; subfolder Leave and attendance; owner Arif Hossain). **HR** (tied to HR & Admin). **Technical service manuals** (tied to Technical Service; owner Rezaul Karim). **Sales** (tied to Sales; owner Haoran Lin; subfolder **Price lists**, confidential). **Chittagong Sales Office** (the Chittagong branch may edit; owner Mahbub Alam). No documents: upload some |
| Events | Organization: Monthly management review with China (monthly, in 3 days, 11:00), Dealer training day (in 9 days), Quarter-end accounts close (in 20 days). Sales calendar: **Sales Bangladesh weekly meeting** (every Monday 10:00 to 10:30, reminder 15 minutes, organizer Tanvir Ahmed; four invitations to people with an account: Mitu Das Accepted, Mahbub Alam No answer yet, Shirin Akter Declined, Haoran Lin No answer yet; Shakil Mahmud and Nusrat Jahan have no account, so they have none). Technical Service calendar: Service visit: Narayanganj Garments (in 4 days), Service visit: Savar Knitwear (in 6 days), organizer Rezaul Karim. Personal: "Customer visit: Gazipur Apparels" (Tanvir Ahmed, in 3 days) |
| People | Mitu Das `dhaka.sales`, Shirin Akter `ctg.sales`, Tanvir Ahmed `sales.head`, Haoran Lin `intl.sales`, Mahbub Alam `ctg.manager`, Iftekhar Rahman `country.manager`, Arif Hossain `hr.head`, Lima Khatun `hr.officer`, Rezaul Karim `service.manager`, Sohel Rana `service.engineer`, Anwar Hossain `warehouse`, Kamrul Islam `store`, Mingyu Chen `md`, Jianguo Zhou `chairman` |

## Who can do what

The Administrator (`admin`) holds none of the Phase 7 rights except what is open to everyone. The Owner (`shamsul`) holds all of them but has
no employee record. Scopes: **own** = only what concerns the person; **department** = the department and its sub-departments; **branch** =
everyone working there; **organization** = all.

| Account (email) | Access levels | Announcements | Messaging | Documents | Calendar |
|---|---|---|---|---|---|
| `admin` | Administrator only | reads what is aimed at everyone | none (403) | sees the folders open to everyone | sees the organization calendar |
| `shamsul` | Owner | everything | everything (including moderation) | everything (including administration) | everything |
| `hr.head` | HR Manager, Department Head, Line Manager, Employee | publish, manage, report (organization) | send, groups, **moderation** | create folders (organization), **administration** | organization events, department events (HR & Admin) |
| `hr.officer` | HR Officer, Employee | none | send | upload | own events |
| `chairman`, `md` | Management (`md` also Line Manager), Employee | publish, report (organization) | send | upload | organization events |
| `intl.sales` | Department Head, Line Manager, Employee | publish, manage, report (Sales department, all offices) | send, groups | create folders (Sales), upload | Sales department events |
| `finance.controller`, `service.manager`, `warehouse`, `it` | Department Head, Line Manager, Employee | the same for their own department | send, groups | create folders (own department), upload | own department's events |
| `country.manager` | Branch Manager, Line Manager, Employee | publish, manage, report (Dhaka Office) | send, groups | create folders, upload | own events |
| `ctg.manager` | Branch Manager, Line Manager, Employee | publish, manage, report (Chittagong Sales Office) | send, groups | create folders, upload | own events |
| `sales.head` | Sales Manager, Line Manager, Employee | none | send | upload | own events |
| `finance` | Finance Officer, Line Manager, Employee | none | send | upload | own events |
| `accounts`, `dhaka.sales`, `ctg.sales`, `service.engineer`, `store` | Employee (plus Payroll Officer for `accounts`, Sales Executive for the two sales accounts) | none | send | upload | own events |

Every account linked to an employee also holds Employee (it gives sending, uploading and personal events). An Employee sees only their own directory record, so they cannot start a direct message with someone they share no group with, and cannot
invite anyone to an event (they can answer invitations, and write in groups).

## A. Announcements

| # | Account | Steps | Expected |
|---|---|---|---|
| A1 | `dhaka.sales` | Communication > Announcements, view "For me" [`GET /announcements`] | The Eid announcement is first (pinned) with the chip Acknowledged and no unread dot; the Chittagong one is not listed; neither are the draft and the scheduled one |
| A2 | `ctg.sales` | Same ("All"), then the filter "Unread", then "To acknowledge" | "All": Eid (pinned) and the Chittagong showroom fit-out (unread). "Unread": the showroom fit-out. "To acknowledge": Eid only (she has read it but not acknowledged; the showroom fit-out does not ask for acknowledgement). "Only mine" exists only under "Written by me and my people", which she does not have |
| A3 | `store` | Open the Eid announcement, press "I have read this" [`GET`, `POST .../read`, `POST .../acknowledge`] | Opening the page marks it read by itself (the unread dot is gone from the list; the API `GET` alone does not mark it read); after the button the page says "You acknowledged this on <time>."; repeating changes nothing; the number of announcements to acknowledge on Home goes down by one |
| A4 | `store` | Open the Chittagong announcement and the draft by their address (`/announcements/<id>`) | Both: not found |
| A5 | `hr.head` | New announcement: title, text, Options "Pin to the top of the list", audience Everyone; Save draft; attach a PDF; Publish > Now [`POST /announcements`, `POST /files` purpose `announcements.attachment`, `POST .../attachments`, `POST .../publish`] | "Draft saved", then "Announcement published"; everyone except the author gets one notification whose title is the announcement's; the file downloads for others |
| A6 | `hr.head` | Edit its text and "Expires on"; try to change the audience of the published one [`PATCH`] | Text and expiry change; the page says "The audience of a published announcement cannot change." and the server refuses an audience change (409) |
| A7 | `intl.sales` | New announcement, "Selected people", department HR & Admin; Publish | Refused: "You may address only the departments..." on the audience (his scope is Sales). "Everyone" is not offered. (Choosing an access level cannot be done on screen for him; through the API it is refused at Save draft the same way) |
| A8 | `intl.sales` | New announcement for the Sales department and one person in it; Publish > Now | Published; Sales people see it and are told once; a person of another department (for example `hr.officer`) does not. `sales.head` (Sales Manager level, no announcement right) sees it as a reader |
| A9 | `intl.sales` | Announcements > "Written by me and my people", open "New product training for Sales"; "Take off the schedule"; Publish > Schedule for 5 minutes ahead (time zone shown on the field); then on the server run `run-check.sh announcements` after that time | Back to Draft, then "Scheduled for ..."; the check prints `1` (or `0` when the worker, which runs every 5 minutes, got there first). Either way the announcement is then Published and each Sales person (in China, Dhaka and Chittagong) was told exactly once; a second run prints `0` |
| A10 | `hr.head` | Open the Eid announcement, section "Who has read it"; filter Readers by Unread [`GET .../report`, `.../readers`] | The audience is every active account; read 3 or more, acknowledged 2 or more; a row per department (Read and acknowledged by department); Unread lists names without Mitu, Shirin and Mahbub |
| A11 | `ctg.manager` | Open the Chittagong announcement (his) and look for "Who has read it"; then open the Eid one | The first shows "Who has read it". The Eid one opens as a reader (it is addressed to everyone) but has no "Who has read it" section (his branch does not reach its audience; the API `GET .../report` answers 404) |
| A12 | `hr.head` + `ctg.sales` | Transfer `ctg.sales` (Shirin Akter) to the Dhaka Office (employee profile > Transfer), then open the showroom fit-out announcement as `ctg.sales` and press read | The announcement is gone from her list (the audience is checked again at every read); the direct address is not found. Last step: transfer her back (profile > Transfer, branch Chittagong Sales Office, department Sales, keep Mahbub Alam as her manager) and check that the showroom fit-out is listed again |
| A13 | `intl.sales` | Archive "New product training for Sales" | It leaves everyone's list; status Archived under "Written by me and my people" |
| A14 | `dhaka.sales` | Open `/announcements/new` | No "New announcement" button; the address shows "Page not found" (the phone says "You do not have permission to open this page.") |
| A15 | `hr.head` | Write an announcement whose text contains `<b>bold</b>` and a line starting with "- " | The page shows the characters `<b>bold</b>` as typed (no bold); the "- " line is a bullet |
| A16 | `ctg.sales` | Open an announcement aimed at departments and one person (A8's; she works in Sales) and look for who was addressed | A reader's Audience row shows the department or branch names at most, never the names of the individual people or access levels picked; the author sees all of them |

## B. Messaging

| # | Account | Steps | Expected |
|---|---|---|---|
| B1 | `sales.head` | Communication > Messages [`GET /messaging/conversations`] | Sales Bangladesh and the direct conversation with Mitu Das (one unread: her reply), newest first, each with its unread count and last message |
| B2 | `sales.head` | New message, search "Shirin", choose her; repeat the same [`POST /messaging/conversations`] | The first opens a new conversation, the second opens the same one (one conversation per pair) |
| B3 | `sales.head` | Write "Hello", Send | The message shows on the right; Shirin gets one notification "New message from Tanvir Ahmed" with no text; a second message adds no notification while she has not read |
| B4 | `ctg.sales` | Open the conversation, answer | Her unread in that conversation goes to 0; Tanvir's unread there becomes 1 |
| B5 | `dhaka.sales` | New message > search "Lima" (`hr.officer`) | Not offered: an Employee does not see the directory (a direct message by address is refused, `NOT_AVAILABLE`). `ctg.sales` is offered because both are in Sales Bangladesh |
| B6 | `dhaka.sales` | Open Sales Bangladesh and write | The members are listed ("Members"); `sales.head` and `ctg.manager` (who had read everything) get one notification each; `ctg.sales`, who still has unread messages, gets none |
| B7 | `country.manager` | New group "Pricing" with Mitu Das and Rezaul Karim; Group settings: add Anwar Hossain, Make admin for Mitu, remove Rezaul, rename to "Pricing and offers" | Each step works; `service.manager` now gets "not found" on the group; a non-admin member sees only "Leave group" and the list |
| B8 | `dhaka.sales` | Open Sales Bangladesh, Group settings > Leave group, confirm | "You left the group"; it disappears from her list; the group keeps an admin |
| B9 | `sales.head` | Add Mitu back to Sales Bangladesh and write "After" | Mitu sees only "After" and what is written later, nothing from before she was added or while she was away |
| B10 | `ctg.sales` | Message actions > Edit message on her message; then Edit history; then Delete | Others see "edited", later "This message was deleted"; Edit history lists the earlier texts for her only (another person gets not found); a deleted message cannot be edited |
| B11 | `ctg.sales` | Group settings > Mute; then `sales.head` writes | No notification for her; her unread number still goes up |
| B12 | `ctg.sales` | Search messages for a word that was written [`GET /messaging/search?q=...`] | Hits only from her conversations and only from when she joined |
| B13 | `ctg.sales` | Attach a picture ("Attach a file") and send | Members open it; a person outside the conversation gets not found when opening it by address |
| B14 | `dhaka.sales` | Message actions > Report on a message of Tanvir, with a reason | "Thank you, the message is reported"; reporting your own message is refused |
| B15 | `hr.head` | Messages > Reported messages; "Remove message" with a reason on the reported one | The text shows for the open report; after removal the message is "Removed by a moderator" for everyone; the sender gets a notification; the audit log has a security entry; removing an unreported message is not found |
| B16 | `hr.head` | Open the Sales Bangladesh conversation by its address | Not found: moderation reads only reported messages |
| B17 | `admin` | Open `/messaging` | "Page not found" (the Messages page needs the right to send); with the right, other people's conversations would still be not found |
| B18 | `dhaka.sales` + `sales.head` | Keep Sales Bangladesh open as `dhaka.sales`; as `sales.head` edit a message | Within 5 seconds the edited text appears for `dhaka.sales` without reloading |
| B19 | `country.manager`, `service.engineer` | In the group "Pricing and offers" (B7) write "Secret before"; add Sohel Rana (`service.engineer`, not yet a member); reply to "Secret before" with "Answer" | `service.engineer` sees "Answer" with a quote that reads "A message from before you joined": not the text "Secret before" and not its sender. Mitu (a member from the start) sees the quote with the text |
| B20 | `admin` then `ctg.sales` | Administration > Modules > Messaging: switch off the feature "Direct messages" (`messaging.direct`); as `ctg.sales` open Messages, search a word from a direct conversation, look at the unread number on Home | Direct conversations are gone from the list; their unread messages are not counted; search finds nothing from them; groups still work; a new direct message is refused. Switch the feature on again |
| B21 | `dhaka.sales`, `ctg.sales`, `hr.head` | Make two more reports first (`dhaka.sales` and `ctg.sales` each report a message of Tanvir, as in B14); `hr.head`: dismiss one, then in Reported messages filter "Dismissed" and "Removed" | Closed reports list who wrote and reported them and the reason, but show no message text; only the open reports show text |
| B22 | `dhaka.sales` | Group settings of Sales Bangladesh (API: `GET .../conversations/{id}`) | Each member is listed; whether a member muted the conversation is not shown for others (only your own setting appears) |

## C. Documents

| # | Account | Steps | Expected |
|---|---|---|---|
| C1 | `dhaka.sales` | Communication > Documents [`GET /documents/folders`] | Company policies and Sales (her department) |
| C2 | `ctg.sales` | Same | Company policies, Sales and Chittagong Sales Office |
| C3 | `intl.sales` | Open Sales > Upload a document: a PDF, title, optional note [`POST /files` purpose `documents.file`, then `POST .../documents`] | "Document uploaded", version 1; `dhaka.sales` can open and download it |
| C4 | `dhaka.sales` | Open Sales; look for Upload. Then as `ctg.sales` open Chittagong Sales Office | `dhaka.sales` has no Upload (the line says "You can view"); `ctg.sales` can upload (edit) |
| C5 | `intl.sales` | Open the document > "Upload a new version" | Version 2 is "(current)"; version 1 still downloads from "Version history" |
| C6 | `intl.sales` | Sales > Price lists (confidential): upload and download a document | The page says "Every download is recorded in the audit log."; the audit log (`admin`) has `document.download` with version and folder; opening the stored file directly (`/api/v1/files/<id>`) is refused |
| C7 | `intl.sales` | Sales > Manage access: "Chosen people only", add person `dhaka.sales` with Edit; save | `dhaka.sales` can now upload to Sales; `ctg.sales` keeps only View (the Sales department still gives its members View on top of the list, so she opens but cannot upload); the audit log has `folder.set_access` with security severity |
| C8 | `intl.sales` | New subfolder "2031" in Sales; as `dhaka.sales` check it; give the subfolder its own list (`ctg.sales` View) | The subfolder follows Sales until it sets its own; afterwards `dhaka.sales` loses it (the subfolder is not tied to a department) and `ctg.sales` sees it |
| C9 | `intl.sales`, `dhaka.sales`, `store` | Search documents for "price" | Hits only in folders each can open; `store` gets none; one letter is refused |
| C10 | `hr.head` | Documents: open Sales; try to list its documents; use Manage access | The folder is listed but "You cannot open this folder"; its documents are not found; setting access works and is audited. The folder row still shows its document count (a known open point for the PO: the count is sent to someone who may not open the folder) |
| C11 | `dhaka.sales` | Delete a document she uploaded (she can upload since C7); try to delete one `intl.sales` uploaded | The first works and the file is gone; the second is refused |
| C12 | `intl.sales` | Delete a folder holding a document; then an empty one | The first is refused (only an empty folder can be deleted); the second works |
| C13 | `store` | Open the Sales folder by its address | Not found |
| C14 | `admin` | Documents; open HR by its address | Only Company policies is listed; HR is not found (nor Technical service manuals) |
| C15 | `intl.sales` | Open the folder Sales > "Rename folder" and only change the name; then turn "Confidential" on and off again (folder edit); then open the audit log as `admin` | The rename alone is an ordinary audit entry (`folder.update`); each change of "Confidential" is a `folder.update` entry with security severity (a change of the folder's Department is too, but no screen sends it: the API `PATCH /documents/folders/{id}` with `department_id`). Rename the folder back to "Sales" afterwards; C16 and F16 to F18 use that name |
| C16 | `intl.sales` | Needs: a subfolder of Price lists with a document in it, and documents in two ordinary folders (upload them first). API only (no screen moves documents): `PATCH /documents/documents/{id}` with `folder_id` of Sales for a document in Price lists (confidential), then for one between two ordinary folders, and one from a subfolder of Price lists to an ordinary folder | The move works; the first and the third have a security-severity audit entry `document.update` (a move out of a confidential folder, also an inherited one, ends download auditing); the second is an ordinary entry |

## D. Calendar

| # | Account | Steps | Expected |
|---|---|---|---|
| D1 | `dhaka.sales` | Calendar, Month, then Agenda [`GET /calendar/events`] | The organization events, the Monday meetings of Sales with her state (Accepted); not Tanvir's Customer visit and not the Technical Service visits |
| D2 | `store` | Same | Organization events only; no Sales meeting and no service visits |
| D3 | `dhaka.sales` | Open the Sales Bangladesh weekly meeting, choose Decline, then Accept | "You answered Decline", then Accept; Tanvir sees the answer in "Invited" |
| D4 | `dhaka.sales` | New event: personal, title "Dentist", a time today or tomorrow, "Reminder" 30 minutes before; Save | "Event created"; only she can open it; `admin` and others get not found |
| D5 | `ctg.manager` | New event on the 31st of a month with 31 days, repeats "Every month", no end | Months with fewer days show it on their last day (28th or 29th, 30th) |
| D6 | `intl.sales` | New event, Calendar "Department" (Sales), invite Mitu Das and Shirin Akter; Save [`POST /calendar/events`] | Both are told once; Sales people see it; a person of another department (for example `store`) does not |
| D7 | `intl.sales` | Change the time of the D6 event; delete a second event you make first with invitees (not the weekly meeting, later cases use it) | Invitees get a "changed" and a "cancelled" notification |
| D8 | `dhaka.sales` | After D4, when the reminder time is near, run `run-check.sh calendar` on the server | The script prints `1`, or `0` when the worker (every 5 minutes) got there first. Either way exactly one "Reminder: Dentist" with the start time exists for her; a second run prints `0`; a repeating event reminds once per occurrence |
| D9 | `hr.head`, `dhaka.sales` | `hr.head`: New event, Calendar "Organization". `dhaka.sales`: open `/calendar/events/new` | HR may choose Personal, Organization and Department; `dhaka.sales` can make only personal events |
| D10 | `dhaka.sales` | Calendar > "Export (.ics)" | A `.ics` file with the events she sees, one entry per occurrence; a title with `;`, `,` or a line break is escaped; it opens in a calendar program |
| D11 | `hr.head` | With Leave on and a holiday defined: month view | Holidays show as "Holiday: <name>"; approved leave of the people HR may see shows as "On leave: <name>" (his own with the type) |
| D12 | `dhaka.sales`, `admin` | `dhaka.sales`: under "Show on the calendar" switch "Leave" and "Holidays" off. Then `admin` switches the Leave module off and `dhaka.sales` reloads the calendar | The overlays stop showing when switched off; with Leave off the switches are gone and nothing of leave or holidays shows; events still show |
| D13 | `dhaka.sales` | Create a task with a due date (Tasks on); open the calendar | The task shows under "My task due dates" on its day; with Tasks off it does not |
| D14 | `dhaka.sales` | API: ask for 90 days (`GET /calendar/events?from=<today>&to=<today+90>`), then for a bad date (`from=soon`) | 400 for both with a message (a period is at most 62 days) |
| D15 | `intl.sales` | Open the D6 event as the organizer, as Mitu (`dhaka.sales`), then as `ctg.manager` and as `hr.officer` | The organizer sees every invited person with the answer; an invited person sees the list too; a Sales person who was not invited (`ctg.manager` works in Sales) can open it but sees no list of invitees; a person outside Sales (for example `hr.officer`) gets not found |
| D16 | `dhaka.sales` | After D6 open Calendar > Invitations | The D6 event is listed with Accept, Maybe and Decline; answering removes it from the list |

## E. Cross checks

| # | Account | Steps | Expected |
|---|---|---|---|
| E1 | `admin` | Switch Messaging off (Administration > Modules), then open `/messaging` as `sales.head` | "Page not found" on the web for everyone (the phone shows "You do not have permission to open this page."); no new message notifications; switching on restores everything |
| E2 | `admin` | Switch off the feature "Direct messages" | A new direct conversation is refused ("This feature is turned off for your organization."); groups still work; see also B20 |
| E3 | `admin` | Switch off Calendar | The calendar is unavailable; no reminders are sent and none is recorded as sent (`run-check.sh calendar` prints `0`, also when the worker acts; after switching on again a due reminder is still sent by the next run); Leave and Tasks still work |
| E4 | `admin` | Switch off the feature "Sharing and access control" of Documents | Setting access is refused; reading and uploading still work |
| E5 | `admin` | Open the audit log (Administration) | Entries for announcement publish, group changes, folder access changes, downloads from confidential folders, event changes and message removals, each with the person who acted; no message text, no document content |
| E6 | `hr.head` | On the phone with notifications on, receive a message from Iftekhar Rahman (`country.manager`) while the app is closed | The notification says there is a new message and nothing of its text |
| E7 | `store` | Open every area (Announcements, Messages, Documents, Calendar) | Routes that need a right the account lacks (for example New announcement, Reported messages) show "Page not found" on the web; routes that show only what she may see show empty lists, never an error |

## F. On the phone (Android)

Sign in on the phone (the app asks for the server address once). The phone shows an area only when its module and feature are on and the
account holds the right: **Me > Communication** lists Announcements, Messages, Documents and Calendar (and "Reported messages" for a
moderator), with the unread numbers; Home shows a card only while something waits (unread messages, announcements for you, today's events or an
invitation). Times are in the organization's time zone. Messages refresh by polling every 5 seconds while the conversation is open and the app is
in front (also a conversation that is still empty); with the app closed a push message only says there is something new (never the text).

| # | Account | Steps on the phone | Expected |
|---|---|---|---|
| F1 | `it` (Imran Kabir; has not touched Eid in section A) | Me > Communication; Home | Announcements, Messages, Documents and Calendar rows; no "Reported messages"; Home lists the Eid announcement with "Needs acknowledgement" until it is read and acknowledged |
| F2 | `it` | Open the Eid announcement from Home, read it, press "I have read this" | Paragraphs and bullets are drawn as text (no markup); the button turns into "You acknowledged this on ..."; the Eid row leaves the Home card and the Me badge goes down by one (other unread announcements, such as the one from A5, still count) |
| F3 | `hr.head` | Announcements > New announcement: title, text, "Selected people" with the department Sales, "Ask people to acknowledge", Publish | Published; its page shows the audience, "People told" and the read report (counts, a row per department, readers filtered by All, Read, Unread, Acknowledged, Not acknowledged) |
| F4 | `intl.sales` | New announcement | No "Everyone" choice (department scope): only Selected people; departments other than Sales are refused by the server with a message |
| F5 | `hr.head` | Save a draft, schedule it for tomorrow 09:00, take it off the schedule | The draft shows "Scheduled for ..." in the organization's time zone, then "Draft" again; Delete draft asks first |
| F6 | `dhaka.sales` | Announcements | No "New announcement" button and no "I look after" tab; a link to the new-announcement address shows "You do not have permission" |
| F7 | `sales.head` | Messages > New message > search "Mitu Das"; write "Hello" and Send | The existing conversation with Mitu opens with the message on the right (assumes Mitu has read everything else from section B); Mitu's phone shows a Home card "Messages: 1 unread" within 15 seconds (or on opening the app) and the conversation with "1 unread"; opening it shows "Hello" and clears the badge |
| F8 | `ctg.sales` | In the conversation press "Message actions" under a message of Tanvir, choose Reply, send | The reply quotes the message; on her own message the actions are Reply, Edit, Edit history (after an edit) and Delete; on Tanvir's they are Reply and Report |
| F9 | `ctg.sales` | Edit her message, then delete it | "edited" shows after the edit, then "This message was deleted"; the other phone updates within 5 seconds while the conversation is open |
| F10 | `dhaka.sales` | Messages > New message | Only the people she may write to are listed (those she shares a group with: Tanvir Ahmed, Mahbub Alam, Shirin Akter); an Employee who shares no group (for example `store`) sees an empty list |
| F11 | `country.manager` | New message > Group: name "Pricing phone", add Mitu Das and Rezaul Karim, Create group; open Members | Group made; as admin: Rename, Add, Make admin, Remove; a member sees only Leave group and the list; "Mute this conversation" stops the notification but not the unread count |
| F12 | `ctg.sales` | Attach a PDF in a message (the system file chooser), Send | The file shows in the message; other members open it through the system sheet; someone outside the conversation cannot |
| F13 | `hr.head` | Receive a message from `country.manager` with the app closed (push on) | The notification says there is a new message and nothing of its text; tapping it opens that conversation |
| F14 | `hr.head` | Needs two open reports (earlier cases used them up: report two more messages as in B14). Me > Reported messages: dismiss one, remove another with a reason | Dismissed and Removed lists update and show no message text; the sender is told about a removal; nobody else sees the reported conversation |
| F15 | `dhaka.sales` | Documents: Company policies; open the folder | Folders she may open only; the line "You can view"; no Upload, no New subfolder, no Manage access |
| F16 | `intl.sales` | Documents > Sales > Upload a document (a PDF, title, note); open it; upload a new version with a note | Version 2 is current and version 1 stays in the list; "Open" downloads and opens the system share sheet; each version opens |
| F17 | `intl.sales` | Sales > Price lists (confidential): open a document | The page says every download is recorded; the audit log has `document.download` |
| F18 | `intl.sales` | Folder > Manage access: give `dhaka.sales` Edit (Person), save; make a subfolder and choose "Chosen people only" | `dhaka.sales` can now upload; the subfolder follows the folder above until it has its own list; "Everyone" is offered View and Edit only |
| F19 | `store` | Documents > search "price" | No results (nothing she may open) |
| F20 | `dhaka.sales` | Calendar: month view, press a day, switch to Agenda; switch Holidays, Leave, "My task due dates" off and on | Events of the day appear under the grid; the agenda lists the next 30 days; an overlay shows only when its module is on; the day buttons read the date and "n events" for a screen reader |
| F21 | `ctg.manager` | Invitation card (Mahbub Alam has not answered yet; Mitu accepted and Shirin declined): Accept the Sales Bangladesh weekly meeting; open the event; change your own "Remind me" to 30 minutes before | The answer shows on the organizer's event; the invitation card disappears; one reminder arrives before the next meeting |
| F22 | `intl.sales` | New event: title, start 09:00, end 10:00, repeat every week, invite Mitu Das; Save | The event repeats; Mitu sees it and is told; an end before the start is refused ("The end must be after the start."); a time such as 25:99 is refused |
| F23 | `hr.head`, `dhaka.sales` | `hr.head`: New event, kind "Organization". `dhaka.sales`: open the new-event address | HR may choose Personal, Organization and Department; `dhaka.sales` may make only personal events |
| F24 | `dhaka.sales` | Calendar > "Share calendar file (.ics)" | The system share sheet offers the file text; it opens in a calendar program |
| F25 | `admin` | Me and Home | The Administrator sees Announcements (aimed at everyone), the Documents folders open to everyone and the Calendar (organization events); no Messages row, no "New announcement", no "New event" |
| F26 | any | Switch the module off (Administration > Modules) while the app is open; pull to refresh | The area disappears from Me; a direct link shows "You do not have permission" |
| F27 | `sales.head`, `ctg.manager` | `sales.head`: Messages > New message > Mahbub Alam (no earlier case wrote to him directly; they share the Sales Bangladesh group), leave the new conversation open and empty. `ctg.manager` (a second phone, or the web) opens that conversation and writes "Hi" | Within about 5 seconds "Hi" appears on `sales.head`'s open, empty conversation without leaving it |
| F28 | `service.engineer` | After B19 open the group "Pricing and offers" on the phone | The reply shows the quote "A message from before you joined" and no text of the earlier message |
