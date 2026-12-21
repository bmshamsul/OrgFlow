# Test cases: onboarding tasks that finish by evidence, and the equipment register

PO decision 2026-12-21 08:12 (decision-register.md). An onboarding task is no longer finished by a
click when something real can prove it:

- **Equipment task**: done when the equipment is recorded for the employee (and not returned).
- **Account task**: done when the employee has a linked, **active** sign-in account.
- **Document task**: done when a document of the task's type exists for the employee.
- **Profile task**: as before (done by itself while the profile is complete).
- **Plain task** (for example "Welcome and introduce the team"): done with a short **note**
  (required, up to 500 characters) and an optional file.

Accounts (ZOJE demo; no passwords here, see test-accounts.md):

| Account | Person | Level | Used for |
|---|---|---|---|
| `hr.head@zoje.test` | Head of HR & Admin | HR Manager | Does everything below |
| `hr.officer@zoje.test` | Lima Khatun | HR Officer | Same, but no private rights |
| `sales.head@zoje.test` | Tanvir Ahmed | Sales Manager, Line Manager | Line manager of the new joiner; owns a demo laptop |
| `service.engineer@zoje.test` | Sohel Rana | Employee | Sees only his own equipment |
| `dhaka.sales@zoje.test` | Mitu Das | Sales Executive | Employee outside any HR scope |
| `admin@zoje.test` | none | Administrator | Holds no HR data right |

The **new joiner** is a person you add in case S1 (a Dhaka sales executive reporting to
`sales.head`); the seed has no running checklist on purpose.

## Setup

- **Fresh demo database:** `seed_demo_company`. It creates the new onboarding template (laptop,
  account, welcome, profile, signed contract, National ID copy, 30-day check-in), the document type
  **Signed employment contract**, the HR Manager and HR Officer equipment rights, and **one laptop**:
  Dell Latitude 5440, serial `DL5440-ZJ-0091`, issued to Tanvir Ahmed a month ago.
- **Existing database** (the test server), after `migrate` (as the migrator):
  1. `cd backend && uv run python manage.py hr_profile_defaults`. It prints what it changed:
     "Prepare laptop and accounts" becomes **Prepare a laptop** and **Create the sign-in account**;
     "Collect signed contract and ID copy" becomes **Collect the signed contract** and **Collect the
     National ID copy**. Open tasks in running checklists are split the same way (due date and
     assignee kept). Run it again: "Nothing to change."
  2. `cd backend && uv run python manage.py seed_demo_access_levels --prefix hr.equipment.`
     (adds the two equipment rights to HR Manager and HR Officer; prints "Added N grants").
  3. The demo laptop exists only in a fresh seed. On an existing database record it yourself (E1).
- HR (Profiles and Onboarding features) must be on. Equipment follows the **Profiles** feature.

## S. The new joiner

| # | As | Steps | Expected |
|---|---|---|---|
| S1 | `hr.head` | People > Add employee: Dhaka Office, Sales department, reports to Tanvir Ahmed, with a sign-in account **off** | The employee is added. The default template starts by itself. |
| S2 | `hr.head` | Open the new person > tab **Onboarding** | Seven tasks. "Prepare a laptop", "Create the sign-in account", both document tasks and "Complete your profile" have **no** "Mark done" button; each says what finishes it ("Done by itself when a laptop is recorded", ...). "Welcome and introduce the team" and "30-day check-in" have a "Mark ... done" button. |

## E. Equipment

| # | As | Steps | Expected |
|---|---|---|---|
| E1 | `hr.head` | Open Tanvir Ahmed > tab **Equipment** | A table: Dell Latitude 5440 with "Laptop · DL5440-ZJ-0091" below, issued date, condition New, status **Issued**. (If missing, **Add equipment** with those values.) |
| E2 | `hr.head` | New joiner > **Equipment** > **Add equipment**: kind Phone, make "Pixel 8", serial `PX8-001`, date today, condition New | "Equipment recorded"; the row appears with status Issued. |
| E3 | `hr.head` | Add equipment with the make left empty | "Enter the make and model." Nothing is saved. |
| E4 | `hr.head` | Add another item with serial `dl5440-zj-0091` (the laptop of E1, different case) | Refused: "This serial number or tag is already issued to someone and not returned yet." The message names nobody. |
| E5 | `hr.head` | On the Pixel row choose **Mark returned**: date today, note "Cracked corner", confirm | Status becomes "Returned <date>", the note shows under it. |
| E6 | `hr.head` | Add the serial `PX8-001` again to another person | Allowed now (it was returned). |
| E7 | `hr.officer` | Open the new joiner > Equipment | Same list and the same buttons (the HR Officer holds both equipment rights). |
| E8 | `service.engineer` | Open **My HR record** > tab **Equipment**; then his own profile > Equipment | A read-only list of his own items (none in the seed: "No equipment recorded"). No Add or Mark returned buttons. |
| E9 | `service.engineer` | Open `/employees/<Tanvir's id>?tab=equipment` | No Equipment tab; the page shows his data only as an employee sees it. `GET /api/v1/hr/employees/<id>/equipment` answers 403. |
| E10 | `dhaka.sales` | `GET /api/v1/hr/me/equipment` | 200, only his own items. |
| E11 | `admin@zoje.test` | Open any profile; call `GET /api/v1/hr/employees/<id>/equipment` | No Equipment tab; the call answers 403. The Administrator holds no equipment right. |
| E12 | `hr.head` | Audit log | Entries `hr_equipment.create`, `hr_equipment.update`, `hr_equipment.return` with the serial and the employee; nothing else personal. |

## T. Tasks finish by themselves

Use the new joiner's **Onboarding** tab.

| # | As | Steps | Expected |
|---|---|---|---|
| T1 | `hr.head` | On "Prepare a laptop" choose **Record the laptop**. The dialog opens with the kind **Laptop** already chosen. Enter "Dell Latitude 5440" and serial `DL-NEW-01`, save | The task is **Done** and shows "Dell Latitude 5440 · DL-NEW-01" and "Done automatically". The progress rises to 1 of 7. |
| T2 | `hr.head` | Equipment tab > Mark that laptop returned | Back on Onboarding, "Prepare a laptop" is **open again** (the checklist was not finished yet). Record another laptop to finish it again. |
| T3 | `hr.head` | Record only a **Phone** for a person whose task asks for a laptop | The laptop task stays open (a phone is not a laptop). |
| T4 | `hr.head` | On "Create the sign-in account" press **Give access** | Opens the person's **Access** tab. Create the account there (with a temporary password). Return to Onboarding | The task is **Done** and shows "Account: <email>". |
| T5 | `hr.head` | Deactivate that account (Access tab), return to Onboarding | The account task is open again. Reactivate it: done again. |
| T6 | `hr.head` | On "Collect the signed contract" choose **Request from employee** | "Requested from the employee". The employee gets the request for "Signed employment contract" (see test-cases-hr-requests.md, section C). The task stays open. |
| T7 | `hr.head` | On the same task choose **Upload**: the dialog opens with the type already chosen; title "Contract", pick a PDF, save | "Document added"; the task is **Done** and shows the file (click it to open). |
| T8 | `hr.head` | Documents tab > remove that document | The task is open again. |
| T9 | `hr.head` | Try `PATCH /api/v1/hr/onboarding/tasks/<id>` with `{"done": true}` on any of the five automatic tasks | 400 with code `AUTOMATIC_TASK` and "This task finishes by itself when ...". |
| T10 | `hr.head` | Finish the checklist's last open task, then record a second laptop and mark the first returned | A **finished** checklist is not reopened. |

## N. Plain tasks need a note

| # | As | Steps | Expected |
|---|---|---|---|
| N1 | `hr.head` | New joiner > Onboarding > **Mark Welcome and introduce the team done** | A dialog asks "What was done" and offers a file. |
| N2 | `hr.head` | Confirm with the note empty | "Say briefly what was done." Nothing is sent. |
| N3 | `hr.head` | Write "Coffee with the team lead", attach a PDF, confirm | "Task updated". The task is Done, shows "Note: Coffee with the team lead", who did it, and the file. |
| N4 | `hr.head` | **Reopen** the task, then mark it done again with a different note | The new note shows; the audit log keeps both changes (`onboarding_task.update`). |
| N5 | `hr.head` | `PATCH` `{"done": true, "note": "<501 characters>"}` | 400 on `note`. |
| N6 | `sales.head` | **My HR record** > **My tasks** (the line manager's tasks for the new joiner) | "Welcome and introduce the team" is there; he marks it done with a note. He sees no button on the automatic tasks (they are HR's). |
| N7 | `dhaka.sales` | Try to read the evidence file of N3 (`/api/v1/files/<id>`) | 403 or 404. Only the assignee and people whose onboarding scope reaches the employee may read it. |
| N8 | `service.engineer` | `POST /api/v1/files` with purpose `hr.onboarding_evidence` | 403 (he has no onboarding task and no onboarding right). |

## M. Template editor (HR settings > Onboarding templates)

| # | As | Steps | Expected |
|---|---|---|---|
| M1 | `hr.head` | Edit the default template | Each task has "What finishes task N": Someone marks it done, with a note / Equipment is recorded / The employee has a sign-in account / A document is uploaded / The employee's profile is complete. |
| M2 | `hr.head` | Choose **A document is uploaded** and save without a type | "Choose the document type." |
| M3 | `hr.head` | Choose **Equipment is recorded**; the extra field "Kind of equipment" offers Any equipment, Laptop, Desktop computer, Phone, SIM card, ID card, Access card, Other | Saved; a new checklist copies the setting (the laptop task offers "Record the laptop"). |
| M4 | `hr.head` | Change the template after a checklist started | The running checklist keeps its own copy of the tasks. |
| M5 | `hr.head` | Choose "profile" for a task done by HR | Refused: a profile task belongs to the employee. |
| M6 | `hr.head` | In a template task description type `Collect the **signed** form`, a blank line, `- ID copy`, `- Photo` (use the toolbar for bold and the list), save, start a checklist, open it on the web and on the phone | The toolbar (Bold, Italic, Heading, lists, Link, Preview) is on the field; the task shows "signed" in bold and a list with two items; text such as `<b>x</b>` is shown as typed. Limit stays 500 characters. |

## X. "Not needed for this employee" (PO decision 2026-12-21 08:52)

HR can close an **equipment** or **account** task when the person does not need it, so onboarding can finish for someone without a laptop or without a sign-in account. A reason is required. Plain, document and profile tasks have no such button.

| # | As | Steps | Expected |
|---|---|---|---|
| X1 | `hr.head` | New joiner > Onboarding > "Prepare a laptop" > **Not needed** (button "Not needed for this employee: Prepare a laptop") | A dialog asks "Why is it not needed?". The other task kinds (document, profile, plain) show no such button. |
| X2 | `hr.head` | Confirm with the reason empty or only spaces | "Say why it is not needed." Nothing is sent. |
| X3 | `hr.head` | Write "Works from the shared kiosk", confirm **Close as not needed** | "Task updated". The task shows the pill **Not needed**, "Not needed for this employee", "Reason: Works from the shared kiosk" and "Closed by <name> on <date>". It does **not** say "Done automatically". The progress counts it as done. |
| X4 | `hr.head` | Do the same for "Create the sign-in account" and finish every other task | The checklist becomes **Complete** although there is no laptop and no account. |
| X5 | `hr.head` | On a closed task, record a laptop (Equipment tab) | The task keeps showing **Not needed** with its reason: evidence does not override HR's decision. |
| X6 | `hr.head` | Press **Needed after all** ("Needed after all: Prepare a laptop") | The task is open again, or **Done** at once if a laptop is recorded (X5). A checklist that was Complete goes back to In progress unless another checklist from the same template is running (then: "Another checklist from this template is in progress..."). |
| X7 | `hr.head` | Audit log | Entries `onboarding_task.not_needed` (with the reason) and `onboarding_task.needed_again`, with the employee and the task title. |
| X8 | `sales.head` | Open the account task assigned to him as line manager (My HR record > My tasks); call `PATCH /api/v1/hr/onboarding/tasks/<id>` with `{"not_needed": true, "reason": "x"}` | 403 (only a manager of onboarding may say a task is not needed). |
| X9 | `hr.head` | `PATCH` `{"not_needed": true, "reason": "x"}` on a plain or document task | 400 with code `NOT_WAIVABLE`. |
| X10 | `hr.head` | `PATCH` `{"not_needed": true}` without a reason; and with `"done": true` in the same body | 400 `REASON_REQUIRED`; 400 (send this change on its own). |
| X11 | `hr.head` | On the phone: onboarding tab > an open laptop task > **Not needed**, sheet with the reason, then **Needed after all** | Same rules as X2, X3 and X6. |

## P. Phone (Android)

| # | As | Steps | Expected |
|---|---|---|---|
| P1 | `hr.head` | Open the new joiner > tab **Equipment**: add an item, then mark it returned | Same rules as E2 and E5; a duplicate serial shows the same message. |
| P2 | `hr.head` | Tab **Onboarding**: laptop task | "Record the laptop" opens a sheet with the kind chosen; after saving the task shows the model and serial. |
| P3 | `hr.head` | Account task | "Give access" opens the Access tab; after the account exists the task shows the e-mail. |
| P4 | `hr.head` | Document task | "Upload" opens the document sheet with the type chosen; "Request from employee" sends the request. |
| P5 | `hr.head` | Tick a plain task | A sheet asks for the note (and a file); empty note: "Say briefly what was done." Unticking reopens it. |
| P6 | `service.engineer` | Me > My HR record > **Equipment** | Own list, read only. |
| P7 | `hr.head` | Me > Administration > Onboarding templates > edit | "What finishes the task" picker, with the document type or kind of equipment. |

## D. Data command (existing databases)

| # | As | Steps | Expected |
|---|---|---|---|
| D1 | operator | Run `hr_profile_defaults` on a database that still has the old template | It prints the template split and the number of running tasks split. |
| D2 | operator | Run it again | "Nothing to change." |
| D3 | operator | A checklist whose old "Collect signed contract and ID copy" task was already **done** | That task is left as it was (a done task keeps its history). |
