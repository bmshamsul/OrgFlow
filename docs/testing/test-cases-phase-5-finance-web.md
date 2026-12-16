# Test cases: Phase 5, Finance on the web (expenses, payments, budgets, advances, reports)

Same server, company and accounts as `test-cases-phase-5-finance.md` (read its "Demo data you will use" and "Who can do what"
first; those tables hold the seeded claims, budgets and advances these cases refer to). The currency is BDT and every
amount on screen is written as `BDT 3,200.00`. Switch Finance on first: sign in as `admin`, Administration > Modules,
switch **Finance** on. The Administrator then sees no Finance page at all (no Finance rights); that is correct.

Reading rule for every role: a record out of scope is "not found" (a page that says so), never "forbidden". A page or
menu entry appears only while the module, the feature behind it and the permission are all present. Every action that
the server may refuse shows the server's message next to the field or in a red banner.

Rules to check on every screen below (they are not repeated in each case):

- **Phone width (375 px) and dark mode:** no page scrolls sideways (tables scroll inside their own box); text and the bars
  stay readable; every status is written in words (the colour is never the only signal).
- **Keyboard:** every dialog opens with focus inside it, Tab stays in it, Escape closes it; every button, link and table
  row action is reachable; the budget bars have a text equivalent (their spoken label reads "Sales 2026: BDT 400.00
  spent and BDT 200.00 waiting of BDT 1,000.00").
- **Money:** amounts follow the record's currency, else the organization's; two decimals, thousands separators.

## A. Staff: `ctg.sales` (Employee level)

| # | Steps | Expected |
|---|---|---|
| A1 | Open the menu | Group **Finance** with **My expenses** and **My advances** only. No Team, Payments, Budgets, Reports or Settings. Type `/finance/budgets` or `/finance/settings` in the address bar: "Page not found" |
| A2 | My expenses | The seeded `EXP-...-00001` "Client visit to Dhaka", **Approved, not paid**, BDT 3,200.00. The status filter lists Draft, Waiting for approval, Approved not paid, Rejected, Cancelled, Reimbursed |
| A3 | New claim. Title "Taxi and lunch". Expense 1: today, Travel, "Taxi", 400. Press **Add another expense**, Expense 2: today, Meals, "Lunch", 1,200 | The claim total under the items reads BDT 1,600.00. Under Meals the hint reads "A receipt is needed above BDT 500.00. Daily limit BDT 1,500.00." |
| A4 | Press **Send for approval** without a receipt for the Meals item | Not sent. Under Expense 2 the message "Attach a receipt: Meals above 500.00 needs one." appears; everything typed is still there; the draft exists once (pressing again does not make a second claim) |
| A5 | In Expense 2 choose a PDF in **Receipt**, press **Send for approval** | Message "Claim sent for approval."; the claim page shows the new number `EXP-<year>-0000n`, status **Waiting for approval**, both items, the receipt as a link that downloads the file |
| A6 | Home | Card **My open claims** lists this claim and the approved one |
| A7 | New claim: an item dated tomorrow; amount 10.555, 0, -5; no category | Each is refused with a message next to its field (future date, at most two decimals, above zero, choose a category) |
| A8 | **Save draft** a claim with one item, open it from the list | Status Draft, no number. **Edit**, **Send for approval** and **Delete draft** are offered. Delete asks first, then the draft is gone |
| A9 | Open the waiting claim, **Cancel claim**, confirm | Status Cancelled; the line manager's Approvals no longer shows it. An approved claim has no Cancel button |
| A10 | Open the approved claim | Details, items, receipts, "See the approval and its comments" (opens the approval), the status history; once paid, a **Payment** card with date, method, reference, paid by |
| A11 | A claim whose Meals for one day pass BDT 1,500 | The claim page shows a **Limits** card in words ("Meals on <date>: ... against a daily limit of ..."); the claim can still be sent |
| A12 | After a rejection (see B3) open the rejected claim, **Apply again** | A new draft opens with the items copied, **without** receipts (the note says so); attach them again and send. The old claim then no longer offers Apply again; the new one links back |
| A13 | My advances, **Ask for an advance**: purpose "Trade fair", 15,000, a date next month, **Send for approval** | "Advance sent for approval."; the list shows it **Waiting for approval**. Amount 0, a past date or an empty purpose are each refused next to the field |
| A14 | Open an advance that is Paid | Amount, Repaid, Still owed; the repayments table; **no** Mark as paid, Record a repayment or Settle button (nobody records money on their own advance) |
| A15 | Open the list of an advance that is overdue (`ctg.ops`'s own advance 2) | The row shows **Overdue** next to the status |
| A16 | Cancel an approved, unpaid advance | Asked to confirm; status Cancelled. A paid advance has no Cancel button |

## B. Line manager `ctg.salesmanager`, department head `sales.head`, branch manager `ctg.manager`

| # | Account | Steps | Expected |
|---|---|---|---|
| B1 | `ctg.salesmanager` | Menu | **My expenses**, **Team expenses**, **My advances**, **Team advances**, **Approvals**. No Payments, Budgets, Reports, Settings |
| B2 | `ctg.salesmanager` | Approvals, open "Expense claim from <name>" (A5) | Number, claimed by, title, total, one **Expense n** row per item, the receipt as an attachment, the level notice, the buttons **Reject** and **Approve**, and a link **Open the expense claim** |
| B3 | `ctg.salesmanager` | **Reject**, write a comment, confirm | The claimant is told; status Rejected on her side |
| B4 | `ctg.salesmanager` | After A12, **Approve** the new claim | Claim page: **Approved, not paid**; Finance officers are told it waits to be paid |
| B5 | `ctg.salesmanager` | Team expenses | Claims of the people below him (not drafts), with employee and department. Filters: search, status, department, branch, **Only claims over budget** |
| B6 | `ctg.salesmanager` | Team advances | Advances of his reports; **Only overdue**; opening one shows no pay or repayment buttons |
| B7 | `sales.head` | Budgets | Only the **Sales** budget (department scope). Opening another department's budget by address: "Page not found". No New budget button, no Change allocation / Remove allocation / Activate buttons |
| B8 | `sales.head` | Open the Sales budget | Allocated, Spent, Waiting, Remaining figures; a bar per allocation (Travel, Meals) with "Spent", "Waiting", "Allocated" in words and a state **Within budget / Nearly used / Over budget**; the Revisions list |
| B9 | `ctg.manager` | Budgets | The Budgets entry is not in the menu (a branch reaches no department); the address answers "Page not found". Team expenses lists claims of the branch |
| B10 | `ctg.salesmanager` | Send a claim of his own | It goes to his own manager, never to himself; he cannot approve it |

## C. Over budget (needs the budget numbers of C5 in the main file; the flag never blocks)

| # | Steps | Expected |
|---|---|---|
| C1 | Finance officer revises Sales Meals to a small amount (reason "Test"). `ctg.sales` writes a Meals claim above what is left and presses **Send for approval** | The claim **is sent** ("Claim sent for approval."). Its page shows a warning box **Over budget**: "Sales 2026, Meals: BDT 150.00 over the allocation of BDT 2,100.00", and the pill **Over budget** beside the status; the list rows carry the same pill |
| C2 | `ctg.salesmanager`, Approvals, open the request | A box says the claim takes a budget past its allocation and may still be approved; the "Over budget" row names the budget and the amount. **Approve** works |
| C3 | `ctg.salesmanager`, Team expenses, tick **Only claims over budget** | Only flagged claims remain |
| C4 | Finance officer, Budgets | After the approval the Sales card shows the state **Over budget** (or **Nearly used**) in words |
| C5 | Compare the budget before and after each step | When the claim is sent **Waiting** rises by its amount and **Spent** does not move; when it is approved the amount moves from Waiting to Spent; when it is rejected or cancelled Waiting falls back |

## D. Finance officer: `finance` or `payroll`

| # | Steps | Expected |
|---|---|---|
| D1 | Menu | **My expenses, Team expenses, Payments, My advances, Team advances, Budgets, Finance reports, Finance settings** (`payroll` also has the Payroll group) |
| D2 | Payments, tab **To pay** | Approved claims, oldest first, with employee, department, **To pay** and days waiting. A claim of your own has a disabled checkbox |
| D3 | Tick two claims (or **Select all on this page**), **Pay selected (2)**, in the dialog choose **Bank transfer**, reference "TRX-100", date today, **Mark as paid** | "Payment recorded."; both leave the list; tab **Paid** shows one payment of the summed amount, method, reference, paid by, both claim numbers as links. The claimants are told |
| D4 | Pay again a claim that was just paid (two tabs) | The message "Claim EXP-... was already paid." Nothing is paid twice |
| D5 | Open an approved claim of someone else | Button **Pay** (opens the same dialog for one claim). On your own approved claim there is no Pay button |
| D6 | Pay with a future date | Refused next to **Paid on** |
| D7 | Finance settings, **Add a category** "Phone", code `phone` (becomes `PHONE`), receipt needed above 100, daily limit 500 | "Category saved."; it appears in the table; `ctg.sales` can pick it in a new claim and its hint shows the amounts |
| D8 | Edit a category in use: switch off **In use**; try **Delete** | A category that was ever used has no Delete button (only switching it off); an unused one can be deleted after a confirmation. A switched-off category is not offered in new claims |
| D9 | Finance settings, large claims: set "Amount above which the department head also approves" to 1,000; empty it | "Setting saved."; a 1,500 claim then has a second approval level (the department head); with the field empty no claim goes to the head |
| D10 | Budgets, **New budget**: name "Operations Q3", department Operations, from/to dates, starting allocation 20,000, **Save** | "Budget saved."; the card appears; open it: status Draft |
| D11 | **Activate** with at least one allocation | Status Active. A draft with no allocation cannot be activated (the server message shows) |
| D12 | **Add an allocation**: category Fuel, 5,000. On an active budget the dialog refuses without a reason; add "New route" | "Allocation saved."; a Fuel bar appears; Revisions shows "Fuel: added BDT 5,000.00" with the reason, the name and the time |
| D13 | **Change allocation** on Fuel to 6,500 with a reason, then **Remove allocation** with a reason | Revisions lists "Fuel: BDT 5,000.00 to BDT 6,500.00" and "Fuel: removed (was BDT 6,500.00)"; an active budget keeps at least one allocation |
| D14 | **Close budget**, then try to change an allocation; **Reopen** | Closed: no change buttons; "A closed budget cannot be changed." if forced. Reopen brings them back |
| D15 | Team advances, open an **Approved** advance, **Mark as paid** (bank, reference) | Status Paid; the requester is told; Still owed equals the amount |
| D16 | **Record a repayment**: the amount starts at what is owed; change it to 5,000 cash | "Repayment recorded."; status **Partly repaid**; Repaid and Still owed move; the repayments table has a new row with your name. A repayment above what is owed is refused (the message names the amount still owed) |
| D17 | **Settle against a claim** on Shirin's advance: choose her approved claim | The repayment row reads the claim number (a link); Still owed falls; the claim is Reimbursed at once when the advance covers it; with another person's claim the dialog offers nothing to choose |
| D18 | Your own advance (if you hold one) | No Mark as paid, Record a repayment or Settle button |
| D19 | Finance reports, tab **Expenses**: from/to, **Group by** category / department / branch / employee / month, **Include** "Also claims waiting for approval" | A table with Claims, Expenses, Claims over budget and Amount per row and a **Total** line; empty periods say "Nothing in this period" |
| D20 | Tabs **Unpaid claims**, **Budgets** (year, department), **Advances outstanding** (only overdue) | Each lists what the person's scope reaches; the Budgets tab has a department summary and the bars; every tab has **Download CSV**, and the file opens with the same figures |

## E. Management `md` / `chairman`

| # | Steps | Expected |
|---|---|---|
| E1 | Menu | **Team expenses** and **Finance reports** only (plus their own My expenses / My advances) |
| E2 | Team expenses, Finance reports (all tabs) | Every claim and report of the organization; no Pay, Settle, Approve or edit buttons anywhere |
| E3 | `chairman` sends a claim | Nobody is above: the approval shows **Waiting for an approver** and a workflow manager is told; the Chairman can cancel it from the claim page |

## F. HR and the Administrator

| # | Account | Steps | Expected |
|---|---|---|---|
| F1 | `hr.officer` | Menu | Only **My expenses** and **My advances** (the Employee level); every other Finance address answers "Page not found" |
| F2 | `admin` | Menu with Finance on | No Finance group at all. Open `/finance/expenses/team`, `/finance/budgets`, `/finance/reports`: "Page not found" |
| F3 | `admin` | Administration > Modules, **Finance** off then on | Off: every Finance entry disappears for everyone at once (also for a person on an open page after the next click: the page answers not found); on: they return |
| F4 | `admin` | Administration > Modules > Finance, switch the feature **Budgets** off | Budgets disappear (and Reports' Budgets tab); My expenses is unaffected. Switching **Expense claims** off also removes Team expenses, Payments and the Finance tabs of Approvals for claims |

## G. Access paths and refusals (any role)

| # | Steps | Expected |
|---|---|---|
| G1 | Open another person's claim by address as staff (`/finance/expenses/<id>`) | "Page not found" |
| G2 | Open your own claim from a notification link (`/finance/expenses/<id>`, `/finance/advances/<id>`, `/finance/budgets/<id>`, `/finance/reimbursements`) | The page opens; a link you may not use shows "Page not found" |
| G3 | Sign out while a dialog is open, sign back in | The page loads fresh; no figure from the other person is shown |
| G4 | Make a claim while the organization has no currency (Organization settings: clear it first, restore it after) | "Set the organization's currency in the organization settings first." |

## H. What was run automatically (for the record, not a replacement for the steps above)

`pnpm exec vitest run` (34 Finance cases in `web/src/finance.test.tsx`, API mocked) and the Playwright journeys in
Chromium, Firefox and WebKit (`web/e2e/journeys.spec.ts`, last eight journeys): an employee sends a claim of two expenses
with a receipt, the manager approves, a finance officer pays it; the budget's Spent and Waiting move when a claim is sent
and approved; an over-budget claim is flagged for everyone and still goes through; an advance is asked for, approved, paid
and partly repaid; a category and a budget with an allocation are set up; the reports download as CSV; every Finance page
fits 375 px and passes the contrast check in dark mode. The journeys use their own users (`employee@`, `manager@`,
`hr@example.invalid`), not the demo accounts above.
