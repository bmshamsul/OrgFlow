# Test accounts: the ZOJE demo company

This is the list of accounts the test cases in this folder use. It matches `seed_demo_company` (ZOJE, decided by the Product Owner on
2026-12-19; it replaces the earlier Meghna demo). **No passwords are written here or anywhere in the repository.** They are in the
Product Owner's environment file outside the repository; the seed command writes them to a file you name and never prints them.

## Where to test

| Item | Value |
|---|---|
| Test server (web and the address the Android test build opens) | https://relaxed-gelding-ideally.ngrok-free.app |
| Database used for testing | `orgflow_zoje` (the Product Owner's test server, reached through the ngrok address above; do not run other work against it) |
| Sign-in | the email below, for example `chairman@zoje.test`, and the password from the environment file |
| Android | a test build made with `ORGFLOW_DEFAULT_SERVER` set opens straight on the sign-in screen of the address above. "Use a different server" on that screen opens the empty server screen. A build without the variable asks for the address first |
| Emulator and scripts | automated flows use the emulator `emulator-5554` and their own throwaway databases (`orgflow_e2e_web`, `orgflow_e2e_mobile`), never `orgflow_zoje` |

A fresh database is made with `cd backend && ORGFLOW_ENV=development uv run python manage.py seed_demo_company --passwords-file <new file>`
(it refuses a database that already has people or users). Every module seed runs from that command; the optional modules start **off**:
sign in as `admin` or `shamsul` and switch on Administration > Modules what a test case needs.

## The company

ZOJE sells industrial sewing machines, spare parts and service in Bangladesh for its parent in China. Currency BDT, time zone Asia/Dhaka,
weekly off Friday and Saturday.

| Office (code) | City | Who works there |
|---|---|---|
| China Head Office (CN) | Taizhou | 7 people: Chairman, Managing Director, International Sales Director, Finance Controller, Executive Assistant, Export Sales Executive, Accounts Executive. Not on the Bangladesh payroll, no check-in area |
| Dhaka Office (DHK) | Dhaka | 22 people: the full functional office (country management, sales, technical service, spare parts and warehouse, finance, HR and admin, IT) |
| Chittagong Sales Office (CTG) | Chattogram | 5 people, sales only |

Departments: Management (the top one) with the sub-departments Sales, Technical Service, Spare Parts & Warehouse, Finance & Accounts,
HR & Admin and IT. Department heads: Management Jianguo Zhou, Sales Haoran Lin, Technical Service Rezaul Karim, Spare Parts & Warehouse
Anwar Hossain, Finance & Accounts Xiuying Wu, HR & Admin Arif Hossain, IT Imran Kabir. Office heads: China Head Office Mingyu Chen,
Dhaka Office Iftekhar Rahman, Chittagong Sales Office Mahbub Alam.

## The accounts

All emails end with `@zoje.test`. Every account that belongs to a person also holds the **Employee** level (their own record, own leave,
own attendance, own claims and requests, messages, own calendar). The level names are explained under the table.

| Email | Person (code) | Job | Office | Access levels besides Employee | Can | Cannot |
|---|---|---|---|---|---|---|
| `shamsul` | Shamsul, the Product Owner (no employee record) | none | none | **Owner** | everything: every permission at organization scope, in every module; gives and removes the Owner level, resets or deactivates another Owner | have a person's own things (own leave, own payslips, own claims need an employee record); remove the last Owner |
| `admin` | Administrator (no employee record) | none | none | **Administrator** (fixed) | users, access levels, modules and features, organization settings, structure and people records, audit log, login history, background jobs | read any business data (pay, leave, HR private data, finance, sales, messages); give any permission or level to itself; give, remove or act on the Owner level or an Owner account (reset, deactivate, reactivate, sign out). It can create a level with business rights and give it to another account (that is why such a level is itself sensitive) |
| `chairman` | Jianguo Zhou (E00001) | Chairman | China Head Office | Management | read the whole organization: people, leave, attendance, reports (Employees, Department, Leave, Attendance, Requisitions, Tasks, Projects, Finance, Sales); publish announcements; add organization events. Leave is given as a notice, nobody approves it. As the top of the reporting line he may decide any open request below him, and the Management level shows Team leave and the Attendance team board | change records; see pay or private HR data |
| `md` | Mingyu Chen (E00002) | Managing Director | China Head Office | Management, Line Manager | the same as `chairman`; approve and view for everyone below him (leave, attendance corrections, requisitions, expense claims); Leave given as a notice | pay; see pay; manage types or forms |
| `intl.sales` | Haoran Lin (E00003) | International Sales Director | China Head Office | Department Head, Sales Setup, Line Manager | everything for the **Sales department in every office** (12 people): view, approve, fulfil requisitions, manage tasks and projects, expense approval, advance view and the Sales budget, quotations, invoices (issue, void); through Sales Setup, organization-wide customers and vendors, items, tax rates and sales settings; Sales reports, announcements and folders for Sales, Sales department events; owner of the Sales budget and the Sales folder | other departments; pay; record payments; see pay or private HR data |
| `finance.controller` | Xiuying Wu (E00004) | Finance Controller | China Head Office | Department Head, Line Manager | the same powers for the **Finance & Accounts department** (5 people, China and Dhaka); owner of that budget | other departments; pay claims (she is not a Finance Officer) |
| `country.manager` | Iftekhar Rahman (E00008) | Country Manager Bangladesh | Dhaka Office | Branch Manager, Line Manager | everything for the **Dhaka Office** (22 people): leave, attendance, requisitions, tasks, projects, expense claims, sales documents of the branch, all customers and vendors of the organization, announcements and folders for the branch; Branch reports; fulfils Dhaka requisitions | China and Chittagong; budgets (a branch reaches no department); pay |
| `sales.head` | Tanvir Ahmed (E00009) | Head of Sales Bangladesh (dotted line to `intl.sales`) | Dhaka Office | Sales Manager, Line Manager | his four Dhaka sales executives (reports): leave, requisitions, tasks, expense claims; Sales: customers and vendors, the quotations and invoices of himself and his reports (issue invoices), Sales report for them; admin of the group Sales Bangladesh | Chittagong sales people (only a dotted line); announcements, folders, department events (no Department Head level); items, tax rates, settings; void invoices; record payments |
| `dhaka.sales` | Mitu Das (E00010) | Sales Executive | Dhaka Office | Sales Executive | customers and vendors; own quotations and draft invoices; own leave, claims, advances; Manager of the project Dealer training program | issue or void invoices; see others' documents; reports; settings |
| `service.manager` | Rezaul Karim (E00014) | Service Manager | Dhaka Office | Department Head, Line Manager | the **Technical Service department** (6 people): leave, requisitions, tasks, projects, expense claims; owner of that budget and of the project Gazipur factory installation; approves the leave of `service.engineer` (his own manager, Habibur Rahman, has no account) | other departments; pay |
| `service.engineer` | Sohel Rana (E00016) | Service Engineer | Dhaka Office | none (Employee only) | own record, leave (goes up to `service.manager`), attendance, claims and requests; Member of two projects; fills in forms | see anyone else's data; any Team list or report |
| `warehouse` | Anwar Hossain (E00020) | Warehouse Manager | Dhaka Office | Department Head, Line Manager | the **Spare Parts & Warehouse department** (3 people); owner of that budget; Member of the Gazipur project | other departments; pay |
| `store` | Kamrul Islam (E00021) | Storekeeper | Dhaka Office | none (Employee only) | own record, leave (approved by `warehouse`), attendance, claims and requests | everything outside his own record |
| `finance` | Nasrin Sultana (E00023) | Finance Manager (dotted line to `finance.controller`) | Dhaka Office | Finance Officer, Line Manager | pay expense claims and advances, record repayments, settle advances, categories, budgets, finance reports, view all invoices and customers, record invoice payments, sales reports; approves for her two reports (`accounts` and Jahid Hasan) | approve or pay her own claim; payroll; quotations; issue or void invoices |
| `accounts` | Ruma Begum (E00024) | Accountant | Dhaka Office | Payroll Officer | all of Payroll: components, structures, salaries, inputs, imports, runs (calculate, finalize, publish), payslips, payroll reports | anything in Finance beyond her own claims; leave, HR or user settings |
| `hr.head` | Arif Hossain (E00026) | HR & Admin Manager | Dhaka Office | HR Manager, Department Head, Line Manager | all people records including personal and private HR data, create, update, transfer and deactivate employees, leave types and balances, HR fields, documents and onboarding, attendance settings and shifts, forms and requisition types, announcements, moderation of reported messages, folders and document administration, organization events; the HR & Admin department; Employee and HR & Admin Department reports | payroll (no payroll right at all); read form answers (needs the form submissions right); other departments' budgets |
| `hr.officer` | Lima Khatun (E00027) | HR Officer | Dhaka Office | HR Officer | all employees, leave administration, HR profiles, documents, onboarding, attendance records and shifts, the Attendance report | private HR data, personal contact details, HR fields, payroll |
| `it` | Imran Kabir (E00029) | IT Officer | Dhaka Office | Department Head, Line Manager | the **IT department** (only himself); owner of that budget | everyone else's data; customers, items, tax rates, sales settings (only `intl.sales` holds Sales Setup) |
| `ctg.manager` | Mahbub Alam (E00030) | Branch Manager | Chittagong Sales Office | Branch Manager, Line Manager | everything for the **Chittagong Sales Office** (5 people): leave, requisitions, tasks, projects, expense claims, sales documents, all customers and vendors of the organization, announcements, folders; owner of the project Chattogram showroom launch | Dhaka and China; budgets; pay |
| `ctg.sales` | Shirin Akter (E00031) | Sales Executive (dotted line to `sales.head`) | Chittagong Sales Office | Sales Executive | the same as `dhaka.sales`; Manager of the project Chattogram showroom launch | the same limits |

### The access levels in short

The levels Employee to Management and the Auditor are the **ready-made levels** (`accounts/templates.py`); the demo seed builds them from that one
definition. Sales Setup is the only demo-only level.

Scopes: **own** (only the person), **reports** (people below in the reporting line, directly or not), **department** (the department and its
sub-departments, in every office), **branch** (everyone working in the office), **organization** (all). Scopes of several levels combine.

| Level | What it holds |
|---|---|
| Employee | own record, own leave, attendance (check in, corrections), own HR record, own claims and advances, requisitions, tasks, form submissions, messages, own calendar, upload documents |
| Line Manager | reports: people, leave, attendance and correction approval, requisitions, tasks (assign), projects (create, view), form approval, expense claims, advances |
| Department Head | department scope: the same plus form submissions of the department, fulfil requisitions, manage tasks and projects, reports (people, organization, leave, requisitions, tasks, projects), budget view, Sales documents (no customers or items), announcements, folders, department calendar |
| Branch Manager | branch scope: the same without budgets and department calendar; also manages leave applications; customers and vendors for the whole organization (view and manage, no items) |
| HR Manager | organization: people (including personal contact), form submissions, leave administration, HR profiles and private data, fields, documents, onboarding, attendance settings and shifts, forms, requisition types, announcements, moderation, folders |
| HR Officer | organization: people, leave administration, HR profiles, documents, onboarding, attendance records and shifts |
| Payroll Officer | organization: payroll in full |
| Finance Officer | organization: pay claims and advances, categories, budgets, finance reports, invoice view and payments, sales reports |
| Sales Executive | customers and vendors; own quotations and invoices |
| Sales Setup | organization: customers and vendors, items, tax rates, sales settings (only `intl.sales`) |
| Sales Manager | customers and vendors; quotations and invoices of himself and his reports, issuing invoices |
| Management | organization, read only: people, leave, attendance, reports; in this demo also claims, announcing and organization events (the ready-made Management level does not hold those three). No HR profiles, no pay, no budgets |
| Auditor | organization, read only across every area; no pay, no private HR, no personal contact details, no form answers; nothing to change or approve. A ready-made level held by nobody in the demo (give it to a test account to try it) |
| Owner | every registered permission at organization scope (built in, PO decision 2026-12-19) |
| Administrator | installation management only (built in) |

## The people tree

Indentation is the reporting line (manager above). `[acct]` marks a person with a sign-in account (the email local part), `(no account)`
a person without one. "dotted" is the dotted-line manager.

```
Jianguo Zhou, Chairman E00001, CN  [chairman]
├── Mingyu Chen, Managing Director E00002, CN  [md]
│   ├── Haoran Lin, International Sales Director E00003, CN  [intl.sales]
│   │   └── Zhiwei Liu, Export Sales Executive E00006, CN  (no account)
│   ├── Xiuying Wu, Finance Controller E00004, CN  [finance.controller]
│   │   └── Fan Yang, Accounts Executive E00007, CN  (no account)
│   └── Iftekhar Rahman, Country Manager Bangladesh E00008, DHK  [country.manager]
│       ├── Tanvir Ahmed, Head of Sales Bangladesh E00009, DHK  [sales.head]  dotted: Haoran Lin
│       │   ├── Mitu Das, Sales Executive E00010  [dhaka.sales]
│       │   ├── Shakil Mahmud, Sales Executive E00011  (no account)
│       │   ├── Nusrat Jahan, Sales Executive E00012  (no account)
│       │   └── Arman Hossain, Sales Executive E00013  (no account)
│       ├── Rezaul Karim, Service Manager E00014, DHK  [service.manager]
│       │   ├── Habibur Rahman, Senior Service Engineer E00015  (no account, on purpose)
│       │   │   └── Sohel Rana, Service Engineer E00016  [service.engineer]
│       │   ├── Jahangir Alam, Service Engineer E00017  (no account)
│       │   ├── Masud Parvez, Service Engineer E00018  (no account)
│       │   └── Farzana Yasmin, Service Coordinator E00019  (no account)
│       ├── Anwar Hossain, Warehouse Manager E00020, DHK  [warehouse]
│       │   ├── Kamrul Islam, Storekeeper E00021  [store]
│       │   └── Delwar Hossain, Storekeeper E00022  (no account)
│       ├── Nasrin Sultana, Finance Manager E00023, DHK  [finance]  dotted: Xiuying Wu
│       │   ├── Ruma Begum, Accountant E00024  [accounts]
│       │   └── Jahid Hasan, Accounts Officer E00025  (no account)
│       ├── Arif Hossain, HR & Admin Manager E00026, DHK  [hr.head]
│       │   ├── Lima Khatun, HR Officer E00027  [hr.officer]
│       │   └── Sabbir Alam, Admin Officer E00028  (no account)
│       ├── Imran Kabir, IT Officer E00029, DHK  [it]
│       └── Mahbub Alam, Branch Manager E00030, CTG  [ctg.manager]
│           ├── Shirin Akter, Sales Executive E00031  [ctg.sales]  dotted: Tanvir Ahmed
│           ├── Habib Rahman, Sales Executive E00032  (no account)  dotted: Tanvir Ahmed
│           ├── Tania Sarker, Sales Executive E00033  (no account)  dotted: Tanvir Ahmed
│           └── Jamal Uddin, Sales Coordinator E00034  (no account)
└── Yilin Huang, Executive Assistant E00005, CN  (no account)
```

Dotted lines (the three Chittagong sales executives work with Tanvir Ahmed on sales matters; two Dhaka managers have a China head as their second line):

| Person | Line manager | Dotted-line manager |
|---|---|---|
| Tanvir Ahmed | Iftekhar Rahman | Haoran Lin |
| Nasrin Sultana | Iftekhar Rahman | Xiuying Wu |
| Shirin Akter, Habib Rahman, Tania Sarker | Mahbub Alam | Tanvir Ahmed |

## Rules the demo shows

- **Approval escalation.** Sohel Rana (`service.engineer`) reports to Habibur Rahman, who has no account on purpose: Sohel's leave, requisitions
  and claims go up to Habibur's manager, `service.manager`.
- **Notice instead of approval.** Holders of the Management level (`chairman`, `md`) give leave as a notice; nobody approves it.
- **Nobody approves, pays or settles their own request.** `finance` pays other people's claims; her own claim is paid by someone else (the Owner).
- **Administrator and Owner.** `admin` holds installation rights only and never sees pay, private HR data or messages. `shamsul` holds every
  permission and has no employee record, so personal pages (my payslips, my leave) are empty for him. Only an Owner gives or removes the Owner
  level; the last Owner can neither lose it nor be deactivated. `manage.py assign_owner --email <address>` gives it on the server.
- **Payroll** covers the Bangladesh offices only (27 salaries); the 7 China Head Office people are listed as skipped ("no salary").
- **Where someone works never gives access.** Branch and department access come only from the level and its scope.

## Seeded data by module (what the test-case documents expect)

| Module | Demo data |
|---|---|
| Leave | types Annual, Sick, Casual, Unpaid; Bangladesh public holidays for this and next year (the Eid dates are stand-ins); the workflow lists Management as notice-only. No applications |
| HR | document types, a default onboarding template, profile values for everyone |
| Attendance | General shift 09:00 to 18:00 (default), check-in areas at the Dhaka Office (Tejgaon) and the Chittagong Sales Office (Agrabad); none for China |
| Payroll | 7 components, the structure "Standard monthly", 27 salaries |
| Requisitions | Spare parts purchase, Demo machine for showroom, Training request |
| Tasks, Projects | 29 personal tasks; 3 projects (Gazipur factory installation, Chattogram showroom launch, Dealer training program) with 15 tasks |
| Forms | IT support request (approval), Service visit report |
| Finance | 6 categories, 7 department budgets, 4 numbered claims and one draft, 3 advances |
| Sales | 2 tax rates, 8 machines and services, 6 garment-factory customers, 2 vendors, 13 quotations, 3 invoices from quotations, 1 direct invoice and 1 draft |
| Announcements, Messaging, Documents, Calendar | 4 announcements, 5 conversations, 7 folders, 7 events |

Details and figures are in the test-case documents of each phase in this folder.
