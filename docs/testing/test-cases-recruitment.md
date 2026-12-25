# Test cases: Recruitment and the public careers page

PO decision 2026-12-25 08:40. Accounts are the ZOJE demo accounts (`@zoje.test`, see `test-accounts.md`; passwords are in the Product
Owner's environment file). The module `recruitment` starts **off**: sign in as `admin` and switch it on in Administration > Modules (with
**HR** if you want onboarding in case H4).

## Setup on an existing database (once)

1. Run the migrations as the migrator role: `files.0002` (a CV has no uploader) and `recruitment.0001`.
2. `manage.py seed_demo_recruitment` adds three openings (Sales Executive in Chittagong, published with six applicants, an interview in
   the past with two scorecards, one upcoming interview and an offer; Service Engineer, closed, whose hire is an existing employee;
   IT Support Officer, a draft). `manage.py seed_demo_history_recruitment` adds four closed openings of the past year.
3. `manage.py seed_demo_access_levels --prefix recruitment.` gives the HR Manager and HR Officer levels `recruitment.hiring.manage`,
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
| B1 | `hr.head` | Job openings > the draft from A6 > Details: write a description with `## About` and a `- list`, set the closing date, press Publish | Publishing without a description is refused ("Write the description first."); with one, "The opening is on the careers page." and the public link appears |
| B2 | `hr.head` | Tick "Show the salary range on the careers page" and save | Off by default; see D3 for the public effect |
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

## D. The public careers page (no sign-in)

Use a private browser window with no cookies.

| # | Steps | Expected |
|---|---|---|
| D1 | Open `/careers` | The list shows the published, open openings with department, office, location and closing date; a search box filters; no menu, no sign-in |
| D2 | Open an opening | Title, description (bold and lists shown, no raw markup), requirements, an application form |
| D3 | Look for the salary | Not shown unless HR ticked it (B2) |
| D4 | Press "Send my application" empty | Messages: name, email, CV, consent; the first problem gets the focus |
| D5 | Fill in name, email, phone `+880 1712 345678`, a PDF CV and tick the consent. Send | "Thank you, we received your application for <title>." The candidate appears in the Applied column (as `hr.officer`) |
| D6 | Apply again with the same email and different words | The same thank-you appears; nothing changes in the pipeline (no second candidate) |
| D7 | Attach a `.png`, a `.txt` or a file over 10 MB | Refused with a message about the file; nothing is stored |
| D8 | Send 6 applications in an hour from one address | The sixth is refused: "Too many applications from this connection." |
| D9 | Open the link of a draft, a closed or a taken-down opening | "This position is not available." |
| D10 | Set the closing date of an open opening to yesterday (as HR) and open its public link | The page says it no longer accepts applications and shows no form |
| D11 | Browser developer tools > Application | No cookie and no local storage was written by the page |
| D12 | Try to open the CV of an applicant at `/api/v1/files/<id>` without signing in | 401; and as `service.engineer` 404 |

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
| E11 | `hr.officer` | Cancel an interview | Interviewers are told; the scorecard closes |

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
| H1 | `admin` | Open `/recruitment/openings`, `/recruitment/candidates`, `/recruitment/positions` | No menu entry; "No access" / 403 on each API call: the Administrator holds no recruitment right |
| H2 | `owner` | The same | Everything works |
| H3 | `service.manager` | `/recruitment/candidates` | Only candidates of interviews they are on |
| H4 | `hr.head` | Administration > Access levels: HR Manager | Recruitment rights listed with plain labels; "Manage recruitment" is organization-wide only |
| H5 | `hr.head` | Turn the feature "Public careers page" off in Administration > Modules; open a public link in a private window | The careers page shows no openings / is unavailable; applying is refused; the internal pages still work |
| H6 | `owner` | Turn the whole module off | Every Recruitment page and route is blocked, including the public page |

## I. Android

| # | Account | Steps | Expected |
|---|---|---|---|
| I1 | `hr.head` | Me tab > Recruitment | Job openings and Candidates (read only; a note says publishing, moving, offers and hiring are on the web); an opening shows its candidates; a candidate shows details, CV and history |
| I2 | `sales.head` | Me tab > Recruitment | Only "My interviews" (and Candidates of those interviews) |
| I3 | `sales.head` | My interviews > open a scorecard: submit empty, then rate and submit | The first is refused; the second sends and returns to the list |
| I4 | `country.manager` | Approvals | The position request of A2 is listed with its fields and can be approved |
| I5 | `hr.head` | Tap the notification "New application" | Opens the candidate |
