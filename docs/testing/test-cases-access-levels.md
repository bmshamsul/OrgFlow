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
