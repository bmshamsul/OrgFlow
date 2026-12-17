# Test cases: Phase 7, Communication and collaboration (Announcements, Messaging, Documents, Calendar) by role

Test server: the web address in `~/Desktop/OrgFlow-test-environment.txt`. Company: Meghna Trading Ltd. Passwords are in that file;
every email ends with `@meghna.test`.

**What exists now.** The four backends (64 API operations, background jobs, demo data), the web screens and the Android screens. Sections A to E
are written against the API (for example with `curl` and a token from `POST /api/v1/auth/token`, or the generated client); each case names the
action and, in brackets, the route. A case passes only if the *result* matches, on whichever client you use. Section F repeats the main
cases on the phone, screen by screen.

**Before testing** (by the person who runs the test server), in this order: (1) migrate (announcements, messaging, documents and calendar
0001 and 0002 and the new permissions); (2) `manage.py seed_demo_announcements`, `seed_demo_messaging`, `seed_demo_documents`,
`seed_demo_calendar` (each does nothing when its data exists); (3) `manage.py seed_demo_access_levels --prefix announcements.` and the same for
`messaging.`, `documents.` and `calendar.` (adds the grants to Employee, Department Head, Branch Manager, HR Manager and Management; prints
`Added 0 grants and 0 level assignments.` the second time; never touches `admin@`); (4) restart the API and the worker. Then sign in as
`admin@meghna.test` and switch on **Announcements**, **Messaging**, **Documents** and **Calendar** (Administration > Modules). A fresh
`seed_demo_company` does steps 2 and 3 by itself.

**Background work.** `announcements.publish_due` and `calendar.reminders` run every 5 minutes in the worker. `manage.py jobs_worker --once` runs
what is due. The seeded scheduled announcement is due in 2 days, so case A9 needs the time to pass or the date changed in the database.

Reading rule for every role: something outside your reach is "not found" (404), never "forbidden". A conversation you are not in, a draft
that is not yours, a folder you cannot open and another person's personal event all answer 404, also for `admin@`.

| Section | Depends on | Why |
|---|---|---|
| A (announcements) | nothing | A3 and A6 change the demo announcements; A9 needs time |
| B (messaging) | nothing | B2 creates the direct conversation B3 and B4 use |
| C (documents) | nothing | C3 uploads the document C5 to C9 use |
| D (calendar) | nothing | D4 creates the event D5 to D8 use |
| E (cross checks) | A to D | Gates and the Administrator |

## Demo data

| Item | Detail |
|---|---|
| Announcements | "Office closed for the Eid holidays" (everyone, pinned, asks for acknowledgement, by Arif Hossain `hr.head`; read by Mitu Das, Shirin Akter, Rafiq Islam; acknowledged by Mitu and Rafiq). "Chittagong branch: fire drill on Thursday" (branch Chittagong, by Mahbub Alam `ctg.manager`). "Sales kickoff next week" (scheduled in 2 days for the Sales department, by Tanvir Ahmed `sales.head`). "New leave application steps" (draft by Arif Hossain) |
| Conversations | Group **Sales team** (admin Tanvir Ahmed; Mitu Das, Rafiq Islam, Shirin Akter, Sharmin Nahar, Mamun Mia; Shakil Mahmud has no account); direct Tanvir Ahmed and Mitu Das; direct Farida Rahman (`md`) and Arif Hossain |
| Folders | **Company policies** (everyone may view; subfolder Leave and attendance; owner Arif Hossain). **HR** (tied to Human Resources). **Sales** (tied to Sales; subfolder **Price lists**, confidential). **Chittagong Branch** (the Chittagong branch may edit; owner Mahbub Alam). No documents: upload some |
| Events | Organization: All-hands meeting (monthly, in 2 days), Safety training (in 9 days), Quarter-end accounts close (in 20 days). Sales calendar: **Sales team weekly meeting** (every Monday 10:00 to 10:30, reminder 15 minutes, five invitations: Mitu and Rafiq accepted, Shirin maybe, Sharmin pending, Mamun declined). Personal: Customer visit with Padma Textiles (Tanvir Ahmed, in 3 days) |

## Who can do what

| Account | Access levels | Announcements | Messaging | Documents | Calendar |
|---|---|---|---|---|---|
| `admin` | Administrator only | reads what is aimed at everyone | none | sees "everyone" folders it is in | sees the organization calendar |
| `hr.head` | HR Manager, Department Head, Line Manager, Payroll Officer | publish, manage, report (organization) | send, groups, **moderation** | create folders (organization), **administration** | organization events, department events |
| `hr.officer` | HR Officer, Employee | none | send | upload | own events |
| `chairman`, `md` | Management | publish, report (organization) | send | upload | organization events |
| `sales.head` | Department Head, Line Manager | publish, manage, report (Sales department) | send, groups | create folders (Sales), upload | Sales department events |
| `ctg.manager` | Branch Manager, Line Manager | publish, manage, report (Chittagong branch) | send, groups | create folders, upload | own events |
| `ho.sales`, `ctg.sales`, `syl.sales` | Employee, Sales Executive | none | send | upload | own events |
| `syl.ops` | Employee | none | send | upload | own events |

An Employee sees only their own directory record, so they cannot start a direct message or invite anyone (they can answer, and write in groups).

## A. Announcements

| # | Account | Steps | Expected |
|---|---|---|---|
| A1 | `ho.sales` | See my announcements (`GET /announcements`) | The Eid announcement is first (pinned) with `read: true`; the Chittagong and Sales ones are not listed; the draft and the scheduled one are not listed |
| A2 | `ctg.sales` | Same | Eid **and** the Chittagong fire drill (newest after the pinned one); `unread=true` lists the fire drill only (`GET /announcements?unread=true`) |
| A3 | `syl.ops` | Open the Eid announcement (`GET /announcements/{id}`), then mark it read (`POST .../read`), then acknowledge (`POST .../acknowledge`) | Opening does not mark it read; read gives `read_at`; acknowledge gives `acknowledged_at`; repeating either changes nothing; `GET /announcements/summary` shows `to_acknowledge` going down by one |
| A4 | `syl.ops` | Open the Chittagong announcement, and the draft | Both are 404 |
| A5 | `hr.head` | Write an announcement for everyone (`POST /announcements`, audience `organization`), pinned, with a file (`POST /files` purpose `announcements.attachment`, then `POST .../attachments`), publish (`POST .../publish`) | It is created as `draft`, becomes `published`, everyone except the author gets one notification "title" with an empty text; the file downloads for others (`GET /files/{id}`) |
| A6 | `hr.head` | Change its text and expiry; try to change the audience after publishing (`PATCH`) | Text and expiry change; the audience change is refused with 409 |
| A7 | `sales.head` | Write an announcement for the Human Resources department | 400 on `targets`, "You may address only the departments..." (his scope is Sales). The same for "everyone" and for an access level |
| A8 | `sales.head` | Write one for the Sales department and one person in it; publish | Published; Sales people see it; a person of another department does not |
| A9 | `sales.head` | Open "Sales kickoff next week" (`GET /announcements/managed?status=scheduled`); take it off the schedule (`POST .../unschedule`); schedule it again for 5 minutes ahead; wait 5 to 10 minutes (or run `jobs_worker --once`) | Back to draft, then scheduled, then `published` by the worker; the Sales people are notified once; a second worker run changes nothing |
| A10 | `hr.head` | Read the status report of the Eid announcement (`GET .../report`, `.../readers?which=unread`) | Audience = every active account; read 3 (or more), acknowledged 2 (or more); a row per department with audience, read, acknowledged; `unread` lists names without Mitu, Shirin, Rafiq |
| A11 | `ctg.manager` | Report of the Chittagong announcement (his) and of the Eid one | 200 for his own, 404 for the Eid one (written by someone outside his branch) |
| A12 | `ctg.manager` | Move yourself: ask HR to transfer `ctg.sales` to Sylhet; open the fire drill as `ctg.sales` | The announcement disappears for `ctg.sales` after the transfer (audience checked again at read), and `POST .../read` is 404 |
| A13 | `sales.head` | Archive the "Sales kickoff" announcement | It leaves everyone's feed; `GET /announcements/managed?status=archived` lists it |
| A14 | `ho.sales` | Try to write an announcement | 403 |
| A15 | `hr.head` | Write an announcement with `<b>bold</b>` in the text | The text is stored and returned as typed (no HTML is interpreted); a client must draw it as text |

## B. Messaging

| # | Account | Steps | Expected |
|---|---|---|---|
| B1 | `sales.head` | List conversations (`GET /messaging/conversations`) | Sales team and the direct with Mitu Das, newest first, each with `unread` and the last message |
| B2 | `sales.head` | Start a direct message with `ctg.sales` Shirin Akter (`POST /messaging/conversations`, kind `direct`); repeat | 201 the first time, 200 the second with the same id |
| B3 | `sales.head` | Send "Hello" (`POST .../messages`) | 201; Shirin gets one notification "New message from Tanvir Ahmed" with an empty text; sending a second message adds no notification while she has not read |
| B4 | `ctg.sales` | Read the conversation (`GET .../messages`), mark it read, answer | Her unread count goes 2, 0; Tanvir's unread becomes 1 |
| B5 | `ho.sales` | Start a direct message with `hr.officer` (`POST /messaging/conversations`, kind `direct`) | 400 `NOT_AVAILABLE`: an Employee does not see the directory. Two people who share a group can message each other: `ho.sales` and `ctg.sales` are both in Sales team, so starting a direct message with `ctg.sales` works |
| B6 | `ho.sales` | Open the Sales team group (`GET .../conversations/{id}`) and write | Members listed; the message is delivered to the others (they get one notification each when up to date) |
| B7 | `sales.head` | Create a group "Pricing" with Mitu and Rafiq (`kind: group`, `member_ids`); add Shirin; make Mitu admin; remove Rafiq; rename | Each step succeeds; Rafiq now gets 404 on the group; a non-admin doing the same gets 403 |
| B8 | `ho.sales` | Leave the "Sales team" group (`POST .../leave`) | 204; the group disappears from her list; the group keeps an admin |
| B9 | `sales.head` | Add Mitu back and write a message | Mitu sees only what is written after she was added |
| B10 | `ctg.sales` | Edit her message (`PATCH /messaging/messages/{id}`), then read its history (`GET .../history`), then delete it | The others see "edited" and later a deleted message with an empty text; history lists the earlier texts for her only; another person gets 404 on the history; a deleted message cannot be edited |
| B11 | `ctg.sales` | Mute the group (`PATCH ... {"muted": true}`); have `sales.head` write | No notification for her; her unread count still goes up |
| B12 | `ctg.sales` | Search for a word from a message (`GET /messaging/search?q=...`) | Hits only from her conversations |
| B13 | `ctg.sales` | Attach a picture to a message (`POST /files` purpose `messaging.attachment`, then `file_ids`) | Members download it (`GET /files/{id}`); a person outside the conversation gets 404 |
| B14 | `ho.sales` | Report a rude message of Tanvir (`POST .../report`) | 201; reporting your own message is 409 |
| B15 | `hr.head` | List reports (`GET /messaging/reports`), remove the reported message with a reason (`POST .../remove`) | The message becomes deleted for everyone with "removed by a moderator"; the sender gets a notification; an audit entry with security severity exists; removing an unreported message is 404 |
| B16 | `hr.head` | Open the Sales team conversation or list its messages | 404: moderation reads only reported messages |
| B17 | `admin` | `GET /messaging/conversations` | 403 (no messaging right); even with the right, other people's conversations are 404 |
| B18 | any | Poll: `GET .../messages?changed_since=<cursor>` after an edit by another person | Returns the edited message once, with a higher cursor; asking again with the new cursor returns nothing |

## C. Documents

| # | Account | Steps | Expected |
|---|---|---|---|
| C1 | `ho.sales` | List folders (`GET /documents/folders`) | Company policies and Sales (her department) |
| C2 | `ctg.sales` | Same | Company policies, Sales and Chittagong Branch |
| C3 | `sales.head` | Upload a PDF (`POST /files` purpose `documents.file`), add it to Sales (`POST /documents/folders/{id}/documents`) | 201 with version 1; `ho.sales` can open and download it (`GET /documents/documents/{id}/download`) |
| C4 | `ho.sales` | Add a document to Sales | 403 (view only); in **Chittagong Branch** `ctg.sales` can add (edit) |
| C5 | `sales.head` | Upload a second version | Version 2 is current; `?version=1` still downloads the first |
| C6 | `sales.head` | Add a document to **Price lists** and download it | Download works; the audit log has `document.download` with version and folder (`GET /api/v1/audit-entries`, admin or HR with the audit right); downloading via `GET /files/{file id}` is 404 |
| C7 | `sales.head` | In Sales, set access (`PUT .../access`): mode own, entries `ho.sales` edit | `ho.sales` can now add documents; `ctg.sales` loses Sales; the audit has `folder.set_access` (security) |
| C8 | `sales.head` | Make subfolder "2031" under Sales; list it as `ho.sales`; give the subfolder its own access (`ctg.sales` view) | The subfolder follows Sales until it sets its own; after that `ho.sales` loses it and `ctg.sales` sees it (in her list as shared) |
| C9 | `sales.head` | Search "price" (`GET /documents/search?q=price`) as `sales.head`, `ho.sales`, `syl.ops` | Hits only in folders each can read; `syl.ops` gets none; one letter is refused with 400 |
| C10 | `hr.head` | Folders: list, open Sales (`GET .../folders/{id}`), try to list its documents | The administration right shows every folder with `can_read: false`; its documents answer 404; setting access works and is audited |
| C11 | `ho.sales` | Delete a document she uploaded; try to delete one `sales.head` uploaded | The first works (the file is gone: `GET /files/{id}` is 404); the second is 403 |
| C12 | `sales.head` | Delete a folder with a document, then an empty one | 409 for the first, 204 for the second |
| C13 | `syl.ops` | Open Sales (`GET /documents/folders/{id}`) | 404 |
| C14 | `admin` | `GET /documents/folders` and open HR | Only Company policies is listed; HR is 404 |

## D. Calendar

| # | Account | Steps | Expected |
|---|---|---|---|
| D1 | `ho.sales` | `GET /calendar/events?from=<today>&to=<today+28>` | The organization events, four Monday meetings of Sales, her accepted/pending state (`my_response`); not the Customer visit |
| D2 | `syl.ops` | Same | Organization events only; no Sales meeting |
| D3 | `ho.sales` | Answer the weekly meeting (`POST .../respond`) with `declined`, then `accepted` | The answer changes; Tanvir sees it in the invitees list |
| D4 | `ho.sales` | Add a personal event with a 30 minute reminder (`POST /calendar/events`) | 201; only she (and invitees) can open it; `admin` and others get 404 |
| D5 | `ctg.manager` | Add a personal event on the 31st of this month repeating monthly | The next months show it on their last day when shorter (28th/29th, 30th) |
| D6 | `sales.head` | Add an event to the Sales calendar, invite Mitu and Rafiq (`calendar: department`, `department_id`, `invitee_ids`) | Both are notified; Sales people see it; a person of another department does not |
| D7 | `sales.head` | Change the time of that event; delete another | Invitees get "changed" and "cancelled" notifications |
| D8 | `ho.sales` | Wait until 30 minutes before the personal event of D4 (or run `jobs_worker --once` in the window) | One reminder notification; running again sends none; a repeating event reminds once per occurrence |
| D9 | `hr.head` | Add an organization event (`calendar: organization`); try as `ho.sales` | 201 for HR; 403 for `ho.sales` |
| D10 | `ho.sales` | Download my calendar (`GET /calendar/export.ics`) | A `.ics` file with the events she sees, one entry per occurrence; a title with `;`, `,` or a line break is escaped; opens in a calendar program |
| D11 | `hr.head` | With Leave on and a holiday defined: `GET /calendar/events?...` | `holidays` lists it; `leave` lists approved leave of the people HR may see ("On leave", no type) and his own with the type |
| D12 | `ho.sales` | Same with Leave switched off | `holidays` and `leave` are empty; events still show |
| D13 | `ho.sales` | Create a task with a due date (Tasks on) and open the calendar | The task appears under `tasks` on its day; with Tasks off it does not |
| D14 | `ho.sales` | Ask for 90 days; ask for a bad date | 400 for both |

## E. Cross checks

| # | Account | Steps | Expected |
|---|---|---|---|
| E1 | `admin` | Switch Messaging off | `GET /messaging/conversations` is 403 `MODULE_DISABLED` for everyone; no new message notifications; switching on restores everything |
| E2 | `admin` | Switch off feature `messaging.direct` | A new direct conversation is refused (403 `FEATURE_DISABLED`); groups still work |
| E3 | `admin` | Switch off Calendar | `GET /calendar/events` 403; no reminders are sent; Leave and Tasks still work |
| E4 | `admin` | Switch off `documents.sharing` | Setting access is refused; reading and uploading still work |
| E5 | `admin` | Open the audit log | Entries for announcement publish, group changes, folder access changes, document downloads from confidential folders, event changes and message removals, each with the person who acted; no message text, no document content |
| E6 | `hr.head` | Push: on the phone with notifications on, receive a message from Tanvir while the app is closed | The notification says there is a new message and nothing of its text (see F13 for the phone) |
| E7 | any | Use an account that holds none of the Phase 7 rights on every route of the four modules | Routes that need a right answer 403; routes that show only what you may see answer 200 with empty lists |

## F. On the phone (Android)

Sign in on the phone (the app asks for the server address once). The phone shows an area only when its module and feature are on and the
account holds the right: **Me > Communication** lists Announcements, Messages, Documents and Calendar (and "Reported messages" for a
moderator), with the unread numbers; Home shows a card only while something waits (unread messages, announcements for you, today's events or an
invitation). Times are in the organization's time zone. Messages refresh by polling every 5 seconds while the conversation is open and the app is
in front; with the app closed a push message only says there is something new (never the text).

| # | Account | Steps on the phone | Expected |
|---|---|---|---|
| F1 | `syl.ops` | Me > Communication; Home | Announcements, Messages, Documents and Calendar rows; no "Reported messages"; Home lists the Eid announcement with "Needs acknowledgement" until it is read and acknowledged |
| F2 | `syl.ops` | Open the Eid announcement from Home, read it, press "I have read this" | Paragraphs and bullets are drawn as text (no markup); the button turns into "You acknowledged this on ..."; the Home card and the Me badge go away; the filter "To acknowledge" is empty |
| F3 | `hr.head` | Announcements > New announcement: title, text, "Selected people" with the department Sales, "Ask people to acknowledge", Publish | The announcement is published; its page shows the audience, "People told" and the read report (read and acknowledged counts, a row per department, readers filtered by All, Read, Unread, Acknowledged, Not acknowledged) |
| F4 | `sales.head` | New announcement | No "Everyone" choice (department scope): only Selected people; departments other than Sales are refused by the server with a message |
| F5 | `hr.head` | Save a draft, schedule it for tomorrow 09:00 (the date sheet, then the time), take it off the schedule | The draft shows "Scheduled for ..." in the organization's time zone, then "Draft" again; Delete draft asks first |
| F6 | `ho.sales` | Announcements | No "New announcement" button and no "I look after" tab; opening /announcements/new by a link shows "You do not have permission" |
| F7 | `sales.head` | Messages > New message > search for Mitu Das; write "Hello" and Send | A conversation opens with the message on the right; Mitu's phone shows a Home card "Messages: 1 unread" within 15 seconds (or on opening the app) and the conversation with "1 unread"; opening it shows "Hello" and clears the badge |
| F8 | `ctg.sales` | In the conversation press "Message actions" under a message of Tanvir and choose Reply, then send | The reply quotes the message; on her own message the actions are Reply, Edit, Edit history (after an edit) and Delete; on Tanvir's they are Reply and Report |
| F9 | `ctg.sales` | Edit her message, then delete it | "edited" shows after the edit, then "This message was deleted"; the other phone updates within 5 seconds while the conversation is open |
| F10 | `ho.sales` | Messages > New message | Only the people she may write to are listed (those she shares a group with); an Employee who shares no group sees an empty list |
| F11 | `sales.head` | New message > Group: name "Pricing", add Mitu and Rafiq, Create group; open Members | Group made; as admin: Rename, Add, Make admin, Remove; a member sees only Leave group and the list; "Mute this conversation" stops the notification but not the unread count |
| F12 | `ctg.sales` | Attach a PDF in a message (the system file chooser), Send | The file shows in the message; other members open it through the system sheet; someone outside the conversation cannot |
| F13 | `hr.head` | Receive a message with the app closed (push on) | The notification says there is a new message and nothing of its text; tapping it opens that conversation |
| F14 | `hr.head` | Me > Reported messages: dismiss one, remove another with a reason | Dismissed and Removed lists update; the sender is told about a removal; nobody else sees the reported conversation |
| F15 | `ho.sales` | Documents: Company policies; open the folder | Folders she may open only; the line "You can view"; no Upload, no New subfolder, no Manage access |
| F16 | `sales.head` | Documents > Sales > Upload a document (choose a PDF, title, note); open it; upload a new version with a note | Version 2 is current and version 1 stays in the list; "Open" downloads and opens the system share sheet; each version opens |
| F17 | `sales.head` | In Sales > Price lists (confidential): open a document | The page says every download is recorded; the audit log has `document.download` |
| F18 | `sales.head` | Folder > Manage access: give `ho.sales` Edit (Person), save; make a subfolder and choose "Chosen people only" | `ho.sales` can now upload; the subfolder follows the folder above until it has its own list; "Everyone" is offered View and Edit only |
| F19 | `syl.ops` | Documents > search "price" | No results (nothing she may open) |
| F20 | `ho.sales` | Calendar: month view, press a day, switch to Agenda; switch Holidays, Leave, "My task due dates" off and on | Events of the day appear under the grid; the agenda lists the next 30 days; an overlay shows only when its module is on; each switch changes what is listed |
| F21 | `ho.sales` | Invitation card: Accept the Sales weekly meeting; open the event; change "Remind me" to 15 minutes before | The answer shows on the organizer's event; the invitation card disappears; one reminder arrives before the next meeting |
| F22 | `ho.sales` | New event: title, start 09:00, end 10:00, repeat every week, invite Rina; Save | The event repeats; the invited see it and are told; an end before the start is refused ("The end must be after the start."); a time such as 25:99 is refused |
| F23 | `hr.head` | New event with the kind "Organization"; as `ho.sales` open /calendar/events/new | HR may choose Personal, Organization and Department; `ho.sales` may make only personal events |
| F24 | `ho.sales` | Calendar > "Share calendar file (.ics)" | The system share sheet offers the file text; it opens in a calendar program |
| F25 | `admin` | Me and Home | The Administrator sees Announcements (aimed at everyone), the Documents folders open to everyone and the Calendar (organization events); no Messages row, no "New announcement", no "New event" |
| F26 | any | Switch the module off (Administration > Modules) while the app is open; pull to refresh | The area disappears from Me; a direct link shows "You do not have permission" |
