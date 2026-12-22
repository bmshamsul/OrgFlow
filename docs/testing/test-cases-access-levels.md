# Test cases: access step 2 (full permission editor, reach per right, limit per assignment)

PO decision 2026-12-22, item 3. Data: the ZOJE demo company (`docs/testing/test-accounts.md`).
Sign in by e-mail. No migration is needed; restart the API so it serves the new labels and descriptions.

| Account | Who | Level | Used for |
|---|---|---|---|
| `shamsul` | the Product Owner | Owner | builds levels with sensitive rights, gives levels |
| `admin` | the Administrator | Administrator | builds ordinary levels; cannot give sensitive rights |
| `hr.officer` | Lima Khatun (E00027), Dhaka Office | HR Officer | receives the new level, limited to one office |
| `ctg.manager` | Mahbub Alam (E00030), Chittagong Sales Office | Branch Manager | checks what a branch-limited person sees |

## A. The editor lists every right

| # | Account | Steps | Expected |
|---|---|---|---|
| A1 | `shamsul` | Settings > Access levels > New | Under "What can they do, and for whom?" every module is a collapsible section with a count such as "0 of 11": People, Organization, HR, Attendance, Leave, Payroll, Requisitions, Tasks, Projects, Finance, Sales, Announcements, Messaging, Documents, Calendar, Forms, then the installation modules (Accounts, Modules, Audit, Approvals, Printing, Jobs). 131 rights in all |
| A2 | `shamsul` | Open "Leave". Read the rows | Each row has a plain label ("See leave applications"), one sentence of description and a reach select. The select is greyed out while the box is not ticked |
| A3 | `shamsul` | Type "payslip" in "Search rights" | Only Payroll is left, open, with "See others' payslips"; clearing the search shows all sections again. Typing "zzz" shows "No right matches your search." |
| A4 | `shamsul` | Open "Audit". Tick "See the audit log" | Its reach select shows only "The whole company" and cannot be changed (the right is for the whole company only) |
| A5 | `shamsul` | Open "Payroll". Look at "See others' payslips" | A "Sensitive" mark; the right can be ticked by an Owner |
| A6 | `admin` | Settings > Access levels > New. Open "Payroll" | Sensitive rights are greyed out with "Only an Owner can give this." Ordinary rights can be ticked |
| A7 | any | Open `docs/product/permission-catalogue.md` | Every right with its module, label, description, allowed reach, sensitive mark and which levels hold it |

## B. A reach per right

| # | Account | Steps | Expected |
|---|---|---|---|
| B1 | `shamsul` | New level "Mixed reach". Tick "See leave applications", choose "Their department". Tick "See others' payslips", choose "Only their own". Tick "See the audit log". Create | Saved. Reopen: leave shows "Their department", payslips "Only their own", audit "The whole company". The side text names People/Leave/Payroll areas and says "3 rights given in all." |
| B2 | `shamsul` | Open "People". Use "Select all at…" and choose "Select all at: Their office (branch)" | Every People right now shows "Their office (branch)" (rights greyed out for lack of Owner rights are skipped; an Owner has none) |
| B3 | `shamsul` | In the same section click "Clear" | Every People right is unticked |
| B4 | `shamsul` | Use template "Department head", then tick "Edit employees" | "Edit employees" starts at "Their department" (the reach of "See employees"); the summary says "... can see everyone in their department and edit them" |
| B5 | `shamsul` | Open an older level (for example "HR Manager") | Every right it holds is shown ticked at the reach it is stored with. Nothing is hidden or "kept as it is" |
| B6 | `admin` | Open "HR Manager" and narrow a sensitive right it holds from the whole company to "Their department", Save | Allowed. The select lists no reach wider than the stored one for that right |
| B7 | `admin` | In the same level untick the right again, then tick it | It returns at the stored reach or narrower, never wider |

## C. Giving a level to a person, limited to an office or department

Setup: `shamsul` creates the level "HR Manager CTG": People > "Select all at: Their office (branch)", and the HR
module the same way. Create.

| # | Account | Steps | Expected |
|---|---|---|---|
| C1 | `shamsul` | Users > `hr.officer` > Access levels. Pick "HR Manager CTG" | A "Limit to" box appears. It says how many rights are at office, department and whole-company reach. The choices are "Their own office or department (default)" and "These offices" (no "These departments": the level has no department rights; no "The whole company": it has none at that reach). The line says "HR Manager CTG for their own office or department" |
| C2 | `shamsul` | Choose "These offices" | "Give access level" is greyed out until an office is ticked |
| C3 | `shamsul` | Tick "Chittagong Sales Office" | The line says "HR Manager CTG for Chittagong Sales Office only". Click "Give access level": the row shows "Branch: Chittagong Sales Office" |
| C4 | `hr.officer` | Sign in. Open People | Only the five people of the Chittagong Sales Office are listed (not the Dhaka Office or China) |
| C5 | `hr.officer` | Open a Dhaka employee by address (copy an id from another session) | "Page not found": the server hides people outside the office |
| C6 | `shamsul` | Remove the target from the row (the x on the chip) | `hr.officer` now sees the people of their own office (Dhaka) after reloading |
| C7 | `shamsul` | Give a level that has only whole-company rights (for example "Auditor") | No "Limit to" box choices except "The whole company"; it is given at once without targets |
| C8 | `shamsul` | Give a level with department rights, choose "These departments", tick "Sales", keep "Include sub-departments" | Line: "<level> for Sales only". The person sees the Sales department and its sub-departments for those rights |

What the target model cannot do: a level whose rights are at the office reach cannot be widened to the whole
company by a limit. If a person needs the whole company, give them a level that holds those rights at "The whole
company". The "The whole company" choice therefore appears only for a level that already has such rights, and it
changes nothing (those rights are never narrowed).

## D. Android

Same accounts. Me > Administration > Access levels.

| # | Account | Steps | Expected |
|---|---|---|---|
| D1 | `shamsul` | New access level. Read the editor | A search box and a collapsed section per module with counts; tap "People" to open it |
| D2 | `shamsul` | Tick "See leave applications" (open "Leave"), tap the reach field, choose "Their department" | The field shows "Their department". Save: the level reopens with the same reach |
| D3 | `shamsul` | In "People" tap "Select all at…" and choose "Their office (branch)" | Every People right shows that reach; "Clear" unticks them |
| D4 | `admin` | Open "Payroll" in a new level | Sensitive rights are greyed out with "Only an Owner can give this." |
| D5 | `shamsul` | Users > `hr.officer` > Access levels > Give a level > "HR Manager CTG" | A sheet "Limit to" opens with the same choices as the web; "Give access level" is greyed out until an office is picked; the line reads "HR Manager CTG for Chittagong Sales Office only" |
| D6 | `hr.officer` | Sign in on the phone; People tab | Only the Chittagong Sales Office people |

---

# Step 3: ready-made levels, copy a level, who has a level, everything a person can do

PO decision 2026-12-22, items 4 to 6. Data: the ZOJE demo company (`docs/testing/test-accounts.md`), sign in by e-mail.

**Database.** Run the migrations as usual (there are none new), restart the API, then give the test database the ready-made levels once:

```
cd backend
ORGFLOW_ENV=development uv run python manage.py access_templates                      # lists what exists
ORGFLOW_ENV=development uv run python manage.py access_templates --create-missing --owner-email shamsul@zoje.test
```

The ZOJE database already has Employee, Line Manager, Department Head, Branch Manager, HR Manager, HR Officer, Payroll Officer, Finance Officer, Sales Executive, Sales Manager and Management (a level with the same name is never changed). The command adds the **Auditor** level. Existing levels do not get the new `forms.submission.view` rights of HR Manager and Department Head; add them by hand in the editor or create the level again under a new name from the template.

| Account | Who | Level | Used for |
|---|---|---|---|
| `shamsul` | the Product Owner | Owner | adds sensitive templates, copies any level |
| `admin` | the Administrator | Administrator | adds and copies ordinary levels; cannot add the sensitive ones |
| `hr.officer` | Lima Khatun (E00027) | HR Officer | holds a level; sees what he may |
| `ctg.manager` | Mahbub Alam (E00030) | Branch Manager | receives the Auditor level |

## E. Ready-made levels

| # | Account | Steps | Expected |
|---|---|---|---|
| E1 | `admin` | Access levels > "Add a ready-made level" | A list of the ready-made levels with a short description and the number of rights. "HR Manager" and "Payroll Officer" are marked "Only an Owner can add this one" and their button is greyed out |
| E2 | `admin` | Choose Auditor, keep the name, "Add this level" | The new level opens. Its rights are read only across every area (see D below). The list shows it with nobody holding it |
| E3 | `admin` | Open the list again, look at Auditor | "A level with this name already exists" is shown next to it. Choosing it and keeping the same name: the name is refused ("A role with this name exists") |
| E4 | `shamsul` | Add a ready-made level > Payroll Officer | Allowed. The audit log has a security entry "role.create" for this level |
| E5 | `shamsul` | Open the new Payroll Officer level, change one right, save | It saves: a level made from a template is an ordinary level |
| E6 | `admin` | In the web address open `/roles`, API: POST `roles/from-template` with `{"template":"payroll_officer"}` | 403 with the code `OWNER_REQUIRED`; nothing is created |
| E7 | `chairman` | Open Access levels | Page not found (no right to see levels) |

## F. What the ready-made levels hold

| # | Check | Expected |
|---|---|---|
| F1 | Employee: open it | Own scope only: own record, leave, attendance, HR record, claims, advances, requisitions, tasks, forms, messages, calendar, upload documents |
| F2 | Management: open it | Read only. No "See HR profiles", no payroll, no budgets. It has people, leave, attendance and the report rights |
| F3 | Auditor: open it | Every right ends in "See ..." at the whole organization. No right to see salaries, private HR details, personal contact details or form answers, and none to edit, approve, create or delete |
| F4 | HR Manager and Department Head | Both hold "See form submissions": HR Manager at the whole company, Department Head for the department |
| F5 | HR Officer | No private HR details, no HR settings (fields, document types), no attendance settings |
| F6 | Docs | `docs/product/permission-catalogue.md`, section "Ready-made levels", lists the same rights |

## G. Copy a level

| # | Account | Steps | Expected |
|---|---|---|---|
| G1 | `admin` | Open Branch Manager > "More actions" > "Copy this level" | The name is filled in as "Copy of Branch Manager". Change it to "Branch Manager CTG" and "Make a copy": the new level opens with the same description and rights; nobody holds it |
| G2 | `admin` | Copy it again with the same name | "A role with this name exists" under the name field |
| G3 | `admin` | Open Payroll Officer (or any level with a sensitive right) > Copy | 403 "OWNER_REQUIRED" ("Only an Owner can give rights to payroll, private HR or finance data."); nothing is created |
| G4 | `shamsul` | Copy Payroll Officer | Allowed |
| G5 | `shamsul` | Open Owner, then Administrator | The built-in levels have no "Copy this level". API POST `roles/<id>/copy` for either answers 400 `NOT_COPYABLE` |
| G6 | Android, `shamsul` | Me > Administration > Access levels > a level > "Copy this level" | The same dialog; after copying the new level opens |

## H. People with this level

| # | Account | Steps | Expected |
|---|---|---|---|
| H1 | `admin` | Open Branch Manager > tab "People with this level" | `ctg.manager` is listed with the employee code, e-mail, office, department, "No limit set" (or the limit) and "Given ... by ..." |
| H2 | `admin` | Give Auditor to `hr.officer` limited to "Chittagong Sales Office", open Auditor > People with this level | The row says "Limited to Chittagong Sales Office" |
| H3 | `admin` | Click the person's name | The person's Access tab opens (for a person without an employee record, the account page) |
| H4 | `ctg.manager` is Branch Manager; a viewer with "See access levels" but no directory right | Open the same list | The person is shown by account name and e-mail only: no code, no office |
| H5 | Any | A level held by more than 20 people | The list shows 20 per page with "Next" |
| H6 | `admin` | Switch an account off, open the list | The row shows "Account is off" |
| H7 | Android, `admin` | The same level | The same list under the editor, 20 at a time with "Load more" |

## I. Everything a person can do

| # | Account | Steps | Expected |
|---|---|---|---|
| I1 | `shamsul` | Give `sales.head` the level "Department Head" for the Sales department only, open `sales.head`'s Access tab | "Everything they can do": rights grouped by area (People, Leave, ...). "See employees" shows the widest reach and the line "From: Department Head (department), limited to Sales; Line Manager (reports); Sales Manager (...)" |
| I2 | `admin` | Open the same person | Allowed: it is configuration. Only the rights, nothing about the person's own data |
| I3 | `admin` | A person with the Employee level only | Only own-scope rights; the section "Without any access level" explains: sees own requests, own payslips (when Payroll is on), own HR record |
| I4 | `chairman`-like account with reports | Open a person with reports | "Approves requests of the people who report to them" is listed |
| I5 | `admin` | A right of a module that is switched off | The line "The module is switched off, so this has no effect now." |
| I6 | `shamsul` | Open the account `admin` | The Administrator's baseline rights; no business right |
| I7 | A viewer without "See access levels" | Open the person's page | The section is not shown; the API answers 403, and 404 for a person outside the viewer's account scope |
| I8 | Android | Me > Administration > Users > a person | The same section "Everything they can do" |

## J. A person with the Auditor level

| # | Account | Steps | Expected |
|---|---|---|---|
| J1 | `ctg.manager` (after `shamsul` gave Auditor, whole company) | Open the menu | Reports and People are there; no Payroll, no Settings, no Approvals to decide |
| J2 | the same | Open a person's profile | No Edit, Transfer or Deactivate. HR tabs show only the non-private parts. No Salary |
| J3 | the same | Open `/payroll` | Page not found |
