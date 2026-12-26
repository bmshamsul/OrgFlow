# Performance reviews: implementation notes, assumptions and open questions

Source: the PO-accepted design for the `performance` module (this branch, `feature/orgflow-performance`). Backend only: web and
Android are not built. Test cases: `docs/testing/test-cases-performance.md`. Nothing here is a PO decision; each item is a working
assumption to confirm.

## What was built

* Optional module `performance` (requires People; Payroll optional). Features `performance.cycles` (cycles and reviews) and
  `performance.increments`. Migration `performance.0001`.
* HR creates a **review cycle** (name, period, due dates, optional sign-off step, scope all / chosen departments and offices, a
  competency list, the fixed 1-5 scale with labels). Opening it creates one **review** per included active employee.
* A review runs: self review, manager review, optional manager's-manager **sign-off**, HR **release**, employee **acknowledgement**.
  Drafts are saveable; every submitted step is one immutable row (`ReviewSubmission`, append-only for the runtime role, one per step).
* **Increment proposals** go through Payroll's existing pending `SalaryChange` (a second person with `payroll.salary.approve`).
  `payroll.interface` gained `propose_salary_increment` and `salary_change_statuses`; Payroll imports nothing of Performance.
* A daily periodic job `performance.send_reminders` (feature `performance.cycles`), notifications, audit, demo seed
  `seed_demo_performance`, ready-made access levels, import-linter contracts.

## API (all under `/api/v1/performance/`)

| Method and route | Access |
|---|---|
| `GET, POST cycles` | `performance.cycle.manage` |
| `GET, PATCH, DELETE cycles/{id}` | `performance.cycle.manage` |
| `POST cycles/{id}/open`, `/close`, `/release` | `performance.cycle.manage` |
| `GET reviewers` | `performance.cycle.manage` (people who may be chosen without being above the employee) |
| `GET reviews` (filters `status`, `cycle_id`, `needs_reviewer`) | view-all in scope or cycle manager (status only); others 403 |
| `GET reviews/mine`, `GET reviews/assigned` (`waiting=true`) | any signed-in person |
| `GET reviews/{id}` | the employee, a reviewer, view-all in scope, cycle manager (status only); everyone else 404 |
| `PUT reviews/{id}/steps/{self,manager,signoff,acknowledge}` | save a draft, only the person for that step |
| `POST reviews/{id}/steps/{step}` | submit the step (an empty body submits the saved draft) |
| `POST reviews/{id}/reviewer` | `performance.cycle.manage`: choose or replace the manager (and sign-off) |
| `POST reviews/{id}/release` | `performance.cycle.manage` |
| `GET, POST reviews/{id}/increments` | `performance.increment.propose` in scope, feature `performance.increments` |

## Permissions

| Key | Scope | Notes |
|---|---|---|
| `performance.cycle.manage` | organization only | not in the Administrator baseline |
| `performance.review.view_all` | scoped | reads submitted reviews of the people in reach; never one's own review early |
| `performance.review.conduct` | scoped (any scope counts) | see assumption 3 |
| `performance.increment.propose` | scoped, **sensitive** | only an Owner gives it |

## Assumptions to confirm

1. **Who is included.** Active employees **with an active account**. A person with no account cannot write a self review, so they are
   left out and listed in the open response (`skipped`, reason `NO_ACCOUNT`). Selecting departments includes their sub-departments.
2. **Reviewer chain.** The direct manager, and with the sign-off step the manager's manager. A manager who is inactive or **cannot sign
   in** is treated as no manager: HR is told ("Choose a reviewer for ...") and picks one. HR may choose someone above the employee in
   the reporting line, or someone who holds `performance.review.conduct`. A reviewer can be replaced until their step is submitted.
3. **`performance.review.conduct`.** Line managers review their reports through the reporting line and need no permission. The right
   exists so HR can name someone outside the line (for a person with no manager) and so the ready-made levels can list it. It is in
   Line Manager (reports), Department Head (department) and HR Manager (organization).
4. **Visibility.** The employee reads their own self review at any time and the manager's and sign-off's content only after release.
   Reviewers and view-all holders read everything submitted from the start (a draft is private to its author). A holder of
   `performance.cycle.manage` without view-all sees the status of every review (needed to chase and release) but never the content.
   A stranger, the Administrator included, gets 404.
5. **Submitted steps are final.** There is no "send back". A mistake is corrected by HR choosing to handle it outside the system or by a
   later version of the module (a `superseded` flag would be added then).
6. **Closing a cycle** blocks the self, manager and sign-off steps, release and reviewer changes. A released review can still be
   acknowledged.
7. **Reminders.** One reminder per step, to the person the step waits for, when it is due within two days or late. Cycles end when HR
   closes them; there is no automatic close.
8. **Sign-off.** A sign-off is a comment, not a rating. It may not be returned to the manager.
9. **Increment amounts.** Either a percentage of the basic salary in force (up to 100) or a new basic; it must raise the basic. The
   structure and the overrides stay as they are. The percent or amount is stored on the proposal (salary data: shown only to holders
   of `performance.increment.propose` over that employee, masked in audit). One open (pending or approved) proposal per review; after
   a rejection or withdrawal a new one may be made. Payroll alone notifies after a decision, and only the person who proposed.
10. **Increment proposers.** Nobody proposes for themselves (403). The proposer cannot approve their own proposal (Payroll's
    `SAME_PERSON`). HR Manager holds the right in the ready-made levels; the approver in the demo is the Owner.
11. **Notifications** name the cycle and the employee, never the ratings or comments (push carries real text). HR is told only when a
    review is complete, when a reviewer is needed, or when an employee does not agree. Agreeing tells nobody.
12. **No automatic profile changes.** Performance never touches the HR profile, its completion or payroll data directly.

## Left for later

* Web and Android screens, a printable review (print kind) and a cycle report in the reports hub.
* Goals tracked across cycles, 360 feedback, calibration and rating distributions.
* Run `manage.py seed_demo_access_levels --prefix performance.` on an existing demo database, then `seed_demo_performance`.
  The mobile role fixtures (`mobile/test-support/roleFixtures.json`) are generated from the demo levels and were not regenerated
  here (UI is out of scope for this task).
