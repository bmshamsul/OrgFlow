# Test cases: Phase 4, Requisitions, Tasks, Projects, Forms

Test server: the web address in `~/Desktop/OrgFlow-test-environment.txt` (also the Android server address). Company: Meghna
Trading Ltd. Passwords are in that file; every email ends with `@meghna.test`. Before testing, sign in as `admin`, open
Administration > Modules and switch on Requisitions, Tasks, Projects and Forms (Projects needs Tasks). The demo data (three
requisition types, 26 tasks, three projects, two forms) is already in the database.

## Who can do what

| Account | Person | Rights in these modules | Cannot |
|---|---|---|---|
| `ho.sales`, `ctg.sales`, `syl.sales`, `ctg.ops`, `syl.ops` | staff (Employee level) | make their own requisitions and tasks, personal lists, fill forms, belong to projects | see anyone else's requisition, task or submission; create projects |
| `ctg.salesmanager`, `ctg.supervisor`, `syl.salesmanager` | line managers | the Employee set + view and approve requisitions of their reports, view and give tasks to reports, create projects, approve form submissions | fulfil requisitions, see other teams |
| `sales.head` | Head of Sales (department head, line manager) | the department set: requisitions view/approve/fulfil, tasks manage, projects manage, reports (department) | HR forms, other departments |
| `ctg.manager`, `syl.manager` | branch managers | the same for their branch | other branches |
| `hr.head` | Head of HR | `forms.form.manage`, `requisitions.type.manage`, plus HR and payroll levels | approve other teams' requisitions (unless in line) |
| `md`, `chairman` | top management | reports only (requisition, task, project) | see individual requisitions, tasks or submissions |
| `admin` | Administrator | none | see any requisition, task, project or submission (modules and workflows only) |

## A. Requisitions as staff (`ctg.sales`; web and phone)

| # | Steps | Expected |
|---|---|---|
| A1 | Requisitions > New requisition. Choose Purchase | Fields: title, description, estimated amount (required), needed by, Supplier, Quantity, Budget line |
| A2 | Leave the amount empty and choose Send for approval | Nothing is created that is sent; the amount and Supplier are marked required |
| A3 | Fill everything (amount 1200.50, supplier Acme, quantity 2) and Send for approval | The requisition has a number `REQ-<year>-00001` and status "Waiting for approval"; History shows it |
| A4 | Save another one as draft | Status "Draft", no number; only you can open it; Edit and Send work |
| A5 | Attach a PDF to a draft, then send | The file is listed on the requisition |
| A6 | Open the sent requisition > Withdraw | Status "Cancelled"; `ctg.salesmanager` no longer has it to decide |
| A7 | Equipment type: choose Laptop, explain why, send | Goes to the line manager; no amount field is required |

## B. Approval and fulfilment

| # | Steps | Expected |
|---|---|---|
| B1 | `ctg.salesmanager` > Approvals | The requisition from A3 is waiting; the details show the supplier, amount and number |
| B2 | Reject it with a comment | `ctg.sales` is told; the requisition shows "Rejected" and the button Apply again |
| B3 | `ctg.sales` > Apply again, change the amount, send | A new requisition linked to the old one; Apply again is no longer offered on the old one |
| B4 | `ctg.salesmanager` approves | Status "Approved"; `ctg.manager` (branch manager, fulfil) gets a notification "approved and waits to be fulfilled" |
| B5 | `ctg.manager` > Team requisitions > open it > Mark as fulfilled with a note | Status "Fulfilled"; `ctg.sales` is told |
| B6 | `ctg.sales` tries Mark as fulfilled on their own requisition (needs a level with fulfil) | Refused: you cannot fulfil your own requisition |
| B7 | `syl.ops` sends a requisition (their manager Babul has no account) | It goes to `syl.manager` (chain of command); the approval shows the escalation |
| B8 | `syl.manager` > Team requisitions | Sees Sylhet requisitions; does not see Chittagong ones |

## C. Requisition types and report

| # | Steps | Expected |
|---|---|---|
| C1 | `hr.head` > Requisition types > Add "Visa" with a text field "Country" (required) and a choice field "Urgency" (Normal, Rush) | Saved; staff can pick it |
| C2 | Edit Purchase after it was used: the type of "Supplier" | The type cannot be changed; the field can only be marked "No longer used"; a used choice can only be retired |
| C3 | Try to delete Purchase | Refused: it has requisitions; make it inactive instead |
| C4 | `sales.head` > Requisition report, group by Department, then Download CSV | Counts and amounts of Sales only; a type named `=SUM(1)` appears with a leading apostrophe in the CSV |
| C5 | `chairman` > Requisition report | Whole company; no menu entry for individual requisitions |
| C6 | `admin` > open Requisitions in the menu | No entry; typing the address shows "not found" |

## D. Tasks (`ctg.sales`)

| # | Steps | Expected |
|---|---|---|
| D1 | Tasks > My tasks: add "Prepare the monthly meeting" with tomorrow's date | Appears under Upcoming and All |
| D2 | Add one for today and one for last week | Today and Overdue views list them (overdue shows the word "Overdue") |
| D3 | Tick a task | Status Done; it leaves Today; untick reopens it |
| D4 | Open a task: add checklist items, tick one, comment, attach a file, set priority High | All saved; the list row shows "1 of 3 done" |
| D5 | Create the list "Errands", add two tasks, reorder, take one out, rename, delete the list | The tasks stay when the list is deleted |
| D6 | Try to give a task to someone in another team (Assigned to) | Not offered; the picker lists only yourself |
| D7 | `ctg.salesmanager` gives a task to `ctg.sales` | `ctg.sales` is notified "A task was assigned to you"; it appears in their lists and under "Assigned by me" for the manager |
| D8 | `ctg.sales` opens that task: changes status and ticks the checklist; tries to rename it | Status and checklist work; the title field is read-only; no Delete button |
| D9 | `ctg.salesmanager` > Team tasks | Sees tasks of the team (not other teams); can edit or delete them only with the manage permission (department heads and branch managers have it) |
| D10 | A task due tomorrow | At the next hourly run the assignee gets "A task is due tomorrow" once; the next day, if still open and overdue, "A task is overdue" (daily, three times at most) |
| D11 | `admin` opens a task address of someone else | "Not found"; Tasks has no menu entry |

## E. Projects

| # | Steps | Expected |
|---|---|---|
| E1 | `ctg.manager` > Projects | "Chittagong Branch service improvement" is listed with its progress and status |
| E2 | Open it: Overview, Board, Tasks, Members, Milestones | Board columns To do, In progress, Blocked, Done; progress counts done tasks and milestones; overdue is shown |
| E3 | Members: add `ctg.supervisor` as Member and `ho.sales` as Viewer | Both are notified; the viewer sees the project and its tasks but has no Add task |
| E4 | Tasks: add a task and give it to a member | The assignee is notified; giving it to the viewer or to a non-member is refused |
| E5 | Move a task on the board (change its status) | The column and the progress change |
| E6 | Add a milestone and tick it | Progress rises; delete works for managers only |
| E7 | Remove a member who has open tasks here | Their open tasks become unassigned; their finished tasks keep them |
| E8 | `ctg.sales` (a member) opens the project | Sees it and its tasks; no member controls; can add tasks if Member, not if Viewer |
| E9 | `syl.sales` (not a member) opens the project address | "Not found" |
| E10 | Hand the project over to a member | The old owner becomes manager; only the new owner manages members |
| E11 | Set the project to Completed, then add a task | Refused; set it Active again to continue |
| E12 | `sales.head` > Project report; download both CSV files | Projects (progress, overdue) and workload per person; Chittagong and Sylhet projects appear only for people whose scope reaches the owner |
| E13 | Switch Projects off (as `admin`), then open one of its tasks as its creator | The task still opens and works as an ordinary task (no project label); project members who are not creator, assignee or watcher no longer see it; switch Projects on again to restore |

## F. Forms

| # | Steps | Expected |
|---|---|---|
| F1 | `ctg.sales` > Forms | Open to you: IT support request (needs approval) and Feedback |
| F2 | Send Feedback with the required answer missing | The missing question is marked; nothing is sent |
| F3 | Fill IT support (category, details, a screenshot) and send | "Waiting for approval"; `ctg.salesmanager` has it in Approvals with the answers |
| F4 | Withdraw it before the manager decides | Status "Cancelled"; it leaves the manager's inbox |
| F5 | Manager approves another one | `ctg.sales` sees "Approved" under What I sent |
| F6 | `hr.head` > Manage forms > New form "Training feedback", audience "Some departments" = Sales, one required text question | Saved; only Sales staff see it in Forms; `ho_acc1` (Finance) does not |
| F7 | Audience "Some access levels" = Line Manager | Only line managers see it |
| F8 | Edit IT support after submissions: change a question's type | Refused; retire the question or a used choice instead |
| F9 | Close "Accepting submissions" on a form | It disappears from everyone's list |
| F10 | Delete a form that has submissions | Refused; close it instead; a form without submissions can be deleted |
| F11 | `hr.head` > Form submissions | Not available (managing a form does not show answers) unless the level also has the view permission |
| F12 | A holder of form submissions view (give a level `forms.submission.view`) chooses a form and downloads the CSV | One row per submission; a cell that starts with `=` shows with a leading apostrophe; only people in the holder's scope |
| F13 | `admin` opens Forms | No entry; manage and fill addresses refuse |

## G. Phone (Android)

Repeat on the phone with the same accounts: Me > Work lists only what the account may open. Check A1 to A6 (requisitions), D1 to D8
(tasks, lists and the checklist), E1 to E8 (projects, board, members, milestones), F1 to F5 (forms), the requisition and form
reports (Share as CSV opens the share sheet) and, for `hr.head`, Me > Work > Requisition types and Manage forms (add a field
with choices, retire a used choice). Attachments use the system chooser. Notifications open the requisition, task or project.

## H. Safety checks (any account)

| # | Check | Expected |
|---|---|---|
| H1 | Open an address of a requisition, task, project or submission of someone outside your reach | "Not found" (never "forbidden", never the data) |
| H2 | Sign in as `admin` and open every Phase 4 address | No data; no menu entries; the module switches work |
| H3 | Switch a module off | Its menu entries, addresses and reminders stop; its data stays and returns when switched on |
| H4 | After a task, requisition or form change, open Administration > Audit log | Entries `task.*`, `requisition.*`, `form_submission.*`, `project.*` with who and when; no answers or personal text in a push |
