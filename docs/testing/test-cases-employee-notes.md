# Test cases: employees without access, and notes about employees

PO decision 2026-12-21 08:52 (decision-register.md), items 1 and 3.

1. A person **without an active sign-in account** cannot be sent a request. HR fills in and uploads
   for them, and every missing item of such a person counts as "HR fills".
2. Every employee has **Notes**. HR with the right `hr.note.manage` and anyone **above** the person
   in the reporting line can read and add them. Each note keeps its author, job title and time and
   **cannot be edited or deleted**. The person never sees notes about themselves.

Accounts (ZOJE demo; no passwords here, see test-accounts.md):

| Account | Person | Level | Used for |
|---|---|---|---|
| `hr.head@zoje.test` | Head of HR & Admin | HR Manager | HR with `hr.note.manage` (organization) |
| `service.manager@zoje.test` | Service Manager | Department Head, Line Manager | Above Sohel Rana (his manager's manager); holds no HR note right |
| `md@zoje.test` | Mingyu Chen, Managing Director | Management | Above everybody in Bangladesh (reaches the notes through the reporting line, not an HR right) |
| `service.engineer@zoje.test` | Sohel Rana | Employee | The person the notes are about |
| `dhaka.sales@zoje.test` | Dhaka sales executive | Sales Executive | Not above Sohel, no HR right |
| `admin@zoje.test` | none | Administrator | Holds no business data right |

Habibur Rahman (Senior Service Engineer) has **no account** on purpose; use him for part A.

## Setup

- **Fresh demo database:** nothing to do (`seed_demo_company` gives `hr.note.manage` to HR Manager
  and HR Officer).
- **Existing database:** after `migrate` (as the migrator), run
  `cd backend && uv run python manage.py seed_demo_access_levels --prefix hr.note.`
  It adds only the missing grants. Restart the API.
- The HR module and its Profiles feature must be on.

## A. A person who cannot sign in

| # | As | Steps | Expected |
|---|---|---|---|
| A1 | `hr.head` | Open Habibur Rahman, tab **Personal** | The completion card lists what is missing, every item says **HR fills**. There is no "Request from employee" button. The note "This person cannot sign in, so HR fills in and uploads everything." is shown. |
| A2 | `hr.head` | Open Sohel Rana (has an account), tab **Personal** | The "Request from employee" button is there and there is no such note. |
| A3 | `hr.head` | Habibur's tab **Documents**, then **Add document** and upload a National ID copy | It is saved. Back on **Personal** the item has left the missing list. |
| A4 | `hr.head` | Phone (Android): open Habibur, tab **HR** | The same note and no request button. |
| A5 | `hr.head` | Onboarding tab of Habibur with a document task, if one is open | Instead of "Request from employee" the note appears; "Upload" still works. |
| A6 | API | `POST /api/v1/hr/employees/<Habibur id>/requests` with `{"fields": ["marital_status"]}` as `hr.head` | **400**, detail code `NO_ACCOUNT`, message "This person cannot sign in. Fill in or upload the items yourself." |
| A7 | `admin@zoje.test` (Administrator) then `hr.head` | Give Habibur an account (Access tab), reopen **Personal** | The request button and "Employee fills" for requested items return. Deactivate the account again: the note returns. |

## B. Notes

| # | As | Steps | Expected |
|---|---|---|---|
| B1 | `hr.head` | Open Sohel Rana, tab **Notes**. Write "Handled the customer visit well." and **Save note** | The note is listed first with the author's name and job title, the date and time and the text. Message "Note added". |
| B2 | `service.manager` | Open Sohel Rana: a **Notes** tab is there. It lists HR's note. Add "Good attitude, needs a laptop." | Listed above HR's note. Both show their own author. |
| B3 | `md` | Open Sohel Rana, tab **Notes** | Both notes are there, newest first. |
| B4 | `dhaka.sales` | Open Sohel Rana (if the directory shows him) | No **Notes** tab. In the API `GET /api/v1/hr/employees/<Sohel id>/notes` answers **404 not found**, and so does a POST. |
| B5 | `service.engineer` | Open own profile | No **Notes** tab. Other own pages (My HR record, history, documents) show none of the text. `GET .../notes` for own id answers 404. |
| B6 | `admin@zoje.test` | Open Sohel's page and call `GET .../notes` | No Notes tab; the API answers 404 for the notes. |
| B7 | `hr.head` | Look for Edit or Delete on a note; call `PUT`, `PATCH` or `DELETE` on `.../notes` | No such control. The API answers **405**. |
| B8 | `hr.head` | Save an empty note, then one with 2,001 characters | Empty: "Write a note first." (nothing sent). Too long: the box stops at 2,000 characters; the API answers 400. |
| B9 | `hr.head` | Add 11 notes | The list pages by 10 (web) with the page control; the phone shows **Load more**. |
| B10 | `hr.head` or `md` (Audit log page) | Look at the audit entries of the notes added above | "employee_note.create" with the actor and the time. The text of the note is **not** in the entry (only its length). |
| B11 | `hr.head` | Phone (Android): Sohel's profile, tab **Notes**, add a note | Same as B1; the note shows author, job title, date and time. |
| B12 | `service.manager` | Open Habibur Rahman (no account), tab **Notes** | Allowed (service.manager is above Habibur): the tab is there and notes can be added for a person without access. |
| B13 | `hr.head` | Open own profile | No Notes tab: nobody reads or writes notes about their own record, not even HR. |

| B14 | `shamsul` (Owner) | Open Sohel Rana, tab **Notes** | The Owner holds every permission, so the notes are there and can be added. |

## B2. Who can see a note: shared or only me

Each note is **Shared** (default: "Shared with HR and the people above <name>") or **Only me**.
A private note is listed for its author alone: not for HR, not for a superior, not for the Owner.
Existing notes are shared.

| # | As | Steps | Expected |
|---|---|---|---|
| V1 | `hr.head` | Sohel's **Notes** tab: the box shows two choices, "Shared..." selected. Save a note | It is listed with no label. |
| V2 | `hr.head` | Write another note, choose **Only me**, save | It is listed with a small **Only me** label. The choice is back on Shared for the next note. |
| V3 | `service.manager`, then `md`, then `shamsul` (Owner) | Open Sohel's **Notes** | Each sees V1's note and **not** V2's. |
| V4 | `service.manager` | Add a note with **Only me** | Listed for them with the label. `hr.head` and `md` do not see it. |
| V5 | `hr.head` | Phone (Android): Sohel, **Notes**; add one note shared and one **Only me** | Same as V1 and V2; the private one reads "Only me · <author> ..." under the text. |
| V6 | `service.engineer` (Sohel) | Open own profile | Still no Notes tab; `GET .../notes` answers 404 whatever the visibility. |
| V7 | API as `hr.head` | `POST .../notes` with `{"body": "x", "visibility": "public"}` | **400**. Without `visibility` the note is shared. |
| V8 | `md` (Audit log) | Look at the entry of V2 | "employee_note.create" records visibility "private"; the text is not in it. |

## C. Not changed

Requests still work for people who can sign in (see test-cases-hr-requests.md). A deactivated
employee's notes stay readable to the same people.
