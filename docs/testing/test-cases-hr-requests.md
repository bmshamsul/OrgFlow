# Test cases: HR requests for fields and documents, computed profile completion

PO decision 2026-12-20, item 4 (decision-register.md). HR can fill a profile or **request** fields
and documents from the employee. A profile is **complete** only when every required item is there:
required HR fields, required document types, requested items, and a salary when Payroll is on.
Completion is computed by the server; there is no button for it.

Accounts (ZOJE demo, no passwords here; see test-accounts.md):

| Account | Person | Level | Used for |
|---|---|---|---|
| `hr.head@zoje.test` | Head of HR & Admin | HR Manager | Asks, sees private items, cancels |
| `hr.officer@zoje.test` | HR Officer | HR Officer | Asks, but has no private rights |
| `service.engineer@zoje.test` | Sohel Rana | Employee | Receives the demo request, answers it |
| `dhaka.sales@zoje.test` | Dhaka sales executive | Sales Executive | Employee with nothing requested; out of reach checks |
| `admin@zoje.test` | none | Administrator | Holds no HR data right |

## Setup

- **Fresh demo database:** `seed_demo_company` (it runs `seed_demo_hr`). The seed makes **National
  ID copy** (private) and **Educational certificate** required, turns the "Complete your profile"
  onboarding task into an automatic one, and leaves **one open request** from `hr.head` to
  `service.engineer`: the emergency contact phone and the National ID copy.
- **Existing database** (the test server): run once, as the migrator, after `migrate`:
  `cd backend && uv run python manage.py hr_profile_defaults`. It prints what it changed
  (the two document types become required, "Educational certificate" is created when missing,
  the "Complete your profile" template task and open tasks become automatic). Run it again: it
  prints "Nothing to change". It creates no request; use case R1 to make one.
- HR, Documents and Onboarding features must be on. Payroll on for case C5.

## A. Completion (computed)

| # | As | Steps | Expected |
|---|---|---|---|
| C1 | `hr.head` | Open any person (for example `dhaka.sales`), tab **Personal** | Card "Profile completion" with a bar, a percentage and "N items missing". Each missing item says "HR fills" or "Employee fills" and its kind. National ID copy and Educational certificate are listed (required). |
| C2 | `hr.head` | Add a National ID copy and an Educational certificate for that person (tab **Documents**, Add document) | Both items leave the list; the percentage rises. The **Documents** tab no longer shows them as "Missing". |
| C3 | `hr.head` | Remove one of those documents | The item comes back as missing. |
| C4 | `hr.officer` | Open the same person | The National ID copy gap is **not named**; the card says "Plus 1 private item(s) you cannot see" and the count includes it. |
| C5 | `hr.head` | Payroll on: open a Bangladesh person with no salary (Pay tab shows none) | "Salary" is listed, "HR fills". Set a salary: it disappears. A China head-office person (no salary on the payroll) shows **no** Salary item. |
| C6 | `hr.head` | Payroll off (Modules) and reopen the profile | No Salary item at all. |
| C7 | `hr.head` | HR settings > Document types > edit a type, switch **Required of every employee** off | Everyone's completion no longer asks for it. Switch it on again to restore. |

## B. Requests: HR side

| # | As | Steps | Expected |
|---|---|---|---|
| R1 | `hr.head` | Open `dhaka.sales`, Personal tab, **Request from employee**. Tick **Emergency contact phone** (a field) and **National ID copy**, write a note, **Send request** | "Request sent." The card lists the open request with both items "Waiting" and the note. The two items are marked "Requested". |
| R2 | `hr.head` | Open the dialog again | The two requested items are greyed out ("already requested"); missing required items are ticked by default. |
| R3 | `hr.head` | Send with nothing ticked | "Choose at least one field or document." Nothing is sent. |
| R4 | `hr.head` | Ask for a field that already has a value (API or another tab) | Refused ("already filled in"). |
| R5 | `hr.head` | On an open request press **Cancel request**, confirm | Request closes as cancelled; the employee's list no longer shows it (case E7). |
| R6 | `hr.officer` | Open the dialog | The private National ID copy type is **not** offered; sending it by API is refused. A non-private item can be requested. |
| R7 | `dhaka.sales` | Open the HR record of another person | Not found / no request button (no `hr.profile.update`). |
| R8 | `admin@zoje.test` | Open any profile's Personal tab | No HR card (no HR permission). `GET /api/v1/hr/employees/<id>/requests` answers 403. |
| R9 | `hr.head` | Look at the audit log | Entries `profile_request.create`, `.close`, `.cancel`; the note is masked, no personal values. |

## C. Requests: the employee's side

Use the demo request for `service.engineer` (or R1 for `dhaka.sales`).

| # | As | Steps | Expected |
|---|---|---|---|
| E1 | `service.engineer` | Sign in, look at Home | **My to-dos** has "Complete your profile (2)" linking to the Requests tab. A bell notice "HR asked you to complete your profile" opens the same tab (`/my-hr?tab=requests`). |
| E2 | `service.engineer` | Open My profile | Banner "HR asked you to complete 2 items" with "See what to do"; the tab is named **Requests (2)**. |
| E3 | `service.engineer` | Requests tab: type the emergency contact phone, **Save** | "Saved."; the tab count drops to 1. The field is editable here even when the employee may not normally change it. |
| E4 | `service.engineer` | **Upload National ID copy**, choose a PDF, Save | "Document uploaded."; the request closes by itself. "Your profile is complete" appears only when nothing at all is missing; the required Educational certificate is also needed, so HR adds it first (case C2). |
| E5 | `hr.head` | After E4 | The requester gets a notice "Profile request completed". The request moved to "Earlier requests" as **Completed**. The document is on the person's Documents tab and downloads. |
| E6 | `service.engineer` | Try to change a field that was **not** requested and is not editable (for example National ID number) | Not offered. By API: refused. |
| E7 | `service.engineer` | After HR cancelled (R5) | No banner, no Requests items; uploading to `hr.request_document` is refused (403). |
| E8 | `dhaka.sales` | Open the Requests tab with nothing requested | "HR has not asked you for anything right now." Home shows no profile to-do. |
| E9 | `dhaka.sales` | Upload a document of a type nobody requested (API) | Refused (400 "HR has not asked you for this document"). |

## D. Onboarding: the automatic profile task

| # | As | Steps | Expected |
|---|---|---|---|
| T1 | `hr.head` | Add a new employee (People > Add) with the default template | The new person's onboarding has "Complete your profile" with **no done button** and the line "Done automatically when the profile is complete". |
| T2 | `hr.head` | Fill/upload everything missing for that person | The task shows Done by itself (nobody listed as who did it). |
| T3 | `hr.head` | Make a document type required (C7) while the checklist is still running, reopen the Onboarding tab | The task is open again. A finished checklist is not reopened. |
| T4 | any | `PATCH /api/v1/hr/onboarding/tasks/<id>` with `{"done": true}` on that task | 400 (PROFILE_TASK). A note can still be saved. |
| T5 | `hr.head` | HR settings > Onboarding templates: edit a task assigned to "The employee" | A switch "Done automatically when the profile is complete" is offered only for that assignee; saving keeps it. On Android the template editor keeps it too. |

## E. Android

| # | As | Steps | Expected |
|---|---|---|---|
| A1 | `service.engineer` | Home | "Complete your profile (2)" row. Me > My HR record shows the banner and the tab **Requests (2)**. |
| A2 | `service.engineer` | Requests tab: fill the field, Save; **Upload National ID copy** (system file chooser), Save | Same results as E3 and E4. |
| A3 | `hr.head` | People > person > **HR** tab | Completion card with percentage and list; **Request from employee** opens a sheet with the checklist; sending shows "Request sent."; open requests listed with **Cancel request**. |
| A4 | `hr.officer` | Same screen | No private document type in the sheet. |
| A5 | `hr.head` | HR documents > Document types > a type | Switch "Required of every employee". |

## F. Checks without a screen

- `GET /api/v1/hr/me/requests` lists only the caller's own open requests.
- `POST /api/v1/hr/me/documents` without an open request for that type: 400/403; with a file of
  another person: refused.
- Another employee's request id in `…/requests/<id>/cancel` under the wrong person: 404.
- `manage.py hr_profile_defaults` twice: second run prints "Nothing to change".
