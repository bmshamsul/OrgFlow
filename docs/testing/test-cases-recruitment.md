# Test cases: Recruitment, the careers website add-on and interview calendar events

PO decisions 2026-12-25 08:40 and 10:44. Accounts are the ZOJE demo accounts (`@zoje.test`, see `test-accounts.md`; passwords are in the Product
Owner's environment file). The module `recruitment` starts **off**: sign in as `admin` and switch it on in Administration > Modules (with
**HR** if you want onboarding in case H4).

## Setup on an existing database (once)

1. Run the migrations as the migrator role: `files.0002` (a CV has no uploader), `recruitment.0001`, `recruitment.0002` (the add-on settings) and `calendar.0002` (events kept by another module). Migrating also gives the Administrator level the new right `recruitment.addon.manage`.
2. `manage.py seed_demo_recruitment` adds three openings (Sales Executive in Chittagong, published with six applicants, an interview in
   the past with two scorecards, one upcoming interview and an offer; Service Engineer, closed, whose hire is an existing employee;
   IT Support Officer, a draft). `manage.py seed_demo_history_recruitment` adds four closed openings of the past year.
3. `manage.py seed_demo_access_levels --prefix recruitment.` gives the HR Manager and HR Officer levels `recruitment.hiring.manage` (the HR Manager also `recruitment.addon.manage`),
   the Department Head level the right to ask for and approve positions, and the Department Head and Line Manager levels the interview right.
4. Enable the module and, for hiring, **HR** with a default onboarding checklist (Administration > HR settings).

| Who | Email | Rights in this document |
|---|---|---|
| HR manager | `hr.head` | manages recruitment (all openings, candidates, salary ranges, offers, hiring); also a department head (HR & Admin) |
| HR officer | `hr.officer` | manages recruitment |
| Department head | `service.manager` | asks for positions in Technical Service; interviews |
| Branch manager | `country.manager` | line manager of `service.manager`: approves the request; no recruitment right of their own |
| Line manager | `sales.head` | interviews (own interviews only) |
| Employee | `service.engineer` | nothing in Recruitment |
| Administrator | `admin` | nothing in Recruitment (business data) |
| Owner | `owner` | everything |

## A. Position requests

| # | Account | Steps | Expected |
|---|---|---|---|
| A1 | `service.manager` | Recruitment > Position requests > Ask for a position. Leave the title empty and press Send for approval | "Enter a title." and "Enter a reason." appear; nothing is sent |
| A2 | `service.manager` | Fill title "Service Technician", department Technical Service, 2 positions, reason "More installations". Send | "The request was sent for approval." The dialog has **no** salary fields. The row says "Waiting for approval" |
| A3 | `service.manager` | Try department Sales in the same dialog | The server refuses ("You cannot ask for a position here."): the head reaches Technical Service only |
| A4 | `country.manager` | Approvals > To decide: open the request. Approve | The request page shows the position, department, number and reason; **no** salary range |
| A5 | `service.manager` | Notifications | "Request approved" (only they are told) |
| A6 | `hr.head` | Notifications; Recruitment > Job openings | "A position was approved" (HR only, nobody else); a draft opening "Service Technician" exists with the requester as hiring manager |
| A7 | `hr.head` | Position requests | The request shows its salary range columns only in the detail (HR sees the range if the requester gave one) |
| A8 | `service.engineer` | Open `/recruitment/positions` | The menu has no Recruitment group; the address shows "No access" |
| A9 | `service.manager` | Ask again, then press Withdraw on the new row | "The request was withdrawn." Status "Cancelled"; the approver's inbox no longer lists it |

## B. Openings and publishing

| # | Account | Steps | Expected |
|---|---|---|---|
| B1 | `hr.head` | Job openings > the draft from A6 > Details: write a description with `## About` and a `- list`, set the closing date, press Publish | Publishing without a description is refused ("Write the description first."); with one, "The opening is on the website." and the line "On the website" appears |
| B2 | `hr.head` | Tick "Show the salary range on the website" and save | Off by default; see D3 for the public effect |
| B3 | `hr.head` | Take down, Close opening, Reopen | Each works; a closed opening cannot be edited until reopened |
| B4 | `hr.head` | Settings tab of an opening: rename "Screening" to "Phone screen", add a stage "Test task", move it up, remove it again; try to remove Applied | Applied, Hired and Rejected have no remove button; a stage with candidates cannot be removed (a message says so) |
| B5 | `hr.head` | Settings tab: add the criterion "Languages", remove "Culture fit", save | New scorecards of this opening use the new list |
| B6 | `sales.head` | Open `/recruitment/openings` | "No access" (interview right only) |

## C. Candidates and the pipeline

| # | Account | Steps | Expected |
|---|---|---|---|
| C1 | `hr.officer` | Sales Executive, Chittagong > Candidates | Columns Applied, Screening, Interview, Offer, Hired, Rejected; six seeded people; each card shows source and date |
| C2 | `hr.officer` | Drag a card from Applied to Screening; then use "Move <name>" > Interview on another card | "Moved to ..." both times; counts change; the candidate page History shows who and when |
| C3 | `hr.officer` | Move a card to Rejected | A dialog asks for a reason (and "The candidate withdrew"); sending it empty says "Enter a reason."; with a reason the card leaves the board (turn on "Show rejected" to see it) |
| C4 | `hr.officer` | Move a card to Hired | The candidate page opens instead (hiring is its own step, see H) |
| C5 | `hr.officer` | Add a candidate by hand with a PDF CV; add the same email again | The second is refused ("already applied for this opening") |
| C6 | `hr.officer` | Candidate page: attach a Word CV; open the CV | The file opens in the viewer |

## D. The careers website add-on (no page in OrgFlow; no sign-in for applicants)

OrgFlow has no careers page. The organization's own website shows the positions and the application form through a small script, and only the websites HR (or the Administrator) allowed. Applications arrive in Recruitment as before.

### D0. Try it on the sample website (this computer only)

| # | Steps | Expected |
|---|---|---|
| D0.1 | In a terminal: `python3 scripts/careers-addon-sample/serve.py` | "Sample company website on http://localhost:4190" |
| D0.2 | Sign in as `hr.head` (or `admin`). Menu: Recruitment > Careers website add-on | The page shows the switch (off), no allowed website, and "A key is made when you switch the add-on on." |
| D0.3 | Type `http://localhost:4190` in "Website address", tick "Show the careers add-on on the websites below", Save | "The add-on settings were saved." A key and the code to copy appear |
| D0.4 | Copy the key. Open `http://localhost:4190/` and paste your OrgFlow address (for example `https://relaxed-gelding-ideally.ngrok-free.app`) and the key into the form on the page, press "Show the positions" | The page of the made-up company "Meghna Textiles" lists the published, open openings under "Open positions", in a box of their own; the page's ugly red capital headings do not leak into the box |
| D0.5 | The same page with the address `http://localhost:4190/?server=<your OrgFlow address>&key=<key>` | The same list, without asking |

### D. What an applicant sees (the sample page above)

| # | Steps | Expected |
|---|---|---|
| D1 | Search box: type part of a title or an office | The list narrows; "There are no open positions right now…" when nothing matches |
| D2 | Open a position | Title, department, office, closing date, description (bold and lists shown, no raw markup), requirements and the application form; "All positions" goes back and focus returns to the same position |
| D3 | Look for the salary | Not shown unless HR ticked "Show the salary range on the website" (B2) |
| D4 | Press "Send my application" empty | Messages: name, email, CV, consent; the first problem gets the focus; a screen reader hears the messages |
| D5 | Fill in name, email, choose country code Bangladesh (+880) and type `1712 345678`, a PDF CV, tick the consent. Send | "Application sent. Thank you, we received your application for <title>." The candidate appears in the Applied column (as `hr.officer`) |
| D6 | Apply again with the same email and different words | The same thank-you appears; nothing changes in the pipeline (no second candidate) |
| D7 | Attach a `.png`, a `.txt` or a file over 10 MB | Refused with a message about the file; nothing is stored |
| D8 | Send 6 applications in an hour from one address | The sixth is refused: "Too many applications from this connection." |
| D9 | Take an opening down (Unpublish) and press "Send" on an already open form | "This position is closed and no longer accepts applications."; the list no longer shows it |
| D10 | Set the closing date of an open opening to yesterday (as HR) and reload | The position is gone from the list |
| D11 | Browser developer tools > Application | No cookie and no local storage was written by the add-on (the sample page itself stores the OrgFlow address and key you typed, in local storage of the sample site) |
| D12 | Try to open the CV of an applicant at `/api/v1/files/<id>` without signing in | 401; and as `service.engineer` 404 |
| D13 | Open the page in a phone-sized window (375 px wide) | One column; the form fields fill the width; nothing sideways |
| D14 | Keyboard only: Tab through the list, a position and the form | Every control is reachable with a visible outline; Enter on a position opens it |

### D15 and later: who may show the add-on (the server decides, not the page)

| # | Steps | Expected |
|---|---|---|
| D15 | Open the sample page at another address, for example `http://127.0.0.1:4190/` (same server, different website address) with the same key | "Open positions cannot be shown right now." The website is not on the allowed list. Nothing else is shown |
| D16 | In OrgFlow remove `http://localhost:4190`, Save, reload the sample page | The same message |
| D17 | Put `http://localhost:4190` back; on the sample page type a wrong key | The same message |
| D18 | Press "Replace the key" and confirm; reload the sample page with the old key | The same message. Paste the new key: the positions are back |
| D19 | Switch the add-on off, Save; reload | The same message; no application is accepted |
| D20 | In the address bar open `<your OrgFlow>/api/v1/careers/addon.js` | The script text while the add-on is on (it has no key and no data); an empty "Forbidden" page while it is off |
| D21 | Try to allow `*.example.com`, `https://x.example/jobs`, `http://example.com`, `javascript:alert(1)` | Each refused: "Use a website address such as https://www.example.com (no path, no wildcard). http is allowed only for localhost." |
| D22 | Open Administration > Audit log as `owner` | `recruitment_addon.update` and `recruitment_addon.rotate_key` entries (security level); the key itself is not in them |
| D23 | A website that does not allow scripts: paste the "Frame code" into a page of the allowed website | The same widget inside a frame. On a website that is not allowed the browser refuses to show the frame |

### D24. Rights

| # | Account | Steps | Expected |
|---|---|---|---|
| D24.1 | `hr.head` (HR Manager level) | Recruitment > Careers website add-on | Opens; can save and replace the key |
| D24.2 | `hr.officer` | The same address | "No access"; no menu entry |
| D24.3 | `admin` | Menu | "Careers website add-on" is the only Recruitment entry; the Administrator still sees no candidate, opening or salary |
| D24.4 | `service.manager` | `/recruitment/addon` | "No access" |

## E. Interviews and scorecards

| # | Account | Steps | Expected |
|---|---|---|---|
| E1 | `hr.officer` | Candidate in Interview > Schedule an interview: date, place, tick `sales.head` and `service.manager` | "The interview is scheduled." |
| E2 | `sales.head`, `service.manager` | Notifications | "You are asked to interview a candidate" (each, nobody else) |
| E3 | `sales.head` | Recruitment > My interviews | Only the interviews they are on; Candidates lists only those people |
| E4 | `sales.head` | Open a candidate of another interview by address | "Not found" |
| E5 | `sales.head` | Open my scorecard: press Submit without ratings | "Rate every criterion before you submit." |
| E6 | `sales.head` | Rate every criterion 1 to 5, choose a recommendation, add a note, Save draft, reopen, Submit | The scorecard locks ("You submitted this scorecard."); a second change is refused |
| E7 | `service.manager` | Open the same interview's scorecard before submitting your own | You see that `sales.head` submitted, but not what they wrote ("Other interviewers' scorecards appear after you submit yours.") |
| E8 | `service.manager` | Submit yours | You now see `sales.head`'s ratings |
| E9 | `hr.officer` | Notifications; candidate page | "A scorecard was submitted" (the owner of the opening only); the candidate page lists submitted scorecards in full and unsubmitted ones as "Not submitted yet" |
| E10 | `sales.head` | Candidate page of an interview they are on | Name, cover note and CV only: no email, phone, source, history, offer or rejection reason |
| E11 | `hr.officer` | Cancel an interview | Interviewers are told; the scorecard closes; the calendar event is gone (E15) |

### E12 and later: the interview on the calendar

Needs the Calendar module on.

| # | Account | Steps | Expected |
|---|---|---|---|
| E12 | `sales.head` | After E1: Calendar > Agenda, the day of the interview | One event "Interview: <candidate> for <position>" with the time, the place and a description naming the candidate and the position; the same event is on `service.manager`'s calendar; nobody else sees it |
| E13 | `sales.head` | Open the event | No Edit and no Delete (it is kept by Recruitment); you may still answer it; "Open the interview" opens the interview and your scorecard. The same on the phone (Calendar > the event > "Open the interview") |
| E14 | `hr.officer` | Change the interview: another time, another place, remove `service.manager`, add `sales.manager` | The same event moves; `service.manager`'s calendar loses it; `sales.manager`'s gains it; the people added are told once (the notification), not twice |
| E15 | `hr.officer` | Cancel the interview | The event disappears from every calendar and from the calendar file export |
| E16 | `sales.head` | Calendar > Export (calendar file) for the month | The interview is in the file with its place; opening the file in a calendar program shows it |
| E17 | `admin` | Switch Calendar off, schedule an interview as `hr.officer` | The interview is made and the interviewer notified; no event; no error. Switch Calendar on again: events of later changes appear |
| E18 | `sales.head` | Notifications after E1 | Exactly one "You are asked to interview a candidate"; no "invited to an event" |

## F. Offer and hiring

| # | Account | Steps | Expected |
|---|---|---|---|
| F1 | `hr.head` | Candidate in Offer: salary 52000 BDT, start date next month, notes, Save offer | "The offer was saved." A past start date is refused |
| F2 | `hr.head` | Print offer letter | A PDF in the company design opens in the viewer: candidate, position, department, office, start date, salary and the amount in words, notes |
| F3 | `hr.head` | Audit log (`admin` cannot: use `owner`) | `offer.update` entries show salary and notes masked |
| F4 | `hr.head` | Hire (office preselected from the opening) | "<name> was hired." The candidate is in Hired; "Open the employee" leads to the new record: name, job title, department, office, joining date from the offer, personal email and phone |
| F5 | `hr.head` | The new employee's Onboarding tab | The default checklist started (needs HR on and a default template) |
| F6 | `hr.head` | Hire a candidate whose email already belongs to an employee | Refused with the employee's name and code and a button "Link the existing employee and hire"; linking creates no second record |
| F7 | `hr.officer` | Hire without an offer | "Make an offer with a start date first" |
| F8 | `sales.head` | Open the offer letter address `/api/v1/recruitment/candidates/<id>/offer/pdf` | 403 |
| F9 | `service.engineer` | Try the hire address | 403 |

## G. Retention

| # | Account | Steps | Expected |
|---|---|---|---|
| G1 | `hr.head` | Recruitment settings | "Remove rejected and withdrawn candidates after 12 months"; the count of removed candidates |
| G2 | `hr.head` | Set 6 and save; try 0 | 6 is saved; 0 is refused |
| G3 | the worker | `manage.py jobs_worker --once` after a rejected candidate's date is older than the setting (use the demo history) | Name, contact details, notes and CV of that candidate are gone (the row stays, anonymous); recent rejected and hired candidates are untouched; the count grows; the audit log has `candidate.remove_data` |

## H. Rights and security

| # | Account | Steps | Expected |
|---|---|---|---|
| H1 | `admin` | Open `/recruitment/openings`, `/recruitment/candidates`, `/recruitment/positions` | No menu entry; "No access" / 403 on each API call: the Administrator holds no right to recruitment data (only the add-on setting, D24.3) |
| H2 | `owner` | The same | Everything works |
| H3 | `service.manager` | `/recruitment/candidates` | Only candidates of interviews they are on |
| H4 | `hr.head` | Administration > Access levels: HR Manager | Recruitment rights listed with plain labels; "Manage recruitment" is organization-wide only |
| H5 | `hr.head` | Turn the feature "Careers website add-on" off in Administration > Modules; reload the sample page | The add-on shows "cannot be shown"; applying is refused; the internal pages still work |
| H6 | `owner` | Turn the whole module off | Every Recruitment page and route is blocked, including the add-on's public routes |

## I. Android

| # | Account | Steps | Expected |
|---|---|---|---|
| I1 | `hr.head` | Me tab > Recruitment | Job openings and Candidates (read only; a note says publishing, moving, offers and hiring are on the web); an opening shows its candidates; a candidate shows details, CV and history |
| I2 | `sales.head` | Me tab > Recruitment | Only "My interviews" (and Candidates of those interviews) |
| I3 | `sales.head` | My interviews > open a scorecard: submit empty, then rate and submit | The first is refused; the second sends and returns to the list |
| I4 | `country.manager` | Approvals | The position request of A2 is listed with its fields and can be approved |
| I5 | `hr.head` | Tap the notification "New application" | Opens the candidate |
