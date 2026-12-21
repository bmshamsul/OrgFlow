# Test cases: Phase 4, Requisitions, Tasks, Projects, Forms

Test server: https://relaxed-gelding-ideally.ngrok-free.app (also the Android server address), database `orgflow_zoje`.
Company: ZOJE (sewing machinery sales). Every email ends with `@zoje.test`; the account list is in
[test-accounts.md](test-accounts.md). Passwords are not in this repository: they are in the Product Owner's environment file.

Before testing, sign in as `admin` (or `shamsul`, the Owner), open Administration > Modules and switch on Requisitions, Tasks,
Projects and Forms (Projects needs Tasks). The demo data is already in the database: three requisition types (Spare parts
purchase, Demo machine for showroom, Training request), 29 personal tasks (one to three per account, dates counted from the day the
data was made), three projects with 15 project tasks, and two forms. No requisition or form submission exists yet; the tests make
them. Reminders need the background worker (it runs once an hour).

## Demo data you will use

| Item | Detail |
|---|---|
| Requisition types | **Spare parts purchase** (estimated amount required; Supplier, Part numbers and description, Quantity required; How urgent?: Normal, Urgent: a machine is down), **Demo machine for showroom** (no amount; Machine: single-needle lockstitch, 4-thread overlock, flatlock, bartack, buttonhole; Showroom: Dhaka showroom, Chattogram showroom; Needed by and "Why do you need it?" required), **Training request** (amount required; Course and Start date required; Provider; Online) |
| Approval | Requisitions and form submissions use the default rule: the line manager decides. If the manager has no account, the request goes up the line: Sohel Rana (`service.engineer`) reports to Habibur Rahman, who has no account, so Sohel's requests go to Habibur's manager `service.manager` |
| Projects | PRJ-0001 "Gazipur factory installation: 120 machines" (owner `service.manager`; Manager Habibur Rahman; members Sohel Rana = `service.engineer`, Jahangir Alam, Masud Parvez, Farzana Yasmin, Anwar Hossain = `warehouse`), PRJ-0002 "Chattogram showroom launch" (owner `ctg.manager`; Manager Shirin Akter = `ctg.sales`; members Habib Rahman, Tania Sarker, Jamal Uddin, so the whole Chittagong office is in it), PRJ-0003 "Dealer training program" (owner `sales.head`; Manager Mitu Das = `dhaka.sales`; members Shakil Mahmud, Nusrat Jahan, Arman Hossain, Sohel Rana = `service.engineer`, Jahangir Alam). Each has 5 tasks (one Done, one In progress, two To do, one Blocked and overdue) and one milestone. Progress detail reads "1 of 5 tasks and 0 of 1 milestones done; 1 overdue" |
| Forms | "IT support request" (needs approval; What is wrong?, Category, Details, Urgent, Screenshot) and "Service visit report" (no approval; Customer required, Machine model, Visit type required, Work done required, Parts used, Customer confirmed the work, Next visit). Both open to everyone |
| Personal tasks | Titles such as "Follow up the quotation sent to Gazipur Apparels", "Service visit: Narayanganj Garments, 12 lockstitch machines", "Count the spare parts kits in stock". Dates are counted from the day the data was made. Overdue by two days: `accounts`, `ctg.manager`, `finance.controller`, `hr.officer`, `md`, `service.manager`, and `ctg.sales` ("Approval for the signboard", a blocked project task). Due tomorrow: `accounts`, `ctg.sales` ("Send the revised quotation to Savar Knitwear"), `hr.head`, `md`, `store`. Created by the person's manager when that manager has an account (for example `ctg.manager` made Shirin's), otherwise by the person |

## Who can do what

Every account also holds the Employee level: make their own requisitions, tasks and personal lists, fill in forms. "Reaches" means
the scope of the access level (reports = people below them in the reporting line; department = everyone in the department in any
office; branch = everyone working in the office).

| Account | Person | Phase 4 rights beyond the Employee set | Can | Cannot |
|---|---|---|---|---|
| `dhaka.sales` | Mitu Das, Sales Executive (Dhaka) | none | own requisitions, tasks, lists, forms; Manager of PRJ-0003 (sees it, edits it, adds tasks and milestones) | see anyone else's items; create projects; see PRJ-0001 or PRJ-0002 |
| `ctg.sales` | Shirin Akter, Sales Executive (Chittagong) | none | the same; Manager of PRJ-0002 | the same; see PRJ-0001 or PRJ-0003 |
| `service.engineer` | Sohel Rana, Service Engineer (Dhaka) | none | the same; Member of PRJ-0001 and PRJ-0003; his requests escalate to `service.manager` | see PRJ-0002; Team lists |
| `store` | Kamrul Islam, Storekeeper | none | the Employee set | anything team-wide; is in no project |
| `accounts` | Ruma Begum, Accountant | none (payroll rights only) | the Employee set | anything team-wide |
| `hr.officer` | Lima Khatun, HR Officer | none in Phase 4 | the Employee set | manage forms or requisition types |
| `sales.head` | Tanvir Ahmed, Head of Sales Bangladesh | Line Manager: requisitions view and approve, tasks view and assign, projects create and view, forms approve, all for reports (Mitu Das and the three other Dhaka sales executives) | Team requisitions and Team tasks, decide requests, give tasks to reports, start projects; owner of PRJ-0003 | fulfil requisitions; manage others' tasks; see Chittagong; the Sales Manager level adds Sales rights only |
| `ctg.manager` | Mahbub Alam, Branch Manager (Chittagong) | Branch Manager + Line Manager: requisitions view, approve, fulfil; tasks view, assign, manage; projects create, view, manage; forms approve; the three reports, all for the branch | everything for people working in Chittagong; owner of PRJ-0002 | other offices |
| `country.manager` | Iftekhar Rahman, Country Manager (Dhaka) | Branch Manager + Line Manager: the same for the Dhaka Office | everything for people working in Dhaka; fulfils Dhaka requisitions | Chittagong and China |
| `intl.sales` | Haoran Lin, International Sales Director (China) | Department Head (Sales, all offices) + Line Manager: requisitions view, approve, fulfil; tasks view, assign, manage; projects create, view, manage; forms approve; the three reports for the Sales department | everything for the Sales people in China, Dhaka and Chittagong | other departments |
| `service.manager` | Rezaul Karim, Service Manager | Department Head (Technical Service) + Line Manager | everything for Technical Service; owner of PRJ-0001; decides Sohel Rana's requests | other departments |
| `warehouse`, `finance.controller`, `it` | Anwar Hossain, Xiuying Wu, Imran Kabir | Department Head + Line Manager of their own department | the same for their own department; `warehouse` is a Member of PRJ-0001 | other departments |
| `hr.head` | Arif Hossain, HR & Admin Manager | HR Manager (`forms.form.manage`, `requisitions.type.manage`) + Department Head (HR & Admin) + Line Manager | build forms and requisition types; fulfil and approve for HR & Admin people | read form answers (needs a separate form submissions right; only the Owner has it); see other departments' items |
| `md` | Mingyu Chen, Managing Director (China) | Management (all three reports, company-wide) + Line Manager (reports = everyone below him) | the three reports; approve, view and assign across the company | fulfil requisitions; manage others' tasks; manage types or forms |
| `chairman` | Jianguo Zhou, Chairman (China) | Management: the three reports, company-wide | the three reports; own tasks | see any individual requisition, submission or project; no Team lists |
| `shamsul` | the Product Owner (Owner level, no employee record) | every permission | everything in Phase 4, including form answers and every project | make requisitions or fill in forms (no employee record) |
| `admin` | Administrator | none | switch the four modules and their features on or off | see any requisition, task, project, form answer or report (Administrator holds no business data) |

## A. Requisitions as staff (`dhaka.sales`, Mitu Das; web and phone; her approver is `sales.head`)

| # | Steps | Expected |
|---|---|---|
| A1 | Requisitions > My requisitions > New requisition. Type: Spare parts purchase | Fields: What do you need?, Description, Estimated amount, Needed by, Supplier, Part numbers and description, Quantity, How urgent? |
| A2 | Leave the amount empty, fill the rest, press Send for approval | Not sent; the amount field shows "Enter the estimated amount." |
| A3 | Title "Belts and needles", amount 1200.50, Supplier "ZOJE head office", Part numbers and description "Belt B-220, needle size 16", Quantity 40, How urgent? Normal, Send for approval | Toast "Requisition sent for approval."; the requisition has a number `REQ-<year>-00001` and the status "Waiting for approval"; History lists it |
| A4 | Make a second requisition and press Save as draft | Status "Draft", no number; it appears only in your list; Edit (the page is titled "Edit draft") and Send for approval work |
| A5 | Make a draft, Attach a file (a PDF), send it | The file is listed on the requisition |
| A6 | Press Send for approval on a form with a missing required field, fix it, press again | Exactly one draft is made (no duplicates in My requisitions) |
| A7 | Open the sent requisition from A3 > Withdraw, confirm | Status "Cancelled"; it leaves `sales.head`'s Approvals |
| A8 | New requisition, type Demo machine for showroom: Machine Bartack, Showroom Dhaka showroom, a Needed by date, explain why, send | The amount is optional ("Estimated amount (optional)"); the request goes to `sales.head` |
| A9 | Add a comment on a sent requisition (Add a comment > Post comment) | The comment shows your name; the manager reads it |

## B. Approval and fulfilment

Use the requisition of A3 (sent again if you withdrew it).

| # | Account | Steps | Expected |
|---|---|---|---|
| B1 | `sales.head` | Approvals | The requisition waits; details show Supplier, Part numbers and description, Quantity, amount and the number |
| B2 | `sales.head` | Reject with a comment | `dhaka.sales` is notified; status "Rejected"; the button Apply again is offered |
| B3 | `dhaka.sales` | Open the rejected requisition, press Apply again | Apply again sends the same requisition again, unchanged (no edit step); a new requisition is made and linked to the old one; Apply again is gone from the old one |
| B4 | `sales.head` | Approve | Status "Approved". `country.manager` (Branch Manager, Dhaka) and `intl.sales` (Department Head, Sales), who can fulfil for her, get "A requisition is approved and waits to be fulfilled" |
| B5 | `country.manager` | Open the notification, or Requisitions > Team requisitions > the requisition > Mark as fulfilled with a note | Status "Fulfilled"; `dhaka.sales` is notified "Your requisition was fulfilled" |
| B6 | `intl.sales` | Open the same requisition after it was fulfilled | No "Mark as fulfilled" button is shown (nothing to refuse); the note and who fulfilled it are shown |
| B7 | `sales.head` | Make and send your own requisition | It goes to `country.manager` (his manager), not to himself |
| B8 | `service.engineer` | Send a requisition | It goes to `service.manager` (Sohel Rana's manager, Habibur Rahman, has no account); the approval shows who it was passed up from |
| B9 | `ctg.manager` | Requisitions > Team requisitions | Sees requisitions of people working in Chittagong (none yet unless you make one as `ctg.sales`); none from Dhaka |
| B10 | `ctg.manager` | Open the requisition of `service.engineer` by its address | "Not found" |
| B11 | `dhaka.sales` | Look for Team requisitions in the menu | Not offered |

## C. Requisition types and report

| # | Account | Steps | Expected |
|---|---|---|---|
| C1 | `hr.head` | Requisitions > Requisition types > Add a type "Visa"; Add a field "Country" (Short text, Required) and "Urgency" (One choice: Normal, Rush) | Saved; staff can pick Visa |
| C2 | `hr.head` | Edit Spare parts purchase after it was used; try to change the answer type of Supplier | The type cannot be changed; the question can only be marked "No longer used (kept in old records)"; a used choice can only be retired ("No longer offered") |
| C3 | `hr.head` | Delete Spare parts purchase | Refused, it has requisitions; make it not "In use" instead |
| C4 | `hr.head`, then a Sales person, then `intl.sales` | Precondition: `hr.head` adds a requisition type named `=SUM(1)`; a Sales person (for example `ctg.sales`) sends one requisition of that type. Then `intl.sales` (Department Head of Sales): Requisitions > Requisition report, Group by Type; download the CSV. Also try Group by Department | Counts and amounts for the Sales department only (China, Dhaka and Chittagong). In the Type grouping the CSV shows `=SUM(1)` with a leading apostrophe (so a spreadsheet does not run it); the Department grouping shows only department names |
| C5 | `chairman` | Requisition report | The whole company; there is no Team requisitions entry |
| C6 | `ctg.manager` | Requisition report | Chittagong people only |
| C6a | `shamsul` | Requisition report | The whole company, like `chairman` |
| C7 | `admin` | Look for Requisitions | No entry; the address shows "not found" |

## D. Tasks

| # | Account | Steps | Expected |
|---|---|---|---|
| D1 | `ctg.sales` | Tasks > My tasks: look at Today, Upcoming, Overdue, All my tasks | Her tasks come from `ctg.manager`: "Send the revised quotation to Savar Knitwear" (due tomorrow), "Follow up the quotation sent to Gazipur Apparels" and the project task "Fit out the showroom" are Upcoming; "Approval for the signboard" is Overdue (shown with the word Overdue); "Sign the showroom lease" is Done |
| D2 | `ctg.sales` | Add a task "Prepare the quarterly review" with tomorrow's date (Add a task) | Appears under Upcoming and All my tasks |
| D3 | `ctg.sales` | Mark a task done; open Today | Status Done, it leaves the open views; "Reopen" brings it back |
| D4 | `ctg.sales` | Open the task made in D2 (she made it, so she may change all of it): set Priority High, add three checklist items (Add item), tick one, post a comment, attach a file | The list row shows "1 of 3 done"; the comment shows your name |
| D5 | `ctg.sales` | Create the list "Errands" (Add list), add two tasks (Add to Errands), take one out, rename it and rename it back. Create a second list "Trial" and delete it | The tasks stay when "Trial" is deleted; "Errands" stays for D11 |
| D6 | `ctg.sales` | Open the task made in D2 and look at Assigned to | Only yourself can be chosen |
| D7 | `sales.head` | Add a task, open it, set Assigned to: Mitu Das, add two checklist items (Add item), Save | `dhaka.sales` is notified "A task was assigned to you"; it is under Assigned by me for the manager |
| D8 | `dhaka.sales` | Open the task from D7: change the status and tick a checklist item; try to add or rename a checklist item; try to rename the task | Status and ticks work; the checklist and title cannot be edited by the assignee (read-only); no Delete button |
| D9 | `sales.head` | Tasks > Team tasks | Tasks of his four Dhaka sales executives (Mitu Das has her own two and the task from D7); none from Chittagong. Can open them; cannot edit tasks he did not make (no manage right) |
| D10 | `ctg.manager` | Team tasks, open a task of `ctg.sales` (for example "Follow up the quotation sent to Gazipur Apparels") | Can edit and delete it (branch manager manages tasks of the branch) |
| D11 | `sales.head`, then `dhaka.sales` | `sales.head` adds a task for Shakil Mahmud with Mitu Das as a watcher; `dhaka.sales` opens it and puts it on her list "Errands" (make that list first); `sales.head` then removes her as a watcher | The task leaves her list and no longer opens for her ("Not found"); the list count drops by one |
| D12 | `ctg.sales` | After the worker ran (the task "Send the revised quotation to Savar Knitwear" is due tomorrow) | Notification "A task is due tomorrow" once. Overdue tasks send "A task is overdue" once a day, at most three times; saving the task without changing its date does not restart them |
| D13 | `ctg.sales` | Open a task of `dhaka.sales` by its address | "Not found" |
| D14 | `chairman` | Look for Team tasks | Not offered; Task report is |
| D14a | `shamsul` | Team tasks and Task report | Both offered; every task opens |
| D15 | `admin` | Look for Tasks | No entry; a task address shows "not found" |
| D16 | `ctg.sales@zoje.test` | Tasks > My tasks: the filters (views, search, My lists, Clear filters) sit in one row above the tasks, not in a left column; make the window narrow (375 px) | Same filters as before, wrapping onto more lines; nothing missing; "Clear filters" is grey until a filter is used, then returns to Today with an empty search |
| D17 | `ctg.sales@zoje.test` | My tasks > All my tasks, then the switch List / Board | Board shows columns To do, In progress, Blocked, Done (no Cancelled), each with its count; a card has the title (a link), priority, due date (red with the word Overdue when late), the assignee's avatar and name, and the project if any; the address now ends in `?view=board` |
| D18 | `ctg.sales@zoje.test` | Reload the page; sign out and in again; open My tasks without `?view` | Still the Board (kept in the address and remembered for this person on this browser). Another account on the same browser starts on List |
| D19 | `ctg.sales@zoje.test` | On a card press "Move to" (arrow icon) and choose In progress; also drag a card to Blocked with the mouse | The card moves at once; open the task or the List view: the status is In progress / Blocked. The menu lists only the other columns; keyboard: Enter on the button, arrows, Enter |
| D20 | `dhaka.sales@zoje.test` | Open a task someone else made and gave to her; Move to Done; then open a task she may only watch | The assignee's card has "Move to"; a task she cannot progress has no menu and cannot be dragged |
| D21 | `ctg.sales@zoje.test` | Move a card to a status the server refuses (for example a Cancelled task: show Team tasks with the status filter Cancelled, move it) or one that someone else changed meanwhile | A red message with the server's wording appears and the card goes back to its column |
| D22 | `sales.head@zoje.test` | Tasks > Team tasks: filters (status, department, assignee, only overdue, Clear filters) and the List / Board switch | The same filters give the same tasks in both views; Cancelled column shows only when the status filter is Cancelled; with more than 500 matching tasks a note says how many are shown |
| D23 | any, phone-size window (375 px) and dark mode | Board | One column at a time with a row of status buttons (with counts) above; the pressed button is the shown column; no horizontal page scroll; text readable in dark mode |
| D24 | `ctg.sales@zoje.test`, Android | Me > Tasks: switch List / Board; swipe sideways or press a status in the row; "Move to" on a card, choose a status; Clear filters | Same behaviour as the web: columns with counts, move at once, refusal puts the card back with the server's message |

## E. Projects

| # | Account | Steps | Expected |
|---|---|---|---|
| E1 | `ctg.manager` | Projects | PRJ-0002 "Chattogram showroom launch" with status Active and progress (the other two projects belong to Dhaka owners and are not listed) |
| E2 | `ctg.manager` | Open it: tabs Overview, Board, Tasks, Members, Milestones | Board columns To do, In progress, Blocked, Done with the five tasks; Overview reads "1 of 5 tasks and 0 of 1 milestones done; 1 overdue" |
| E3 | `ctg.manager` | Members: Jamal Uddin (Sales Coordinator) is already a Member; change Tania Sarker (Sales Executive) from Member to Viewer. Adding another Chittagong person is not possible (all four are in) | Both show their roles in Members; neither has a sign-in account, so nobody is notified |
| E4 | `ctg.manager` | Tasks: Add a task "Install signage", Assigned to Jamal Uddin | Saved; giving it to a Viewer (Tania Sarker) or to someone outside the project is refused ("You cannot give tasks to this person") |
| E5 | `ctg.manager` | Board: set a task's status | Column and progress change |
| E6 | `ctg.manager` | Milestones: Add milestone "Pilot", tick it | Progress rises; only managers can delete it |
| E7 | `ctg.manager` | Members: Remove Jamal Uddin | His open tasks become unassigned; his finished tasks keep him |
| E8 | `ctg.sales` | Projects (Shirin Akter is the Manager of PRJ-0002) | Sees PRJ-0002 and its tasks ("Fit out the showroom" is hers); can edit the project, add tasks and milestones; there is no "Add a member" form and no way to remove members |
| E9 | `dhaka.sales` | Projects menu; open PRJ-0002 by its address | Her list has only PRJ-0003 (she is its Manager); the address of PRJ-0002 says "not found" (she is not a member, and her access level does not reach the owner) |
| E10 | `service.engineer` | Open PRJ-0002 | "Not found"; PRJ-0001 and PRJ-0003 open (he is a member of both) |
| E11 | `md` | Projects | Sees all three projects (his reports reach every owner) |
| E12 | `sales.head` | Projects | Only PRJ-0003 (he owns it); PRJ-0001 and PRJ-0002 have owners outside his reports; no Project report (the Line Manager level has none) |
| E13 | `warehouse` | Open PRJ-0001 | Opens as Member (Anwar Hossain is also a Department Head, but the project belongs to Technical Service): can add tasks; there is no member control (only the owner, or a project manage right that reaches the owner, changes members) |
| E14 | `ctg.manager` | Edit the project: Status Completed; then try to add a task | Adding a task is refused; set it back to Active |
| E15 | `ctg.manager` | New project with Code `PRJ-0004` (the next automatic code after the demo data); then another without a code | The typed code is kept; the second project gets `PRJ-0005` (the automatic series skips used numbers, never a conflict error). Later new projects (E17) continue at `PRJ-0006` |
| E16 | `ctg.manager` | Project report; Download projects CSV; Download workload CSV | Projects (progress, overdue) and the workload per person, for Chittagong projects only (PRJ-0002 and what you added) |
| E17 | `sales.head` | New project | Allowed (Line Manager can create projects); the owner can be himself or one of his reports |
| E18 | `admin` | Modules: switch Projects off; open a project task as its creator | The task still works as an ordinary task (no project label); project members who are not creator, assignee or watcher no longer see it. Switch Projects on again to restore |

## F. Forms

| # | Account | Steps | Expected |
|---|---|---|---|
| F1 | `ctg.sales` | Forms | "Forms you can fill in": IT support request ("Report a problem or ask IT for help. Your manager approves it.") and Service visit report ("Record what was done at a customer's factory.") |
| F2 | `service.engineer` | Send Service visit report with "Customer" empty | The question is marked; nothing is sent |
| F3 | `ctg.sales` | Fill IT support request (What is wrong?, Category, Details, a Screenshot) and Send | Toast "Form sent."; it shows "Waiting for approval" under What I sent; `ctg.manager` has it in Approvals with the answers |
| F4 | `ctg.sales` | Withdraw it before the manager decides | "Submission withdrawn."; it leaves the manager's inbox |
| F5 | `ctg.manager` | Approve another IT support request | `ctg.sales` sees "Approved" |
| F6 | `service.engineer` | Fill in Service visit report (Customer "Gazipur Apparels Ltd.", Visit type Installation, Work done) and Send | Shows as sent right away (no approval) |
| F7 | `hr.head` | Forms > Manage forms > New form "Training feedback"; Who can fill it in: Some departments, Choose Sales; add a required Short text question | Saved; Sales staff (`dhaka.sales`, `ctg.sales`) see it, `accounts` (Finance & Accounts) does not |
| F8 | `hr.head` | Edit the form: Some access levels, Line Manager | Only people with the Line Manager level see it (`sales.head` does, `dhaka.sales` does not) |
| F9 | `hr.head` | Edit IT support request: try to change a question's answer type | Refused; retire the question or a used choice instead |
| F10 | `hr.head` | Turn off "Accepting submissions" on a form | It disappears from everyone's list |
| F11 | `hr.head` | Delete a form with submissions | Refused; stop accepting submissions instead. A form without submissions can be deleted |
| F12 | `hr.head` | Look for Form submissions | Not offered. Managing a form does not show the answers; only a separate right does, and only the Owner (`shamsul`) holds it |
| F13 | `admin` | Look for Forms | No entry; the fill and manage addresses refuse |

## D2. Formatted task descriptions (web and phone; `ctg.sales` or any account that can create tasks)

Descriptions are stored as plain text in a small Markdown subset; nothing is stored or shown as HTML.

| # | Steps | Expected |
|---|---|---|
| D2.1 | Open one of your own tasks. Type `Bold line`, `first`, `second` on three lines. Select `Bold line`, press Bold | The text becomes `**Bold line**` |
| D2.2 | Select `first` and `second`, press Bulleted list, then Numbered list, then Bulleted list again | `- first / - second`, then `1. first / 2. second`, then bullets; pressing the same list button on bulleted lines removes the dashes |
| D2.3 | Select a word, press Italic; press Heading on a line; on the web press Ctrl+B and Ctrl+I (Cmd on Mac) | `*word*`, `## line`; the shortcuts wrap or unwrap the selection like the buttons |
| D2.4 | Select a word, press Link, enter `javascript:alert(1)`, press Add link | "Enter an address that starts with https://, http:// or mailto:."; nothing is inserted |
| D2.5 | Same, with `https://example.com` | The word becomes `[word](https://example.com)` |
| D2.6 | Turn Preview on | Bold text is bold, the list is a list, the link is a link, the heading is larger; the format buttons are disabled; turning Preview off returns to the text with nothing lost |
| D2.7 | Save, then open the task as the assignee (read-only) and on the other client | The description is shown formatted on web and phone; the assignee has no toolbar |
| D2.8 | Click the link on the web / tap it on the phone | The web opens a new tab (no opener); the phone opens the browser or mail app |
| D2.9 | Type `<img src=x onerror=alert(1)>` and `[x](javascript:alert(1))` in the description, Save, Preview | Both are shown exactly as typed; no image, no alert, no link |
| D2.10 | Open an older task whose description is plain text with line breaks | It looks as before (line breaks kept) |
| D2.11 | Type 4,000 characters of text with bold markers | The field stops at 4,000 characters; Save works |

## G. Access checks (any account)

| # | Account | Steps | Expected |
|---|---|---|---|
| G1 | `dhaka.sales` | Open a requisition, a task, a project and a submission of someone else by address | "Not found" every time (never "forbidden", never the data) |
| G2 | `ctg.manager` | Open a requisition of `dhaka.sales` | "Not found" |
| G3 | `admin` | Open every Phase 4 address | No data; no menu entries; the module switches work |
| G4 | `chairman` | Reports | Requisition, Task and Project reports show company-wide counts; the Project report also lists each project (code, name, owner) and the workload per person, but no individual tasks or requisitions |
| G5 | `admin` | Modules: switch Requisitions off, then on | Its menu entries, addresses and reminders stop while off; the data returns when switched on |
| G6 | `admin` | Administration > Audit log, filter by Tasks, Requisitions, Projects, Forms | Entries `task.*`, `requisition.*`, `project.*`, `form_submission.*` with who and when; form answers do not appear in the log |
| G7 | `ctg.sales` | Draft a requisition and ask `ctg.manager` to open it by address | "Not found" while it is a draft |
| G8 | `shamsul` | Open the Phase 4 menu entries, Team requisitions, Team tasks, every project and Form submissions | All offered (the Owner holds every permission); the Owner has no employee record, so no personal requisitions or tasks of his own |

Note: the overdue and due-tomorrow tasks are counted from the day the data was made; after a few days they are all overdue. For D1 and D12 re-seed, or make your own task due tomorrow.

## H. Phone (Android)

Sign in on the phone with the same accounts. Me > Work lists only what the account may open; the Home tab shows "My tasks
today". Repeat:

| # | Steps | Expected |
|---|---|---|
| H1 | `dhaka.sales`: Me > Work > My requisitions > New requisition (A1 to A5, A7, A9) | Same numbers, statuses and messages as the web; the attachment uses the system file chooser |
| H2 | `sales.head`: Approvals, then Me > Work > Team requisitions | Same results as B1 to B4 |
| H3 | `ctg.sales`: Me > Work > My tasks (D1 to D8); on Home the card "My tasks today" | Views Today, Upcoming, Overdue; checklist ticks and comments work; the assignee cannot rename or delete |
| H4 | `ctg.sales`: Me > Work > Projects > PRJ-0002 (E8) | Sees the board and tasks; can add a task as Manager |
| H5 | `ctg.manager`: new project, add a member, add a task, add a milestone (E2 to E6) | Same as the web |
| H6 | `ctg.sales`: Forms (F1 to F6) | Same as the web, screenshot via the system chooser |
| H7 | `hr.head`: Me > Work administration > Requisition types and Manage forms (C1, C2, F7 to F11) | The same field editor; a used choice can only be retired |
| H8 | `intl.sales`: the Requisition report and Task report CSVs, using "Share" | The share sheet opens with the CSV |
| H10 | `dhaka.sales`: New requisition, Spare parts purchase, leave the amount empty, Send for approval, then fill it and send again | "Enter the estimated amount." stays under the field after the first press; the second press sends the same draft (one draft in My requisitions) |
| H9 | Notifications for approvals, assigned tasks and fulfilled requisitions | Tapping one opens that requisition, task or project |

Known differences: the web Home shows "Pending requisitions" for approvers, the phone Home does not (they use Approvals); on
the phone the watchers of a task are a checkbox list.
