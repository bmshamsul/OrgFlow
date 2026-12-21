# Phase 5 Implementation Plan: Finance

Status: WORKING PLAN (written by Kiro, 2026-12-16). Branch `feature/orgflow-phase5-finance`, stacked on
`feature/orgflow-phase4-work`. Nothing merges into `main` without the PO's approval. Items marked **OPEN** are not
decided by the PO; the working assumption stays reversible. This document covers the backend. The web and Android
parts are separate work (the notification links and routes they must serve are listed in section 9).

## 1. Scope (feature-catalogue.md FIN-01 to FIN-11, RPT-05; BR-70 to BR-72, BR-90 to BR-99)
One optional module, `finance` (`available`, requires `people`, optional none). Finance is tracking, not accounting
(BR-70): no ledger, no chart of accounts, no tax, no currency conversion.

| Features (`finance.<key>`) | Catalogue items | Depends on |
|---|---|---|
| `expenses` | FIN-01 to FIN-06 (categories, attachments, claims, approvals, history) | none |
| `reimbursements` | FIN-11 | `finance.expenses` |
| `budgets` | FIN-07 to FIN-09 | `finance.expenses` (budgets count approved claims) |
| `advances` | FIN-10 | none (netting against a claim needs `finance.expenses`) |
| `reports` | RPT-05 | none (each report shows what exists) |

Consumes: `approvals` (subject types `finance.expense_claim`, `finance.advance`), `files` (purpose `finance.receipt`),
`notifications`, `jobs`, `audit`. **Payroll never imports Finance and Finance never imports Payroll** (DR-31): two
import-linter contracts, a manifest test, a test that no table points across, and a test that an advance leaves a payroll
run unchanged. Out of scope: automatic payroll deduction, multi-currency, recurring expenses, per diem rates, mileage,
bank file export, accounting export, partial payments of a claim, iOS.

## 2. Expense claims
- **Categories** (`finance.category.manage`, organization only): name, code (upper case, unique), active,
  `requires_receipt_above` (an item above this amount needs a receipt; 0 means always; empty means never), and an
  informational daily and monthly limit. A used category is made inactive, never deleted.
- **Claim**: a draft only its claimant sees. Items (at most 50): date (not in the future), category (active), description,
  amount (two decimals, above zero), optional budget link, optional receipt. Total = sum of items. Currency = the
  organization currency at submit (submitting without one fails with `NO_CURRENCY`).
- **Number** `EXP-YYYY-NNNNN` is given **at submit** (a draft has none), sequential per organization year (the year of
  the organization's time zone), gap-free under an advisory lock and a counter row. Advances use their own counter
  (`ADV-YYYY-NNNNN`).
- **Department and branch** of the claimant are stored at submit; reports and budgets use that snapshot, scopes use the
  claimant's current placement.
- **Receipts**: a file of purpose `finance.receipt`, uploaded first, linked to an **item** (owner type
  `finance.expense_item`) while the claim is a draft. The file follows the claim (BR-91): the claimant, holders of
  `finance.expense.view` or `finance.reimbursement.manage` reaching the claimant, and the people asked to decide may
  read it. Replacing or clearing a receipt retires the old file. Applying again after a rejection copies the items but not
  the receipts (the claimant attaches them again).
- **Approval** (subject `finance.expense_claim`): the engine's chain of command, escalation and superiors apply as for
  leave. Default workflow "Expense claim approval": level 1 the line manager; level 2 the department head, named
  **"Department head (large claims)"**.
  - **Amount threshold (assumption, OPEN)**: Finance settings hold `large_claim_threshold`. At submit the claim keeps
    level 2 only when its total is **above** that amount, and not when the claimant's line manager already is the head of
    the department. Without a threshold no claim goes to the head. This uses a new optional handler hook
    `adjust_levels(subject_id, levels)` that the engine calls at submit; it renumbers the remaining levels in the request's
    snapshot. The level is recognized by its name, so an administrator who renames it makes it apply to every claim, and
    one who removes it ends the threshold (both are visible in Administration > Approval workflows).
  - Nobody is booked as a notice (the handler has no `on_notice`): money is always asked for. A claimant with nobody above
    them (the first employee, the Chairman) is **blocked** until a workflow manager names an approver, as BR-64 says; the
    claimant may withdraw. **OPEN**: whether top management should give notice.
  - Approvers named by person or access level need `finance.expense.approve` (`approve_permission`).
- **Withdraw**: the claimant cancels a draft or a waiting claim. **Apply again** after a rejection (BR-65): a new draft
  linked to the old claim, sent at once with `submit: true`, once per rejection.
- **Over budget (DR-38)**: at submit and again at approval the claim is checked against the active budgets of the
  claimant's department (section 3). A line that the claim would take over its allocation is flagged on the claim
  (`over_budget`, `budget_warnings`), shown to the approver, listed with a filter and counted in the reports. It **never
  blocks** submitting, approving or paying. Only while `finance.budgets` is on.
- **Limits** (informational): items that take a category past its daily or monthly limit for this person show as
  `limit_warnings` on the claim; they never block.
- Statuses: `draft`, `submitted`, `approved`, `rejected`, `cancelled`, `reimbursed`. History is kept per claim.

## 3. Budgets
- **Budget**: name (unique per department), one department, owner (an employee; the department head when empty), period
  (`start_date` and `end_date`, or `year` with an optional month range, at most three years), currency, status `draft`,
  `active`, `closed`. Lines: one per expense category, or **overall** (no category). Budgets are never deleted; close them.
- **Utilization is computed, never stored.** *Spent* = items of approved and reimbursed claims; *committed* = items of
  claims waiting for approval. An item counts when its claim's department **is the budget's department** (not its
  sub-departments, **OPEN**) and its date is inside the period. A category line counts items of that category, the overall
  line counts every item. The budget's total allocation is the overall line when there is one, otherwise the sum of its
  category lines (then only items of those categories count). Rejected, cancelled and draft claims never count.
- States: `ok`, `warning` (80% or more spent), `over` (100% or more). The "budget link" on an item is informational
  (what the claimant had in mind); it does not change what counts.
- **Revisions**: changing an allocation, adding or removing a line writes an append-only `BudgetRevision` (before, after,
  reason, who). A reason is required once the budget is not a draft. A closed budget cannot change; an active budget keeps
  at least one line; its period is fixed once it leaves draft.
- **Thresholds**: the periodic job `finance.budget_thresholds` (hourly, feature `finance.budgets`) tells the budget owner
  once when a line of an active budget reaches 80% and once at 100% of its allocation **spent** (waiting claims do not
  alert). It remembers each crossing (`BudgetAlert`) and forgets it when the line falls below the threshold again (for
  example after a revision), so a later crossing is reported again. Nobody to tell (no owner, no head with an account) means
  it tries again next run.
- Scope: budgets belong to departments, so a scope reaches them through its **departments** only. Branch and team scopes
  reach none (the demo gives `budget.view` to the Department Head and the Finance Officer only).

## 4. Reimbursement
- An approved claim is payable. `POST /finance/reimbursements` pays one or more claims in one payment (cash, bank or
  mobile, date not in the future, reference, note); every claim in it becomes `reimbursed`. There are no partial payments.
- **No double payment**: the claim must be `approved` (409 otherwise), and a unique constraint on the payment line backs it.
- **Nobody pays their own claim** (403); one own claim spoils a whole batch (nothing is paid). Out-of-scope claims are
  "not found". The payers (holders of `finance.reimbursement.manage` reaching the claimant) are told when a claim is
  approved and the claimant when it is paid. Payments and their lines are append-only for the runtime role.
- The payment history shows only the lines of claims the caller reaches (a payment partly out of reach shows `partial` and
  the total of the visible lines).

## 5. Advances
- The employee asks (purpose, amount, the date by which it is settled; at once to approval, no draft). Subject
  `finance.advance`: default workflow one level, the line manager. `ADV-YYYY-NNNNN`. Statuses: `requested`, `approved`,
  `rejected`, `paid`, `partly_repaid`, `settled`, `cancelled`. The employee may withdraw until it is paid; apply again after
  a rejection (BR-65).
- **Pay** (`finance.advance.manage`): an approved advance is paid with date, method and reference; nobody pays or
  settles their own advance. Holders of both `finance.advance.manage` and `finance.advance.view` reaching the employee are
  told when one is approved.
- **Repayments** (append-only): date, amount (not above what is outstanding), method cash/bank/mobile, note. The balance is
  the amount less the repayments; `settled` at zero. A wrong repayment cannot be edited (**OPEN**: a reversal entry).
- **Netting** (`POST /advances/{id}/settle {claim_id}`): an approved, unpaid claim of the **same person** is settled
  against the advance: the smaller of what is outstanding and what is still to be paid for the claim moves from the payout
  to the advance (a `claim` repayment, and `claim.netted_amount`). A claim covered in full is reimbursed at once with a
  settlement entry of zero (nothing paid out); otherwise it stays payable for the rest. One claim may be covered by several
  advances.
- **Reminders**: the periodic job `finance.remind_advances` (every six hours, feature `finance.advances`) tells the
  employee when an advance is past its settlement date with money outstanding: a week apart, four at most.
- **DR-31 working assumption**: no automatic payroll deduction; Payroll does not know advances exist.

## 6. Reports (RPT-05; `finance.report.view`, scoped)
All formula-safe CSV (`csv_cell`), cell text from free input is neutralized.
| Report | Endpoint | Notes |
|---|---|---|
| Expenses | `reports/expenses` | group by category, department, branch, employee or month; basis `approved` (approved and paid, default) or `all` (also waiting); period up to two years; counts items, claims and over-budget claims |
| Unpaid claims | `reports/unpaid` | approved, not reimbursed; the amount still to pay (after advances) and days waiting |
| Budget against actual | `reports/budgets` | per budget (lines, spent, committed, remaining, percent, state) and totals per department; by department scope |
| Advances outstanding | `reports/advances` | paid and not settled; outstanding, days overdue; `overdue=true` filter |
| Export | `reports/export?report=...` | the same filters as the report |

## 7. Permissions (none in the Administrator baseline; none sensitive)
| Code | Scope | What it allows |
|---|---|---|
| `finance.expense.create` | own | make, change, send, withdraw one's own claims; upload receipts |
| `finance.expense.view` | scoped | view claims of people in scope (never drafts) |
| `finance.expense.approve` | scoped | be named an approver of claims and advances by person or access level |
| `finance.category.manage` | **organization only** | categories and Finance settings (the large-claim amount) |
| `finance.reimbursement.manage` | scoped | the payable list, pay claims, the payment history |
| `finance.budget.view` | scoped (departments) | view budgets |
| `finance.budget.manage` | scoped (departments) | create budgets, change them, revise allocations |
| `finance.advance.create` | own | ask for, withdraw and apply again for one's own advances |
| `finance.advance.view` | scoped | view advances of people in scope |
| `finance.advance.manage` | scoped | pay advances, record repayments, settle against claims |
| `finance.report.view` | scoped | the reports |

`finance.expense.manage` from the request is **not created**: it had no function that `category.manage`, `view` and
`reimbursement.manage` do not already cover. Money here is business data, not pay data, so nothing is sensitive; the
Administrator holds none of it (authorization-model.md 6a). Opening a record takes its view permission: a payer needs
`finance.expense.view` (or uses the payable list, which returns full claims) and `finance.advance.view` to open an advance.

## 8. API (`/api/v1/finance/...`, 43 operations)
Categories and settings: `GET|POST categories`, `GET|PATCH|DELETE categories/{id}`, `GET|PATCH settings`.
My claims: `GET|POST expenses/me`, `GET|PATCH|DELETE expenses/me/{id}`, `POST expenses/me/{id}/submit|cancel|resubmit`.
Claims in scope: `GET expenses` (filters status, employee, department, branch, over_budget, q), `GET expenses/{id}`.
Reimbursements: `GET reimbursements/payable`, `GET|POST reimbursements`, `GET reimbursements/{id}`.
Budgets: `GET|POST budgets`, `GET|PATCH budgets/{id}`, `POST budgets/{id}/lines`, `PATCH|DELETE budgets/{id}/lines/{line}`.
My advances: `GET|POST advances/me`, `GET advances/me/{id}`, `POST advances/me/{id}/cancel|resubmit`.
Advances in scope: `GET advances`, `GET advances/{id}`, `POST advances/{id}/pay|repayments|settle`.
Reports: `GET reports/expenses|unpaid|budgets|advances|export`.
Money is a string with two decimals. Errors follow the standard shape; field errors of items are `items.<n>.<field>`
(codes `RECEIPT_REQUIRED`, `RECEIPT_INVALID`, `INACTIVE`, `TOO_MANY`); others: `NO_CURRENCY`, `NO_EMPLOYEE`, `TOO_MUCH`,
`UNCHANGED`.

## 9. What the clients must serve (links the backend puts in notifications)
`/finance/expenses/{id}` (claim approved or paid, own), `/finance/reimbursements` (payers: waiting claims),
`/finance/advances/{id}` (advance approved, paid, overdue), `/finance/budgets/{id}` (budget at a threshold; empty link when the
owner may not open it), `/approvals/{id}` (the engine). Notification kinds: `finance.claim_to_pay`, `finance.claim_paid`,
`finance.advance_to_pay`, `finance.advance_paid`, `finance.advance_overdue`, `finance.budget_warning`, `finance.budget_over`.

## 10. Data and operations
- Tables `finance_*`; `finance_reimbursement`, `_reimbursementline`, `_advancerepayment` and `_budgetrevision` are
  append-only for the runtime role (migration `finance.0002` and `deploy/db-grants.sql`). Status changes are rows in
  `finance_history`.
- Jobs: `finance.remind_advances`, `finance.budget_thresholds` (declared in `jobs.py`, `"jobs": ()` in the manifest).
- System checks `orgflow.E002` (every file purpose has a policy) and `E003/E004` cover the module.
- New engine hook `adjust_levels` (section 2) is the only change outside Finance besides the Administrator-excluded
  permission lists: `finance.category.manage` joins `ORGANIZATION_ONLY`.

## 11. Demo data (`seed_demo_finance`, called by `seed_demo_company`; development and test only)
Six categories (Travel, Meals, Office supplies, Fuel, Training, Communication) with receipt thresholds and some limits; the
large-claim amount 20,000; an active budget for each of the six departments for the current year (Sales: Travel 300,000 and
Meals 120,000; Management: Travel 400,000 and Office supplies 80,000; the others Office supplies 60,000 and Communication
36,000; owner = the department head); five claims (one draft, two approved and unpaid, one paid, one rejected) and three
advances (one partly repaid, one paid and overdue, one approved and unpaid). Rows are written directly (no audit, no
approval request) and the module stays off until enabled.

| Access level | Finance grants |
|---|---|
| Employee | `expense.create`, `advance.create` (own) |
| Line Manager | `expense.view`, `expense.approve`, `advance.view` (reports) |
| Department Head | `expense.view`, `expense.approve`, `advance.view`, `budget.view` (department) |
| Branch Manager | `expense.view`, `expense.approve`, `advance.view` (branch) |
| Finance Officer (new) | `reimbursement.manage`, `advance.manage`, `category.manage`, `budget.manage`, `report.view`, plus `expense.view`, `advance.view`, `budget.view` (organization) |
| Management | `report.view`, `expense.view` (organization) |
| Payroll Officer, HR Manager, HR Officer | none |

Accounts: `payroll@` (Ruma Begum) holds Payroll Officer **and** Finance Officer; the new `finance@meghna.test` (Jahid
Hasan, Accounts Officer) holds Finance Officer. The Branch Manager has no `budget.view` (a branch scope reaches no
department); the Line Manager none either.

## 12. Open for the PO
1. Large claims: threshold by amount adds the department head; per category or per person thresholds, or a different approver
   for large amounts, would need more engine support.
2. Top management and people with nobody above them: money requests are blocked (a workflow manager names an approver), not
   booked as a notice.
3. Budgets count only the budget's own department, not its sub-departments, and a budget cannot span departments.
4. A wrong advance repayment cannot be reversed in the system yet; mistaken payments of claims likewise.
5. Receipts are not carried to a new claim after a rejection.
6. Netting needs `finance.advance.manage` only (the payer decides which claim to net).
7. Approving an advance has no amount threshold.
8. DR-17 style document output (a claim PDF) is not built.
