# Test cases: Phase 4, Requisitions, Tasks, Projects, Forms

Test server: the web address in `~/Desktop/OrgFlow-test-environment.txt` (also the Android server address). Company:
Meghna Trading Ltd. Passwords are in that file; every email ends with `@meghna.test`.

Before testing, sign in as `admin`, open Administration > Modules and switch on Requisitions, Tasks, Projects and Forms
(Projects needs Tasks). The demo data is already in the database: three requisition types (Purchase, Equipment, Training
request), 26 personal tasks (one to three per account, dates counted from the day the data was made), three projects and two
forms. No requisition or form submission exists yet; the tests make them. Reminders need the background worker (it runs once an
hour).

## Demo data you will use

| Item | Detail |
|---|---|
| Requisition types | Purchase (estimated amount required; Supplier, Quantity required; Budget line: Operations, Marketing, IT), Equipment (no amount; Item: Laptop, Phone, Monitor; "Why do you need it?" required), Training request (amount required; Course, Start date required; Provider; Online) |
| Approval | Two workflows (one for requisitions, one for forms), both with the same default rule: the line manager decides. If the manager has no account, the request goes up the line (Babul Mia in Sylhet has no account, so Ripon's requests go to `syl.manager`; Rina Das has no account either) |
| Projects | PRJ-0001 "Chittagong Branch service improvement" (owner `ctg.manager`; members Delwar Hossain as Manager, Habib Rahman, Jamal Uddin = `ctg.ops`, Nusrat Jahan), PRJ-0002 "Head Office service improvement" (owner `md`; Arif Hossain = `hr.head` as Manager, Imran Kabir, Jahid Hasan, Kamal Chowdhury = `chairman`), PRJ-0003 "Sylhet Branch service improvement" (owner `syl.manager`; Babul Mia as Manager, Kawsar Ahmed, Mamun Mia = `syl.sales`, Poly Rani). Each has 5 tasks (Plan the work: Done; Collect requirements: In progress; Build the first version: To do; Review with the team: To do; Fix the open issues: Blocked and overdue) and a milestone "First release". Progress detail reads "1 of 5 tasks and 0 of 1 milestones done; 1 overdue" |
| Forms | "IT support request" (needs approval; What is wrong?, Category, Details, Urgent, Screenshot) and "Feedback" (no approval; Your feedback required, How are things?, Contact me, Email). Both open to everyone |
| Personal tasks | Titles such as "Send the weekly report", "Review the branch targets", "Prepare the monthly meeting". On the PO's test server today (it also has the extra account `shamsul`): overdue (two days) for `chairman`, `ctg.sales`, `ho.sales`, `md`, `shamsul`, `syl.sales`; due tomorrow for `chairman`, `ctg.salesmanager`, `hr.officer`, `shamsul`, `syl.salesmanager`. A freshly seeded database gives a slightly different set (the seed hands them out by account email order), so if a case names an account that has none, use one that does. Created by the person's manager when that manager has an account (for example `ctg.salesmanager` made Shirin's), otherwise by the person |

## Who can do what

All 16 people also hold the Employee level: make their own requisitions, tasks and personal lists, fill in forms. "Reaches"
means the scope of the access level (reports = people below them in the reporting line; department = everyone in the
department in any branch; branch = everyone working in the branch).

| Account | Person | Phase 4 rights beyond the Employee set | Can | Cannot |
|---|---|---|---|---|
| `ho.sales` | Mitu Das, Sales Executive (HO) | none | own requisitions, tasks, lists, forms | see anyone else's items; create projects; is not in any project |
| `ctg.sales` | Shirin Akter, Sales Executive (CTG) | none | the same | the same; is not in any project (a task given to her stays hers) |
| `ctg.ops` | Jamal Uddin, Operations Assistant (CTG) | none | the same; is a Member of PRJ-0001 and can add tasks there | see other projects; Team lists |
| `syl.sales` | Mamun Mia, Sales Executive (SYL) | none | the same; Member of PRJ-0003 | see other projects |
| `syl.ops` | Ripon Das, Operations Assistant (SYL) | none | the same; his requests escalate to `syl.manager` | see projects |
| `payroll` | Ruma Begum, Accountant | none (payroll rights only) | the Employee set | anything team-wide |
| `hr.officer` | Lima Khatun, HR Officer | none in Phase 4 | the Employee set | manage forms or requisition types |
| `ctg.salesmanager` | Rafiq Islam, Branch Sales Manager (CTG) | Line Manager: requisitions view and approve, tasks view and assign, projects create and view, forms approve, all for reports (Shirin, Habib, Tania) | Team requisitions and Team tasks, decide requests, give tasks to reports, start projects | fulfil requisitions; manage others' tasks; see Sylhet |
| `ctg.supervisor` | Saiful Islam, Operations Supervisor (CTG) | Line Manager (reports: Jamal, Rina) | the same for his two reports | the same |
| `syl.salesmanager` | Sharmin Nahar, Branch Sales Manager (SYL) | Line Manager (reports: Mamun, Poly) | the same | see Chittagong |
| `sales.head` | Tanvir Ahmed, Head of Sales | Department Head (Sales, all branches) + Line Manager: requisitions view, approve and fulfil; tasks view, assign and manage; projects create, view, manage; forms approve; Requisition, Task and Project reports for the department | everything listed for people in Sales; the three reports for Sales | see projects whose owner is outside Sales (none of the three demo projects); manage form or requisition types; see other departments |
| `ctg.manager` | Mahbub Alam, Branch Manager (CTG) | Branch Manager + Line Manager: the same as a department head but for the branch; includes fulfil | everything for people working in Chittagong; owner of PRJ-0001 | other branches |
| `syl.manager` | Anwar Hossain, Branch Manager (SYL) | the same for Sylhet | everything for Sylhet; owner of PRJ-0003; decides Ripon's requests | Chittagong |
| `hr.head` | Arif Hossain, Head of HR | HR Manager (`forms.form.manage`, `requisitions.type.manage`) + Department Head (HR) + Line Manager | build forms and requisition types; fulfil and approve for HR people; Manager of PRJ-0002 | read form answers (needs a separate form submissions right; no demo account has it); see other departments' items |
| `md` | Farida Rahman, Managing Director | Management (all three reports, company-wide) + Line Manager (reports = everyone below) | the three reports; approve, view and assign across the company; owner of PRJ-0002 | fulfil requisitions; manage others' tasks; manage types or forms |
| `chairman` | Kamal Chowdhury, Chairman | Management: the three reports, company-wide | the three reports; own tasks; Member of PRJ-0002 (sees that project and its tasks) | see any individual requisition or submission, or tasks outside PRJ-0002; no Team lists |
| `admin` | Administrator | none | switch the four modules and their features on or off | see any requisition, task, project, form answer or report (Administrator holds no business data) |

## A. Requisitions as staff (`ctg.sales`; web and phone)

| # | Steps | Expected |
|---|---|---|
| A1 | Requisitions > My requisitions > New requisition. Type: Purchase | Fields: What do you need?, Description, Estimated amount, Needed by, Supplier, Quantity, Budget line |
| A2 | Leave the amount empty, fill the rest, press Send for approval | Not sent; the amount field shows "Enter the estimated amount." |
| A3 | Title "Laptops", amount 1200.50, Supplier "Acme", Quantity 2, Budget line IT, Send for approval | Toast "Requisition sent for approval."; the requisition has a number `REQ-<year>-00001` and the status "Waiting for approval"; History lists it |
| A4 | Make a second requisition and press Save as draft | Status "Draft", no number; it appears only in your list; Edit (the page is titled "Edit draft") and Send for approval work |
| A5 | Make a draft, Attach a file (a PDF), send it | The file is listed on the requisition |
| A6 | Press Send for approval on a form with a missing required field, fix it, press again | Exactly one draft is made (no duplicates in My requisitions) |
| A7 | Open the sent requisition from A3 > Withdraw, confirm | Status "Cancelled"; it leaves `ctg.salesmanager`'s Approvals |
| A8 | New requisition, type Equipment: Item Laptop, explain why, send | The amount is optional ("Estimated amount (optional)"); the request goes to `ctg.salesmanager` |
| A9 | Add a comment on a sent requisition (Add a comment > Post comment) | The comment shows your name; the manager reads it |

## B. Approval and fulfilment

Use the requisition of A3 (sent again if you withdrew it).

| # | Account | Steps | Expected |
|---|---|---|---|
| B1 | `ctg.salesmanager` | Approvals | The requisition waits; details show Supplier, Quantity, amount and the number |
| B2 | `ctg.salesmanager` | Reject with a comment | `ctg.sales` is notified; status "Rejected"; the button Apply again is offered |
| B3 | `ctg.sales` | Open the rejected requisition, press Apply again | Apply again sends the same requisition again, unchanged (no edit step); a new requisition is made and linked to the old one; Apply again is gone from the old one |
| B4 | `ctg.salesmanager` | Approve | Status "Approved". `ctg.manager` and `sales.head` (both can fulfil for her) get "A requisition is approved and waits to be fulfilled" |
| B5 | `ctg.manager` | Open the notification, or Requisitions > Team requisitions > the requisition > Mark as fulfilled with a note | Status "Fulfilled"; `ctg.sales` is notified "Your requisition was fulfilled" |
| B6 | `sales.head` | Open the same requisition after it was fulfilled | No "Mark as fulfilled" button is shown (nothing to refuse); the note and who fulfilled it are shown |
| B7 | `ctg.salesmanager` | Make and send your own requisition | It goes to `ctg.manager` (his manager), not to himself |
| B8 | `syl.ops` | Send a requisition | It goes to `syl.manager` (Ripon's manager has no account); the approval shows who it was passed up from |
| B9 | `syl.manager` | Requisitions > Team requisitions | Sees Sylhet requisitions; none from Chittagong |
| B10 | `ctg.manager` | Open the requisition of `syl.ops` by its address | "Not found" |
| B11 | `ctg.sales` | Look for Team requisitions in the menu | Not offered |

## C. Requisition types and report

| # | Account | Steps | Expected |
|---|---|---|---|
| C1 | `hr.head` | Requisitions > Requisition types > Add a type "Visa"; Add a field "Country" (Short text, Required) and "Urgency" (One choice: Normal, Rush) | Saved; staff can pick Visa |
| C2 | `hr.head` | Edit Purchase after it was used; try to change the answer type of Supplier | The type cannot be changed; the question can only be marked "No longer used (kept in old records)"; a used choice can only be retired ("No longer offered") |
| C3 | `hr.head` | Delete Purchase | Refused, it has requisitions; make it not "In use" instead |
| C4 | `hr.head`, then a Sales person, then `sales.head` | Precondition: `hr.head` adds a requisition type named `=SUM(1)`; a Sales person (for example `ctg.sales`) sends one requisition of that type. Then `sales.head`: Requisitions > Requisition report, Group by Type; download the CSV. Also try Group by Department | Counts and amounts for Sales only. In the Type grouping the CSV shows `=SUM(1)` with a leading apostrophe (so a spreadsheet does not run it); the Department grouping shows only department names |
| C5 | `chairman` | Requisition report | The whole company; there is no Team requisitions entry |
| C6 | `ctg.manager` | Requisition report | Chittagong people only |
| C7 | `admin` | Look for Requisitions | No entry; the address shows "not found" |

## D. Tasks

| # | Account | Steps | Expected |
|---|---|---|---|
| D1 | `ctg.sales` | Tasks > My tasks: look at Today, Upcoming, Overdue, All my tasks | One task from her manager in Upcoming; one "Overdue" (she has one, shown with the word Overdue) |
| D2 | `ctg.sales` | Add a task "Prepare the quarterly review" with tomorrow's date (Add a task) | Appears under Upcoming and All my tasks |
| D3 | `ctg.sales` | Mark a task done; open Today | Status Done, it leaves the open views; "Reopen" brings it back |
| D4 | `ctg.sales` | Open the task made in D2 (she made it, so she may change all of it): set Priority High, add three checklist items (Add item), tick one, post a comment, attach a file | The list row shows "1 of 3 done"; the comment shows your name |
| D5 | `ctg.sales` | Create the list "Errands" (Add list), add two tasks (Add to Errands), take one out, rename it and rename it back. Create a second list "Trial" and delete it | The tasks stay when "Trial" is deleted; "Errands" stays for D11 |
| D6 | `ctg.sales` | Open the task made in D2 and look at Assigned to | Only yourself can be chosen |
| D7 | `ctg.salesmanager` | Add a task, open it, set Assigned to: Shirin Akter, add two checklist items (Add item), Save | `ctg.sales` is notified "A task was assigned to you"; it is under Assigned by me for the manager |
| D8 | `ctg.sales` | Open the task from D7: change the status and tick a checklist item; try to add or rename a checklist item; try to rename the task | Status and ticks work; the checklist and title cannot be edited by the assignee (read-only); no Delete button |
| D9 | `ctg.salesmanager` | Tasks > Team tasks | Tasks of Shirin and Habib (Tania has none); none from Sylhet. Can open them; cannot edit tasks he did not make (no manage right) |
| D10 | `ctg.manager` | Team tasks, open a task of `ctg.sales` | Can edit and delete it (branch manager manages tasks of the branch) |
| D11 | `ctg.salesmanager`, then `ctg.sales` | `ctg.salesmanager` adds a task for Habib Rahman with Shirin as a watcher; `ctg.sales` opens it and puts it on her list "Errands"; `ctg.salesmanager` then removes her as a watcher | The task leaves her list and no longer opens for her ("Not found"); the list count drops by one |
| D12 | `ctg.salesmanager` | Open a task of `ctg.salesmanager`'s own due tomorrow after the worker ran | Notification "A task is due tomorrow" once. Overdue tasks send "A task is overdue" once a day, at most three times; saving the task without changing its date does not restart them |
| D13 | `ctg.sales` | Open a task of `syl.sales` by its address | "Not found" |
| D14 | `chairman` | Look for Team tasks | Not offered; Task report is |
| D15 | `admin` | Look for Tasks | No entry; a task address shows "not found" |

## E. Projects

| # | Account | Steps | Expected |
|---|---|---|---|
| E1 | `ctg.manager` | Projects | PRJ-0001 "Chittagong Branch service improvement" with status Active and progress |
| E2 | `ctg.manager` | Open it: tabs Overview, Board, Tasks, Members, Milestones | Board columns To do, In progress, Blocked, Done with the five tasks; Overview reads "1 of 5 tasks and 0 of 1 milestones done; 1 overdue" |
| E3 | `ctg.manager` | Members > Add a member: Saiful Islam (`ctg.supervisor`) as Member, Rafiq Islam (`ctg.salesmanager`) as Viewer | Both are notified (both have accounts); signed in as `ctg.salesmanager`, the project opens but offers no Add a task; `ctg.supervisor` can add tasks |
| E4 | `ctg.manager` | Tasks: Add a task "Install signage", Assigned to Jamal Uddin | Jamal is notified; giving it to a Viewer, to someone outside the project, or to a person only in your task-assign reach is refused ("You cannot give tasks to this person") |
| E5 | `ctg.manager` | Board: set a task's status | Column and progress change |
| E6 | `ctg.manager` | Milestones: Add milestone "Pilot", tick it | Progress rises; only managers can delete it |
| E7 | `ctg.manager` | Members: Remove Jamal Uddin | His open tasks become unassigned; his finished tasks keep him |
| E8 | `ctg.ops` | Projects (before E7) | Sees PRJ-0001 and its tasks; "Build the first version" is his; can add tasks as a Member; no member controls |
| E9 | `ctg.sales` | Projects menu; open PRJ-0001 by its address | Not in her list; the address says "not found" (she is not a member, and her access level does not reach the owner) |
| E10 | `syl.sales` | Open PRJ-0001 | "Not found"; PRJ-0003 opens (he is a member) |
| E11 | `md` | Projects | Sees all three projects (reports reach every owner); owner of PRJ-0002 |
| E12 | `sales.head` | Projects | None of the three (owners are not in Sales); no Project report outside the Sales department |
| E13 | `hr.head` | Open PRJ-0002 | Opens as Manager: can edit the project, add tasks and milestones; there is no "Add a member" form and no way to remove members (only the owner, or a project manage right that reaches the owner, changes members) |
| E14 | `ctg.manager` | Edit the project: Status Completed; then try to add a task | Adding a task is refused; set it back to Active |
| E15 | `ctg.manager` | New project with Code `PRJ-0004` (the next automatic code after the demo data); then another without a code | The typed code is kept; the second project gets `PRJ-0005` (the automatic series skips used numbers, never a conflict error). Later new projects (E17) continue at `PRJ-0006` |
| E16 | `ctg.manager` | Project report; Download projects CSV; Download workload CSV | Projects (progress, overdue) and the workload per person, for Chittagong projects only |
| E17 | `ctg.salesmanager` | New project | Allowed (Line Manager can create projects); the owner can be himself or one of his reports |
| E18 | `admin` | Modules: switch Projects off; open a project task as its creator | The task still works as an ordinary task (no project label); project members who are not creator, assignee or watcher no longer see it. Switch Projects on again to restore |

## F. Forms

| # | Account | Steps | Expected |
|---|---|---|---|
| F1 | `ctg.sales` | Forms | "Forms you can fill in": IT support request ("Your manager approves what you send.") and Feedback |
| F2 | `ctg.sales` | Send Feedback with "Your feedback" empty | The question is marked; nothing is sent |
| F3 | `ctg.sales` | Fill IT support request (What is wrong?, Category, Details, a Screenshot) and Send | Toast "Form sent."; it shows "Waiting for approval" under What I sent; `ctg.salesmanager` has it in Approvals with the answers |
| F4 | `ctg.sales` | Withdraw it before the manager decides | "Submission withdrawn."; it leaves the manager's inbox |
| F5 | `ctg.salesmanager` | Approve another IT support request | `ctg.sales` sees "Approved" |
| F6 | `ctg.sales` | Send Feedback | Shows as sent right away (no approval) |
| F7 | `hr.head` | Forms > Manage forms > New form "Training feedback"; Who can fill it in: Some departments, Choose Sales; add a required Short text question | Saved; Sales staff see it, `payroll` (Finance & Accounts) does not |
| F8 | `hr.head` | Edit the form: Some access levels, Line Manager | Only people with the Line Manager level see it |
| F9 | `hr.head` | Edit IT support request: try to change a question's answer type | Refused; retire the question or a used choice instead |
| F10 | `hr.head` | Turn off "Accepting submissions" on a form | It disappears from everyone's list |
| F11 | `hr.head` | Delete a form with submissions | Refused; stop accepting submissions instead. A form without submissions can be deleted |
| F12 | `hr.head` | Look for Form submissions | Not offered. Managing a form does not show the answers; only a separate right does, and no demo account holds it |
| F13 | `admin` | Look for Forms | No entry; the fill and manage addresses refuse |

## G. Access checks (any account)

| # | Account | Steps | Expected |
|---|---|---|---|
| G1 | `ho.sales` | Open a requisition, a task, a project and a submission of someone else by address | "Not found" every time (never "forbidden", never the data) |
| G2 | `ctg.manager` | Open a requisition of `syl.sales` | "Not found" |
| G3 | `admin` | Open every Phase 4 address | No data; no menu entries; the module switches work |
| G4 | `chairman` | Reports | Requisition, Task and Project reports show company-wide counts; the Project report also lists each project (code, name, owner) and the workload per person, but no individual tasks or requisitions |
| G5 | `admin` | Modules: switch Requisitions off, then on | Its menu entries, addresses and reminders stop while off; the data returns when switched on |
| G6 | `admin` | Administration > Audit log, filter by Tasks, Requisitions, Projects, Forms | Entries `task.*`, `requisition.*`, `project.*`, `form_submission.*` with who and when; form answers do not appear in the log |
| G7 | `ctg.sales` | Draft a requisition and ask `ctg.salesmanager` to open it by address | "Not found" while it is a draft |

Note: which demo accounts hold the overdue and due-tomorrow tasks depends on the order of the account emails in the database (byte order on a C collation or PostgreSQL on macOS). If a different account has them, use that account for D1 and D12.

## H. Phone (Android)

Sign in on the phone with the same accounts. Me > Work lists only what the account may open; the Home tab shows "My tasks
today". Repeat:

| # | Steps | Expected |
|---|---|---|
| H1 | `ctg.sales`: Me > Work > My requisitions > New requisition (A1 to A5, A7, A9) | Same numbers, statuses and messages as the web; the attachment uses the system file chooser |
| H2 | `ctg.salesmanager`: Approvals, then Me > Work > Team requisitions | Same results as B1 to B4 |
| H3 | `ctg.sales`: Me > Work > My tasks (D1 to D8); on Home the card "My tasks today" | Views Today, Upcoming, Overdue; checklist ticks and comments work; the assignee cannot rename or delete |
| H4 | `ctg.ops`: Me > Work > Projects > PRJ-0001 (E8) | Sees the board and tasks; can add a task as Member |
| H5 | `ctg.manager`: new project, add a member, add a task, add a milestone (E2 to E6) | Same as the web |
| H6 | `ctg.sales`: Forms (F1 to F6) | Same as the web, screenshot via the system chooser |
| H7 | `hr.head`: Me > Work administration > Requisition types and Manage forms (C1, C2, F7 to F11) | The same field editor; a used choice can only be retired |
| H8 | `sales.head`: the Requisition report and Task report CSVs, using "Share" | The share sheet opens with the CSV |
| H10 | `ctg.sales`: New requisition, Purchase, leave the amount empty, Send for approval, then fill it and send again | "Enter the estimated amount." stays under the field after the first press; the second press sends the same draft (one draft in My requisitions) |
| H9 | Notifications for approvals, assigned tasks and fulfilled requisitions | Tapping one opens that requisition, task or project |

Known differences: the web Home shows "Pending requisitions" for approvers, the phone Home does not (they use Approvals); on
the phone the watchers of a task are a checkbox list.
