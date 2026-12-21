# Test cases: menus by need, collapsible groups, top-bar shortcuts and the bell, by role

Test server: https://relaxed-gelding-ideally.ngrok-free.app, database `orgflow_zoje`. Accounts: [test-accounts.md](test-accounts.md).
Passwords are in the Product Owner's environment file, not in this repository. All emails end with `@zoje.test`.

What changed (UI plan part 1, PO decisions of 2026-12-19 and 2026-12-20, decision-register Part H):

- **Short menu.** A person whose rights stop at their own record gets a short menu: their own pages only. On the web there is no People,
  Org chart, Departments, Branches, Reports, no team, report or settings entries, no Settings group and no "Search people" field in the
  top bar; Home shows their own place in the organization instead of the workforce numbers. On Android the bottom bar has only Home and
  Me. Everyone else keeps the full menu. A team, report or settings entry also stays for anyone who holds that entry's own right for
  other people (for example a payroll or finance officer).
- **Menus only hide.** A direct link still opens a page the server allows.
- **Collapsible groups (web).** Every group under the first one (Communication, Time off, Attendance, Payroll, Requisitions, Tasks and
  projects, Forms, Finance, Sales, Settings) is a button that opens and closes it. The group of the page you are on is open; a group you
  open or close by hand stays that way after a reload, for your account on that browser. A closed group shows the number waiting inside it.
- **Top-bar shortcuts.** Messages and Announcements sit next to the Notifications bell, each with its unread count (web top bar and the
  Android app bar of the tabs).
- **Announcements in the bell.** A published announcement also arrives as a notification labelled "Announcement".

Before testing, sign in as `admin` or `shamsul` and switch on, under Settings > Modules (web) or Me > Administration > Modules (Android),
every module the table names (Leave, Attendance, HR, Payroll, Requisitions, Tasks, Projects, Forms, Finance, Sales, Announcements,
Messaging, Documents, Calendar). A module that is off hides its entries for everyone.

## What each account sees

Web menu entries are the labels in the left menu (groups in bold); every account also has Home. Top bar: **M** = Messages,
**A** = Announcements, **N** = Notifications, **S** = "Search people". Android tabs are the bottom bar; Me sections are the cards on
the Me tab.

| Email | Menu | Web menu (besides Home) | Top bar | Android tabs | Android Me sections |
|---|---|---|---|---|---|
| `service.engineer` (staff) | short | My HR record, Approvals; **Communication** Announcements, Messages, Documents, Calendar; **Time off** My leave; **Attendance** My attendance; **Payroll** My payslips; **Requisitions** My requisitions; **Tasks and projects** My tasks, Projects; **Forms** Forms; **Finance** My expenses, My advances | M, A, N | Home, Me | Account, Communication, Time off and approvals, HR, Attendance, Payroll, Work, Finance, Security, Server. No Reports, no Administration |
| `store` (staff) | short | the same as `service.engineer` | M, A, N | Home, Me | the same as `service.engineer` |
| `dhaka.sales` (sales staff) | short | the same as `service.engineer`, plus **Sales** Customers and vendors, Quotations, Invoices (no Sales reports, no Sales settings) | M, A, N | Home, Me | the same plus Sales |
| `ctg.sales` (sales staff) | short | the same as `dhaka.sales` | M, A, N | Home, Me | the same as `dhaka.sales` |
| `sales.head` (line manager) | full | People, Org chart, Departments, Branches, Reports, plus the staff entries and the team entries of a line manager: Team leave, Team attendance, Team requisitions, Team tasks, Team expenses, Team advances, Form submissions; **Sales** Customers and vendors, Quotations, Invoices, Sales reports. No Settings group | M, A, N, S | Home, People, Organization, Me | as staff, plus Reports and Sales. No Administration |
| `intl.sales` (department head) | full | as `sales.head`, plus Leave report, Attendance report, Requisition report, Task report, Project report, Budgets; **Sales** also Sales settings | M, A, N, S | Home, People, Organization, Me | as `sales.head`, Sales with settings |
| `service.manager` (department head) | full | as `intl.sales` without the Sales group extras (no Sales settings) | M, A, N, S | Home, People, Organization, Me | as staff, plus Reports |
| `country.manager` (branch manager) | full | People, Org chart, Departments, Branches, Reports, the team and report entries for the Dhaka Office, Customers and vendors, Quotations, Invoices. No Budgets | M, A, N, S | Home, People, Organization, Me | as staff, plus Reports and Sales |
| `finance` (finance officer) | full | as a line manager, plus **Finance** Payments, Budgets, Finance reports, Finance settings; **Sales** Customers and vendors, Invoices, Sales reports | M, A, N, S | Home, People, Organization, Me | as staff, plus Reports, Finance (pay claims, budgets, categories) and Sales |
| `accounts` (payroll officer) | full | People, Org chart, Departments, Branches, Reports; **Payroll** Payroll, Payroll inputs, Payroll imports, Payroll runs, Payroll reports, Payroll settings, My payslips | M, A, N, S | Home, People, Organization, Me | as staff, plus Reports and the payroll officer rows under Payroll |
| `hr.head` (HR) | full | People, Org chart, Departments, Branches, Reports; Team leave, Leave report, Leave settings; Attendance team, report and settings; Requisition types, Manage forms; **Settings** HR settings | M, A, N, S | Home, People, Organization, Me | as staff, plus Reports and Administration (HR fields, document types, onboarding templates) |
| `chairman` (management) | full | People, Org chart, Departments, Branches, Reports; Team leave, Leave report, Team attendance, Attendance report and the other reports of the Management level. No Settings group | M, A, N, S | Home, People, Organization, Me | as staff, plus Reports. No Administration |
| `admin` (Administrator) | full | People, Org chart, Departments, Branches; **Settings** Organization, Users, Access levels, Modules, Approval workflows, Audit log, Background jobs, Login history. No business entries (no Payroll, Finance or Sales pages) | A (if Announcements is on), N, S. No Messages (no messaging right) | Home, People, Organization, Me | Account, Administration, Security, Server |
| `shamsul` (Owner) | full | every entry of every module that is on, with the full Settings group | M, A, N, S | Home, People, Organization, Me | every section |

Notes. `admin` and `shamsul` have no employee record, so "My" entries that need one (My payslips, My HR record) do not show. An entry
also needs its module and feature on; the table assumes all are on.

## Cases

| # | Account | Steps | Expected |
|---|---|---|---|
| U1 | `service.engineer` | Web: sign in. Open every group in the left menu | Only the entries of the table row. No People, Org chart, Departments, Branches or Reports. No Settings group. No "Search people" field in the top bar. Home shows the cards "You" and "Reports to" (his own place) and no workforce dashboard and no "Org chart" button |
| U2 | `store` | Android: sign in | The bottom bar has Home and Me only. Me has no Reports and no Administration section |
| U3 | `dhaka.sales` | Web: open the Sales group | Customers and vendors, Quotations, Invoices. No Sales reports, no Sales settings |
| U4 | `sales.head` | Web: sign in; Android: sign in | Web: the full menu (People, Org chart, Departments, Branches, Reports, Team leave and the other team entries, Sales reports); the "Search people" field is in the top bar. Android: Home, People, Organization, Me |
| U5 | `finance` | Web: open Finance; Android: Me > Finance | Web: Payments, Budgets, Finance reports and Finance settings are there. Android: the claims to pay, budgets and categories rows are there |
| U6 | `accounts` | Web: open Payroll; Android: Me > Payroll | Payroll runs, Payroll inputs, Payroll imports, Payroll reports, Payroll settings are there (web); Payroll runs is on the phone |
| U7 | `service.engineer` | Web: click "Time off" in the menu, then reload the page | The group opens and shows My leave; after the reload it is still open. Close it and reload: it stays closed |
| U8 | `service.engineer` | Web: with "Time off" closed, open My leave by its address (`/leave`) | The page opens and the Time off group opens with it (it holds the current page) |
| U9 | `service.engineer` | Sign in on two browsers, or sign out and in as `store` on the same browser | `store` starts with his own choice of open groups; `service.engineer`'s choice belongs to him only |
| U10 | `intl.sales` then `dhaka.sales` | As `intl.sales`, Messages > New message to Mitu Das, send one line. As `dhaka.sales`, look at the top bar (web) and the Home app bar (Android) | The Messages shortcut reads "Messages, 1 unread" to a screen reader and shows 1. Open the conversation: the count goes away |
| U11 | `hr.head` then `service.engineer` | As `hr.head`, Announcements > New announcement for everyone, Publish. As `service.engineer`, look at the top bar | Announcements shows 1 ("Announcements, 1 unread") and the bell shows 1 ("Notifications, 1 unread") |
| U12 | `service.engineer` | Open the bell | The newest item is the announcement, labelled "Announcement". Click (tap) it: it is marked read and the announcement opens. On Android the same item opens the announcement screen |
| U13 | `service.engineer` | Read the announcement from Announcements (not from the bell), then look at the bell | Known behaviour: the bell item stays unread until it is opened from the bell. One event can show in both counts for a while |
| U14 | `service.engineer` | Web: open `/departments` by typing the address | The Departments page opens (every signed-in person may read the structure). Only the menu entry was hidden |
| U15 | `service.engineer` | Web: open `/employees` by typing the address | The list opens with only his own record (the server decides); the menu still has no People entry |
| U16 | `sales.head` | Web on a phone or a window narrower than 960 px: tap "Open menu" | The menu opens as a drawer over the page. Groups open and close with their buttons (at least 44 px high). Tapping an entry closes the drawer and opens the page; Escape or "Close menu" closes it and puts focus back on "Open menu" |
| U17 | `service.engineer` | Android with the largest font size in the system settings: look at the Home app bar | The greeting takes at most two lines; Messages, Announcements and the bell stay on screen and can be tapped |
| U18 | `admin` | Web: sign in | The full Settings group; no Messages shortcut (the Administrator has no messaging right). No Payroll, Finance or Sales entries |
