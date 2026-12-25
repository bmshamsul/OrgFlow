# Test cases: Performance reviews (backend)

Sections A to H are written against the API (for example with the OpenAPI client or `curl`). Section I repeats the main cases on the
web screens; there are no Android screens yet. Accounts are the ZOJE demo accounts (`@zoje.test`, see `test-accounts.md`). The module `performance` starts **off**: sign in as
`admin` or `owner` and switch it on in Administration > Modules. Paths are under `/api/v1/performance/`.

## Setup on an existing database (once)

1. Migrate as the migrator role: `performance.0001`. The new permissions are registered on migrate.
2. `manage.py seed_demo_access_levels --prefix performance.` gives HR Manager `cycle.manage`, `review.view_all`, `review.conduct` and
   `increment.propose`; HR Officer `cycle.manage` and `review.view_all`; Line Manager and Department Head `review.conduct`.
3. `manage.py seed_demo_performance` adds the closed cycle "Annual review 2025" (acknowledged reviews) and the open cycle "Mid-year
   review 2026" with reviews at every step and one person waiting for a reviewer. Skip it to run the cases from a clean start.
4. Payroll must be on, with salaries (the demo has them for the Bangladesh offices), for section G.

| Who | Email | Rights in this document |
|---|---|---|
| HR manager | `hr.head` | manages cycles, sees every review, may be chosen as reviewer, proposes increments |
| HR officer | `hr.officer` | manages cycles, sees every review; cannot propose increments |
| Owner | `owner` | everything, approves salary changes (`payroll.salary.approve`) |
| Department head | `service.manager` | reviews his reports through the reporting line |
| Employee | `service.engineer` | own review only |
| Employee | `store` | own review only (his manager is `warehouse`) |
| Administrator | `admin` | nothing in Performance (business data) |

## A. Cycles

| # | Account | Steps | Expected |
|---|---|---|---|
| A1 | `store` | `POST cycles` with a valid body | 403 |
| A2 | `admin` | `GET cycles` | 403 |
| A3 | `hr.officer` | `POST cycles` with name, period, `self_due`, `manager_due` | 201; status `draft`, scope `all`, five default competencies, a scale of 1 to 5 with labels |
| A4 | `hr.officer` | `POST cycles` with `period_end` before `period_start`, then with `manager_due` before `self_due`, then `skip_level` true with no `signoff_due`, then `scope` "selected" with no department or office, then duplicate competency names | each is 400 with the field named |
| A5 | `hr.officer` | `PATCH cycles/<id>` renaming it and replacing the competencies | 200; the list is replaced |
| A6 | `hr.officer` | `POST cycles/<id>/open` with the `self_due` in the past | 400 `PAST`; nothing created |
| A7 | `hr.officer` | Move `self_due` to the future, open | 200; `created` equals the active people with an account; `skipped` lists the rest with `NO_ACCOUNT` |
| A8 | `hr.officer` | Open the same cycle again | 409 |
| A9 | `hr.officer` | `PATCH` the name of the open cycle, then only `manager_due` | the name is 400 `LOCKED`; the due date is 200 |
| A10 | `hr.officer` | `DELETE` the open cycle; delete a different draft cycle | open: 409; draft: 204 |
| A11 | `hr.officer` | Make a cycle with `scope` "selected" and the Sales department | only Sales people (and sub-departments) get a review |

## B. Reviewers

| # | Account | Steps | Expected |
|---|---|---|---|
| B1 | `hr.head` | `GET reviews?needs_reviewer=true` | people with no line manager, or whose manager cannot sign in (for example `service.engineer`, whose manager has no account), are listed |
| B2 | `hr.head` | `POST reviews/<id>/reviewer` with an employee who is not above the person and holds no review right | 400 `NOT_ALLOWED` |
| B3 | `hr.head` | The same with someone above the person in the reporting line (`service.manager` for `service.engineer`) | 200; `service.manager` is told "Please review ..." once the review waits for the manager |
| B4 | `hr.head` | Choose the person themselves, then someone with no account | 400 each |
| B5 | `hr.head` | Choose a reviewer after the manager step is submitted | 409 |
| B6 | `store` | `POST reviews/<id>/reviewer` | 403 |
| B7 | `hr.head` | With a sign-off cycle: `POST` `signoff_id` for a cycle without the step | 400 |

## C. A review from start to finish

Use a cycle opened in A7 and the reviews of `store` (manager `warehouse`).

| # | Account | Steps | Expected |
|---|---|---|---|
| C1 | `warehouse` | `POST reviews/<store's>/steps/manager` before the self review | 409 |
| C2 | `store` | `GET reviews/mine` | one review, status `self_review`, waiting on the employee |
| C3 | `store` | `PUT reviews/<id>/steps/self` with two of the five ratings and a goal; `GET reviews/<id>` | 200; `drafts.self` holds what was saved; nobody else sees it |
| C4 | `store` | `POST` the step with an empty body | 400 (every competency must be rated) |
| C5 | `store` | Complete the draft; `POST` with an empty body | 200; status `manager_review`; the draft is gone |
| C6 | `store` | `POST` the self step again | 409 |
| C7 | `warehouse` | Notifications | "Store ... has finished the self review" (and nobody else) |
| C8 | `warehouse` | `GET reviews/assigned?waiting=true` | the review is listed |
| C9 | `warehouse` | `POST` the manager step with all ratings but no `overall_rating`, then with it | 400 `REQUIRED`; then 200, status `ready` |
| C10 | `hr.head` | Notifications | "The review of ... is complete" |
| C11 | `store` | `GET reviews/<id>` | only the self review is in `submissions` (the manager's ratings and comments are hidden) |
| C12 | `store` | `POST` the acknowledge step before release | 409 |
| C13 | `hr.officer` | `POST reviews/<id>/release` | 200; status `released` |
| C14 | `store` | Notifications; `GET reviews/<id>` | "Your review ... is ready"; now the manager's submission is visible |
| C15 | `warehouse` | `POST` the acknowledge step | 403 |
| C16 | `store` | `POST` acknowledge with `agree` missing, then `agree: false` with a comment | 400; then 200, status `acknowledged`; `hr.officer` and `hr.head` are told the person did not agree |
| C17 | `store` | `POST` acknowledge again | 409 |
| C18 | `hr.head` | `POST cycles/<id>/release` | `released` counts the complete reviews; a second call returns 0 |

## D. Sign-off step

| # | Account | Steps | Expected |
|---|---|---|---|
| D1 | `hr.officer` | Make and open a cycle with `skip_level` true and a `signoff_due` | reviews of people with two managers carry a sign-off person (the manager's manager) |
| D2 | the manager | Submit the manager step | status `signoff`; the manager's manager is told |
| D3 | the manager | Submit the sign-off step | 403 |
| D4 | the manager's manager | Submit `comments` on the sign-off step | 200; status `ready` |
| D5 | a person whose manager has no manager | complete the manager step | status `ready` at once (no sign-off for this person) |

## E. Privacy

| # | Account | Steps | Expected |
|---|---|---|---|
| E1 | `store` | `GET reviews/<another person's>` | 404 |
| E2 | `service.manager` | `GET reviews/<a review of someone outside his line>` | 404 |
| E3 | `admin` | `GET reviews/<any>`, `GET reviews/mine`, `GET reviews` | 404; empty list; 403 |
| E4 | `store` | `GET reviews` | 403 |
| E5 | `hr.officer` | `GET reviews/<any>` | 200 with every submitted step, no drafts |
| E6 | a holder of `performance.cycle.manage` only (create a level with just that right) | `GET reviews/<any>` | status and people only: `content_visible` false, `submissions` empty |
| E7 | a holder of view-all with `branch` scope (Chittagong) | `GET reviews` | only Chittagong people (and never their own review in this list) |
| E8 | `hr.head` | His own review before release: `GET reviews/<his own>` | his own self review only; the manager's content stays hidden |
| E9 | `hr.head` | `PUT` a draft of someone else's step | 403 or 404, nothing saved |

## F. Closing and reminders

| # | Account | Steps | Expected |
|---|---|---|---|
| F1 | `hr.officer` | `POST cycles/<id>/close` | 200; status `closed` |
| F2 | an employee with an unsent self review | submit it | 409 "This review cycle is closed." |
| F3 | an employee whose review was released | acknowledge | 200 (still allowed) |
| F4 | `hr.officer` | Release a complete review of the closed cycle | 409 |
| F5 | (worker) | Two days before a due date run `manage.py jobs_worker --once` | the person a step waits for gets one "A review is due soon" notification; running again sends none; after the date, "overdue" is sent once for the next step |
| F6 | `admin` | Switch Performance off | every route above answers 403; queued reminder jobs are skipped with `MODULE_DISABLED` |
| F7 | `admin` | Switch only the feature `performance.cycles` off | cycles and reviews answer 403 |

## G. Salary increments (Payroll must be on)

Use a complete review of a Bangladesh employee with a salary, for example `service.engineer`.

| # | Account | Steps | Expected |
|---|---|---|---|
| G1 | `hr.officer` | `POST reviews/<id>/increments` | 403 (no `performance.increment.propose`) |
| G2 | `hr.head` | The same on a review that is not complete | 409 |
| G3 | `hr.head` | `POST` with `percent` 10, `effective_from` after the salary in force, a reason | 202; one proposal with status `pending` |
| G4 | `hr.head` | Payroll > salary changes (`GET payroll/salary-changes`) | one pending change for the person; the basic is 10% above the salary in force; the structure and overrides are the same |
| G5 | `hr.head` | The salary history of the person | unchanged |
| G6 | `hr.head` | Propose again | 409 (a proposal is waiting) |
| G7 | `hr.head` | `POST` with both `percent` and `new_basic`; `percent` 0; `percent` 101; a `new_basic` below the current basic | 400 each |
| G8 | `hr.head` | Propose for his own review | 403 |
| G9 | `hr.head` | Approve the change in Payroll | 409 (the person who asked cannot approve) |
| G10 | `owner` | Notifications; approve the change | the Owner was told before; after approval the salary history shows the new basic from the start date |
| G11 | `hr.head` | Notifications; `GET reviews/<id>/increments` | only `hr.head` is told "Salary change approved"; the proposal shows `approved` |
| G12 | `owner` | Reject another change (with a note) | `hr.head` is told; the proposal shows `rejected`; a new proposal is accepted |
| G13 | `hr.head` | Audit log (as Owner) | `increment.propose` is a security entry naming the employee and review; no percentage or amount |
| G14 | `admin` | Switch the feature `performance.increments` off | the proposal route answers 403; reviews still open |
| G15 | `admin` | Switch Payroll off | a proposal is refused (403) and nothing is saved |
| G16 | `hr.head` | An employee with no salary recorded | 400 `NO_SALARY` |

## H. Checks that need no account

| # | Check | Expected |
|---|---|---|
| H1 | `cd backend && uv run lint-imports` | all contracts kept, including "Performance never imports HR, Attendance, ..." and "No other module imports Performance" |
| H2 | the permission catalogue | lists the four rights with labels and descriptions; `performance.increment.propose` is sensitive |
| H3 | `GET /api/v1/permissions` as `admin` | the Administrator baseline holds none of the four |
| H4 | the profile completion of an employee (`hr/employees/<id>/profile`) | unchanged by Performance |
| H5 | `manage.py seed_demo_performance` twice | the second run changes nothing |

## I. Web screens

Sign in on the web. The module must be on (Administration > Modules, `performance`, features "Review cycles and reviews" and
"Increment proposals"). Menu group **Performance**: *My reviews* (everyone linked to an employee), *Team reviews* (holders of
`performance.review.conduct` or `performance.review.view_all`), *Review cycles* (`performance.cycle.manage`). Every table is the
shared table; every action that cannot be undone asks first.

| # | Account | Steps | Expected |
|---|---|---|---|
| I1 | `admin` | Open the menu; open `/performance` by typing the address | No Performance group; "No access" or "Page not found" (no data right) |
| I2 | `admin` | Switch Performance off, then sign in as `hr.officer` | No Performance group at all; `/performance` answers "Page not found" |
| I3 | `hr.officer` | Performance > Review cycles > New cycle; press Save with nothing filled | "Enter a name." is shown and focus moves to it; nothing is saved |
| I4 | `hr.officer` | Fill the name, period and two due dates (future); five competencies are listed; remove one, add one, move one up; Save | "The cycle was saved."; the cycle page shows status Draft and the competency names in the order set |
| I5 | `hr.officer` | Edit the cycle, choose "Chosen departments and offices" and tick none; Save | "Choose at least one department or office." |
| I6 | `hr.officer` | Press "Open cycle" | A confirmation dialog explains a review is created for every included person; Cancel changes nothing |
| I7 | `hr.officer` | Confirm | A message says how many reviews were created and, if any, how many people were left out (no account); the progress table lists every person with "Waiting for the self review" |
| I8 | `hr.head` | Review cycles > the open cycle; in the progress table filter "Only people who need a reviewer" | People with no manager, or whose manager cannot sign in, are listed with "No manager" |
| I9 | `hr.head` | Press "Choose a reviewer" for one of them, Save with nothing chosen, then choose `service.manager` and Save | First: "Choose a reviewer"; then "The reviewer was saved." and the row shows the manager |
| I10 | `store` | Performance > My reviews | One review of the open cycle, status "Waiting for the self review", due date, "Open review" |
| I11 | `store` | Open the review; press "Submit self review" with nothing rated | "Give Job knowledge a rating from 1 to 5." (the first competency without a rating); nothing is sent |
| I12 | `store` | Rate two competencies, write goals, press "Save draft"; reload the page | "Draft saved."; after the reload the ratings and goals are still there |
| I13 | `store` | Rate all five (radio buttons 1 to 5, each named with its label), write comments, press "Submit self review" | A dialog says it cannot be changed afterwards; Cancel keeps the form |
| I14 | `store` | Confirm | "Submitted."; the form is gone, the self review shows read-only with its ratings; a note says the manager's review is shared after release |
| I15 | `warehouse` | Performance > Team reviews | The review of `store` is listed as "Waiting for the manager" |
| I16 | `warehouse` | Open it | The self review of `store` is shown read-only above the manager form |
| I17 | `warehouse` | Rate all competencies, leave the overall rating empty, Submit | "Give an overall rating from 1 to 5." |
| I18 | `warehouse` | Give the overall rating, Submit, confirm | "Submitted."; status "Complete, waiting for release"; the form is gone |
| I19 | `store` | Open the review again | Still no manager content; the status reads "Complete, waiting for release" |
| I20 | `hr.officer` | Open the review from the cycle page | Both submitted steps are readable; no form; "Release to the employee" is offered; press it and confirm: "The review was released." |
| I21 | `store` | Open the review | The manager's ratings and comments are now shown; an acknowledgement form appears |
| I22 | `store` | Press "Submit acknowledgement" without choosing | "Say whether you agree." |
| I23 | `store` | Choose "I do not agree with this review", add a comment, submit and confirm | "Submitted."; the review is read-only with status "Acknowledged"; `hr.officer` and `hr.head` are told |
| I24 | a holder of `performance.cycle.manage` only (no view-all) | Open any review of the cycle | The status is shown with "You can see the status of this review, not what was written in it."; no ratings or comments |
| I25 | `store` | Type the address of another person's review | "Page not found" |
| I26 | `hr.head` | Open a complete review of a Bangladesh employee with a salary (Payroll on) | A "Salary increment" card appears; the page of `hr.officer` has none |
| I27 | `hr.head` | Enter a percent of 150 and submit; then 8 with a start date and a reason | "The percent must be between 0 and 100."; then "The increment was proposed and waits for approval in Payroll." and the proposals table shows it "Waiting for approval" |
| I28 | `owner` | Approve the salary change in Payroll; `hr.head` opens the review again | The proposal shows "Approved" |
| I29 | `hr.officer` | Open the cycle; "Release all complete reviews", confirm | A message says how many were released |
| I30 | `hr.officer` | "Close cycle", confirm | Status Closed; Edit and the reviewer buttons are gone; an employee can still acknowledge a released review |
| I31 | any | Use only the keyboard on the review page and the cycle form | Every control is reachable; ratings change with the arrow keys; errors are announced; no axe violation (the journeys in `web/e2e/performance.spec.ts` check this) |

Automated: `cd web && pnpm exec vitest run src/performance.test.tsx` and, from the repository root,
`E2E_WEB_PORT=4273 E2E_BROWSER=chromium scripts/e2e-web.sh --grep performance` (the script seeds `perfhr@example.invalid` and the
reviewer right of `manager@example.invalid`; the journey switches the module on).
