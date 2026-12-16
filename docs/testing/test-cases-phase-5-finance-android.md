# Test cases: Phase 5, Finance on Android

Phone cases for Finance. The business rules, the demo data and the web cases are in `test-cases-phase-5-finance.md`; this file
covers what is different on the phone and gives the steps by the names the app shows. Use the same test server (the address
and passwords are in `~/Desktop/OrgFlow-test-environment.txt`) and the same accounts (`...@meghna.test`). The currency is BDT.

Before testing: as `admin` (web or phone) open Administration > Modules and switch on **Finance**. The Android release build
is the one on your phone; sign out and in once after the module is switched on so the Me tab reloads.

Reading rule for every role: a record outside your reach is "not found", never "forbidden". The phone hides what you cannot
use, and the server refuses it anyway.

## Where things are on the phone

| Place | What |
|---|---|
| Home | Card **My open claims** (drafts, waiting for approval, approved and unpaid). It is not shown when you have none or may not make claims |
| Me > Finance | **My expense claims**, **Expense claims of my people**, **Pay claims**, **My advances**, **Advances of my people**, **Budgets**, **Expense categories**, **Finance reports**. Each row appears only with its right |
| Bell and Approvals | A claim or advance waiting for you opens the normal approval screen. Opening a notification about a claim, an advance, a budget or a payment opens that screen |

## Accounts

| Account | Person | Sees under Me > Finance |
|---|---|---|
| `ctg.sales`, `ho.sales`, `syl.sales`, `ctg.ops`, `syl.ops` | staff | My expense claims, My advances |
| `ctg.salesmanager`, `ctg.supervisor`, `syl.salesmanager` | Line Managers | + Expense claims of my people, Advances of my people |
| `sales.head` | Head of Sales | the same + Budgets (the Sales budget only) |
| `ctg.manager`, `syl.manager` | Branch Managers | the same as Line Managers (no Budgets) |
| `payroll`, `finance` | Finance Officers | Expense claims of my people, Pay claims, Advances of my people, Budgets, Expense categories, Finance reports (and My claims, My advances: they are employees too) |
| `md`, `chairman` | Management | Expense claims of my people, Finance reports |
| `hr.officer`, `hr.head` | HR | My expense claims, My advances only |
| `admin` | Administrator | **nothing** (no section Finance): the Administrator holds no finance right |

## A. Staff: my claims (`ctg.sales`)

| # | Steps | Expected |
|---|---|---|
| A1 | Me > Finance > My expense claims | The list of your claims with number, total and status; the filter chip **Status** narrows it; the button **New claim** is at the bottom right |
| A2 | New claim. Title "Taxi to client". **Add an expense**: date today, Travel, "Taxi", 400. Done | The expense shows in the list with its date, category and amount; the **Total** row says 400.00 |
| A3 | Save as draft | The claim opens with status Draft and the button **Send for approval**, **Edit** and **Delete draft** |
| A4 | New claim, add a Meals expense of 1,200 (a receipt is needed above 500). Press Done without a receipt | The sheet stays open: "Attach a receipt: this category needs one above 500.00." |
| A5 | **Receipt: Choose a file** > pick a PDF or a photo from Files or Gallery | The file name shows with Remove. (There is no camera on purpose: take the photo first, then choose it) |
| A6 | Done, then Send for approval | The claim opens as Waiting for approval with a number `EXP-<year>-0000n`; the manager is told |
| A7 | Expense dated tomorrow, or amount 0, -5 or 10.555 | The sheet says the date is in the future / the amount must be above zero with at most two decimals |
| A8 | Send a claim whose item the server refuses (for example a category switched off meanwhile) | The message appears under that expense; you stay on the form; nothing is saved twice |
| A9 | Open your draft, **Edit**, change the title and an amount, remove one expense, Send | The claim is saved then sent; the removed expense is gone; a receipt you did not touch stays |
| A10 | Open a waiting claim, **Withdraw**, confirm | Status Cancelled; it leaves the manager's list. An approved claim has no Withdraw |
| A11 | Open a rejected claim, **Apply again** | A new draft with the same expenses opens in the form (receipts are not carried over: attach them again), send it. The old claim no longer offers Apply again |
| A12 | Open a claim you made that is approved | Items, receipts (tap one to open it), history; "Still to pay" shows the amount; once paid the **Payment** card shows date, method, reference |
| A13 | A Meals claim of 3,000 for one day | A notice under the header says the daily limit of 1,500 is passed; it can still be sent |
| A14 | Sign in as `admin` | There is no Finance section. Opening a Finance link says "Not allowed" |

## B. Line manager and superiors (`ctg.salesmanager`, then `ctg.manager`)

| # | Steps | Expected |
|---|---|---|
| B1 | Bell > "Expense claim from Shirin Akter" | The approval screen: number, claimant, title, total, one line per expense, receipts as attachments |
| B2 | Reject with a comment | `ctg.sales` is told; the claim is Rejected |
| B3 | Approve a claim | `ctg.sales` is told "Request approved"; Finance Officers are told a claim waits to be paid |
| B4 | Me > Finance > Expense claims of my people | Claims of the people below you with the claimant's name; search by number or title; filter by status. A claim of someone outside your reach is not listed |
| B5 | Open a claim of your report | You can read it; there is no Withdraw, no Pay and no "See approval" (those are the claimant's and the payer's) |
| B6 | `ctg.manager`: Approvals > Team | A superior above the claimant may decide a level (see the web cases B7) |
| B7 | A claim over the large-claim amount (set it to 1,000 in Expense categories first) | After the line manager approves, the head of the department (`sales.head`) is asked next |

## C. Finance Officer: paying (`finance`, then `payroll`)

| # | Steps | Expected |
|---|---|---|
| C1 | Me > Finance > Pay claims | Tab **To pay**: approved claims, oldest first, each with the amount due; tab **Paid** lists the payments made |
| C2 | Tick two claims, **Pay 2 selected (BDT 7,400.00)** | The sheet says "Paying 2 claim(s), BDT 7,400.00 in total" |
| C3 | Bank, reference "TRX-100", **Record payment** | "Payment recorded." Both claims leave the list; the claimants are told "Your expense claim was paid" |
| C4 | Tab Paid, open the payment | The claims paid with their amounts |
| C5 | Open one approved claim (Expense claims of my people) > **Pay this claim** | The same sheet for that claim |
| C6 | `payroll` pays her own claim (make one, have it approved) | "You cannot pay your own claim."; nothing is paid. Her own claim shows no Pay button |
| C7 | Pay a claim that was paid a moment ago on the web | "Claim ... was already paid." |
| C8 | Pay with a future date | The date is refused with a message |

## D. Advances (staff, manager, Finance Officer)

| # | Account | Steps | Expected |
|---|---|---|---|
| D1 | `ctg.sales` | My advances > **Ask for an advance**: purpose "Trade fair", 15,000, settle by the suggested date | Status Waiting for approval, `ADV-<year>-0000n`; the manager has it in Approvals |
| D2 | `ctg.sales` | Amount 0, empty purpose | The messages appear under the fields |
| D3 | `ctg.salesmanager` | Bell > "Advance for ..." > Approve | The employee is told; Finance Officers are told it waits to be paid |
| D4 | `finance` | Advances of my people > the advance > **Pay out the advance**: bank, reference | Status Paid; the employee is told; outstanding 15,000 |
| D5 | `finance` | **Record a repayment**: the amount box starts with the outstanding sum; enter 5,000 cash | Partly repaid, outstanding 10,000; the repayment is listed with who recorded it |
| D6 | `finance` | A repayment above what is outstanding | "Only 10,000.00 BDT is still outstanding" |
| D7 | `finance` | Shirin's advance 1 > **Settle against a claim** > choose her approved claim `...00001` > Settle | A repayment "Settled against EXP-...-00001"; outstanding goes down; the claim is Reimbursed when the advance covers it in full |
| D8 | `finance` | Settle for a person with no approved claim waiting | The sheet says so; Settle stays off |
| D9 | `ctg.sales` | Withdraw an approved, unpaid advance | Cancelled. A paid advance has no Withdraw |
| D10 | `ctg.sales` | Open a rejected advance > Apply again | The form opens with the old purpose and amount and a new settle-by date; sending links the new advance to the old one |
| D11 | `ctg.ops` | Open the overdue advance 2 | A red notice says it should have been settled by the date; the list shows "Overdue" |
| D12 | `payroll` | Open her own advance | No Pay, Repay or Settle buttons |
| D13 | `finance` | Advances of my people > filter **Overdue only** | Only overdue advances with money outstanding |

## E. Budgets (`sales.head`, `finance`)

| # | Account | Steps | Expected |
|---|---|---|---|
| E1 | `sales.head` | Me > Finance > Budgets | Only the Sales budget: name, period, "spent / allocated", a bar and the words "NN% used" (and "close to the limit" from 80%, "over the limit" from 100%). There is no **New budget** button |
| E2 | `sales.head` | Open it | The total with its bar; "left" and "waiting for approval"; one bar per allocation (Travel, Meals). Nothing can be changed |
| E3 | `finance` | Budgets | Six budgets and the **New budget** button |
| E4 | `finance` | New budget: Operations, this year, owner, total 100,000 | The budget opens as Draft; **Activate budget** works because it has a line |
| E5 | `finance` | Open an active budget > an allocation > change the amount without a reason | "Give a reason."; with a reason it saves and the change shows under **Changes** with your name |
| E6 | `finance` | **Add an allocation**: only categories not allocated yet (and Overall when none) are offered | The new bar appears |
| E7 | `finance` | Open an allocation > **Remove the allocation** with a reason | It is removed and the change is recorded |
| E8 | `finance` | **Close budget**, confirm; then **Reopen budget** | Closed budgets show status Closed; reopening makes them Active again |
| E9 | `finance` | Make a claim over a budget line (see web C5) and open it | The notice "This claim takes its department over budget. It can still be approved." and the line that is exceeded, in words |
| E10 | `ctg.manager` | Me > Finance | No Budgets row (a branch reaches no department) |
| E11 | any | Phone in dark mode and in light mode | Bars, notices and pills stay readable; the state is always also written as words |

## F. Categories and settings (`finance`)

| # | Steps | Expected |
|---|---|---|
| F1 | Me > Finance > Expense categories | The large-claim box at the top and the list of categories with receipt rule and limits |
| F2 | **New category**: Lodging, code lodging, receipt above 0, daily limit 150 | Created with code LODGING; "receipt needed above 0.00" means always |
| F3 | Open Travel > untick **In use** > Save | Travel is "Not in use": it can no longer be picked on new claims; old claims keep it |
| F4 | Delete a category no claim uses | A confirmation, then it is gone. A category on claims has no Delete (switch it off instead) |
| F5 | The same code twice | "A category with this name or code already exists." |
| F6 | Large-claim amount: set 20,000 and Save; empty it and Save | Saved; empty means no claim goes to the department head |

## G. Reports (`finance`, `md`)

| # | Steps | Expected |
|---|---|---|
| G1 | Me > Finance > Finance reports | **Expenses** by category with claims, amount and how many are over budget, and a total |
| G2 | Group by Department / Branch / Employee / Month; "Approved and paid" or "Also waiting"; change From and To | The rows follow |
| G3 | Report: **Approved, not yet paid** | Each claim with the amount due, who and days waiting |
| G4 | Report: **Budgets against actual** | A bar per department and per budget with the words |
| G5 | Report: **Advances outstanding** | Each advance with the outstanding amount, settle-by date and days overdue |
| G6 | **Share as CSV** | The system share sheet opens with the CSV text of the chosen report |
| G7 | `md` | The report page works; there is no Pay claims, Budgets or categories row |

## H. Notification links

| # | Steps | Expected |
|---|---|---|
| H1 | Tap "Your expense claim was paid" | The claim opens with the Payment card |
| H2 | Tap "An expense claim is approved and waits to be paid" (Finance Officer) | The Pay claims screen opens |
| H3 | Tap an advance notification (approved, paid, overdue reminder) | The advance opens |
| H4 | Tap "A budget line reached 80%" (budget owner) | The budget opens |
| H5 | Tap a notification about a claim you may no longer see | The screen says it could not load, with **Try again**; no crash |

## Limits you will notice (by design, not bugs)

- Receipts are chosen from Files or Gallery. The camera is not used.
- A payment or a repayment cannot be undone in the app yet.
- Apply again copies the expenses but not the receipts.
- Creating or changing the approval steps (who approves) is in Administration > Approval workflows, not in Finance.
- Payroll never takes an advance off pay: the repayments are recorded here only.
