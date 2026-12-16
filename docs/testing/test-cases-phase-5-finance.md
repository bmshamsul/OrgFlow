# Test cases: Phase 5, Finance (expenses, reimbursements, budgets, advances, reports)

Test server: the web address in `~/Desktop/OrgFlow-test-environment.txt` (also the Android server address). Company:
Meghna Trading Ltd. Passwords are in that file; every email ends with `@meghna.test`. The currency is BDT.

Before testing, sign in as `admin`, open Administration > Modules and switch on **Finance** (its five features are on by
default). The demo data is in the database only after a fresh `seed_demo_company` (or `seed_demo_finance` on the existing
database; it does nothing when categories already exist). Overdue-advance reminders and budget alerts come from the background
worker (the advance job runs every six hours, the budget job every hour; `jobs_worker --once` runs what is due now).

These cases describe the screens by the names the backend uses (Finance > My expenses, Approvals, Payable claims, Advances,
Budgets, Reports). **API equivalents are given in brackets** so the cases can be run against the backend before the web and
Android screens ship (`/api/v1/finance/...`, with a sign-in token). Reading rule for every role: out-of-scope records are
"not found", never "forbidden".

## Demo data you will use

| Item | Detail |
|---|---|
| Categories | Travel (receipt above 1,000), Meals (above 500; daily limit 1,500, monthly 20,000), Office supplies (above 500), Fuel (always; monthly 15,000), Training (always), Communication (above 300; monthly 3,000) |
| Large-claim amount | 20,000 BDT: a claim above it also goes to the head of the claimant's department (Finance settings) |
| Budgets (current year, all active, owner = department head) | Sales: Travel 300,000 and Meals 120,000. Management: Travel 400,000 and Office supplies 80,000. Finance & Accounts, Human Resources, Operations, IT: Office supplies 60,000 and Communication 36,000 |
| Claims (written directly, no approval history) | `EXP-<year>-00001` Shirin Akter (`ctg.sales`) "Client visit to Dhaka", 3,200 (Travel 1,800, Meals 1,400), **approved, unpaid**. `...00002` Mamun Mia (`syl.sales`) "Sylhet market survey", 3,050, **paid** (bank, TRX-0001). Mitu Das (`ho.sales`) "Office supplies for sales desk" 1,250, **draft**. `...00003` Rafiq Islam (`ctg.salesmanager`) "Training course fee" 12,000, **rejected**. `...00004` Jamal Uddin (`ctg.ops`) "Warehouse trips" 4,200 fuel, **approved, unpaid** |
| Advances (`ADV-<year>-0000n`) | 1 Shirin Akter 20,000 **partly repaid** (8,000 returned, 12,000 outstanding, settle by in 15 days). 2 Jamal Uddin 10,000 **paid and overdue** (settle date 10 days ago, nothing repaid). 3 Ripon Das (`syl.ops`) 5,000 **approved, not paid yet** |
| Approval | Claims: line manager decides; claims above 20,000 also go to the department head. Advances: line manager. If the manager has no account the request goes up the line (Babul Mia has none, so Ripon's go to `syl.manager`) |

## Who can do what

All people hold the Employee level (own claims and advances). "Reaches" = the scope of the access level (reports = people
below them in the reporting line; department = everyone in the department in any branch; branch = everyone working there).

| Account | Person | Finance rights beyond the Employee set | Can | Cannot |
|---|---|---|---|---|
| `ctg.sales`, `ho.sales`, `syl.sales`, `ctg.ops`, `syl.ops` | staff | none | own claims and advances; see own payments | see anyone else's claim; the reports; budgets |
| `ctg.salesmanager`, `ctg.supervisor`, `syl.salesmanager` | Line Managers | claims view, approve; advances view (reports) | decide their reports' claims and advances; list their reports' claims | pay; budgets; reports |
| `sales.head` | Tanvir Ahmed, Head of Sales | the same for the Sales department + **budget view** (department) | decide, list claims of Sales in all branches; see the Sales budget | pay; change the budget |
| `ctg.manager`, `syl.manager` | Branch Managers | claims view, approve; advances view (branch) | decide, list for their branch | budgets (a branch reaches no department); pay |
| `payroll` | Ruma Begum, Accountant | **Finance Officer** (plus Payroll Officer) | pay claims and advances, repayments, netting, categories, settings, budgets, reports | pay her own claim or advance |
| `finance` | Jahid Hasan, Accounts Officer | **Finance Officer** | the same | the same |
| `md`, `chairman` | Management | reports and claims view (organization) | read every report and claim | pay; decide (unless named); change anything |
| `hr.officer`, `hr.head` | HR | none | own claims | any finance page |
| `admin` | Administrator | none | switch the module and its features | see any claim, advance, budget or report (the Administrator holds no business data) |

## A. Claims as staff (`ctg.sales`; web and phone)

| # | Steps | Expected |
|---|---|---|
| A1 | Finance > My expenses > New claim. Title "Taxi to client". Add item: yesterday, Travel, "Taxi", 400 | Total 400.00 BDT; Save as draft: status Draft, no number [`POST expenses/me`] |
| A2 | Add a Meals item of 1,200 without a receipt, press Send for approval | Not sent; the item shows "Attach a receipt: Meals above 500.00 needs one" (code `RECEIPT_REQUIRED`) |
| A3 | Upload a PDF receipt for that item, send | Status "Waiting for approval", number `EXP-<year>-0000n`; `ctg.salesmanager` has it in Approvals |
| A4 | An item dated tomorrow | "The date is in the future." |
| A5 | Amount 10.555 or 0 or -5 | Refused: at most two decimals / above zero |
| A6 | A category that is inactive (the Finance Officer switches Fuel off first) | "This category is not in use." |
| A7 | Draft with three items: remove one, change another, Save | The total follows the items; the removed item's receipt is gone |
| A8 | Withdraw the waiting claim (Cancel) | Status Cancelled; it leaves the manager's Approvals; the claim cannot be withdrawn once approved |
| A9 | Open an approved claim of your own | Items, receipts, history and, once paid, the payment (date, method, reference) |
| A10 | Make a 3,000 Meals claim for one day | Detail shows a limit warning (daily limit 1,500); it can still be sent |
| A11 | Open `ctg.sales` > My expenses on the seeded data | `EXP-...-00001`, approved, "3,200.00 BDT", not yet paid |
| A12 | Apply for a claim as a user with no linked employee (try with `admin`) | "Your account is not linked to an active employee." |

## B. Approval, chain of command and large claims

| # | Account | Steps | Expected |
|---|---|---|---|
| B1 | `ctg.salesmanager` | Approvals > the claim from A3 | Details show number, claimant, title, total, one line per expense, receipts as attachments |
| B2 | `ctg.salesmanager` | Reject with a comment | `ctg.sales` is told; status Rejected; "Apply again" is offered |
| B3 | `ctg.sales` | Apply again (with the items; attach the receipts again) and send | A new claim linked to the old one with a new number; Apply again is gone from the old claim |
| B4 | `ctg.salesmanager` | Approve | Status Approved; `payroll` and `finance` get "An expense claim is approved and waits to be paid"; `ctg.sales` gets "Request approved" |
| B5 | Finance Officer | Finance > Settings: set the large-claim amount to 1,000. `ctg.sales` sends a 1,500 Travel claim | It goes to `ctg.salesmanager`, then to the head of Sales (`sales.head`): two levels |
| B6 | Finance Officer | Set the amount empty. Send a 900,000 claim (with receipt) | Only the line manager is asked |
| B7 | `ctg.manager` | Approvals > Team | A superior above the claimant may decide a level and sees claims of his branch |
| B8 | `syl.ops` | Send a claim | It goes to `syl.manager` (Babul Mia has no account: the request passes up the line, reason shown) |
| B9 | `chairman` | Send a claim | Nobody is above the Chairman: the claim waits ("Waiting for an approver"); a workflow manager (`admin` > Approval workflows) is told; the Chairman can withdraw it |
| B10 | Administrator | Approval workflows > Expense claim approval | Two levels: Line manager and "Department head (large claims)" |

## C. Budgets and the over-budget flag

| # | Account | Steps | Expected |
|---|---|---|---|
| C1 | `finance` | Finance > Budgets | Six budgets; Sales shows Travel 300,000 and Meals 120,000 with what has been spent (Meals 2,050 from the two seeded claims and Travel 1,800; items are dated 9 and 20 days before the data was made, so data made in the first weeks of January falls in last year's budget) and committed (waiting claims) |
| C2 | `finance` | New budget: department Operations, year this year, months 7 to 9, owner `ctg.supervisor`'s person, lines Fuel 20,000 | Created as Draft; period Jul 1 to Sep 30; Activate works only with a line |
| C3 | `finance` | Revise the Fuel line to 25,000 with the reason "Winter route" | Revision history shows 20,000 to 25,000 with the reason and the name; without a reason on an active budget it is refused |
| C4 | `finance` | Close the budget; try to change a line | "A closed budget cannot be changed." Reopen with Activate |
| C5 | `finance` then `ctg.sales`, `ctg.salesmanager` | Revise Sales Meals to 2,100 (reason "Test"): spent is 2,050 (Meals 1,400 + 650 from the two seeded claims). Then `ctg.sales` sends a Meals claim of 200 | The claim is sent and approved normally; it carries the flag "Over budget" (projected 2,250 against 2,100, over by 150), the approver sees the flag, and Expenses > filter "Over budget" lists it |
| C6 | `finance` | After the claim of C5 is approved (spent 2,250), revise Sales Meals to 2,700 | The Sales budget shows Meals 83.3% spent, state Warning |
| C7 | worker | Run the worker once (`jobs_worker --once`) | The Sales budget owner (Tanvir Ahmed, `sales.head`) gets "A budget line reached 80%"; a second run sends nothing. Revise Meals down to 2,200 (102%) and run again: one "over its allocation" message, then nothing more. Raise it to 20,000 and back to 2,200 later: the messages come again |
| C8 | `sales.head` | Finance > Budgets | Sees only the Sales budget; opening another department's budget by address says not found; cannot change anything |
| C9 | `ctg.manager` | Finance > Budgets | Sees none (a branch reaches no department) |
| C10 | `admin` | Open the Budgets address | Not allowed (403); the Administrator holds no finance permission |
| C11 | `finance` | Budget period over three years / end before start / the same name twice in one department | Each refused with a message |

## D. Paying claims (Finance Officer: `payroll` or `finance`)

| # | Steps | Expected |
|---|---|---|
| D1 | Finance > Payable claims [`GET reimbursements/payable`] | Two claims, oldest first: Shirin 3,200 and Jamal 4,200 with days waiting |
| D2 | Select both, pay: bank, reference "TRX-100" [`POST reimbursements`] | One payment of 7,400.00; both claims Reimbursed; `ctg.sales` and `ctg.ops` get "Your expense claim was paid" |
| D3 | Try to pay Shirin's claim again | "Claim EXP-...-00001 was already paid." (409); no second payment exists |
| D4 | `payroll` makes her own claim (sent, approved by `finance`'s manager chain) then tries to pay it | "You cannot pay your own claim." (403); with a batch, nothing is paid |
| D5 | Pay with method cheque, with a future date, or with no claim selected | Refused with a field message |
| D6 | Payment history [`GET reimbursements`] | The payment with its claims, method, reference, who paid |
| D7 | `ctg.manager` (no pay right) opens Payable claims | Not allowed (403) |

## E. Advances

| # | Account | Steps | Expected |
|---|---|---|---|
| E1 | `ctg.sales` | Finance > Advances > Ask: purpose "Trade fair", 15,000, settle by next month | Status Waiting for approval, `ADV-<year>-0000n`; `ctg.salesmanager` has it in Approvals (shows other advances outstanding: Shirin has 12,000) |
| E2 | `ctg.sales` | Ask with amount 0, date in the past, empty purpose | Each refused |
| E3 | `ctg.salesmanager` | Approve | Status Approved; `payroll` and `finance` are told "An advance is approved and waits to be paid" |
| E4 | `finance` | Open the advance > Pay: bank, reference | Status Paid; `ctg.sales` is told; outstanding 15,000 |
| E5 | `finance` | Record a repayment of 5,000 cash | Partly repaid, outstanding 10,000; a second of 10,000.01 is refused ("Only 10,000.00 BDT is still outstanding") |
| E6 | `finance` | Record the last 10,000 | Settled; no more repayments are accepted |
| E7 | `finance` | Shirin's advance 1 (12,000 outstanding), Settle against her approved claim `...00001` (3,200) | A repayment "Settled against EXP-...-00001" of 3,200; outstanding 8,800; the claim is Reimbursed at once with a settlement of zero (nothing to pay out) |
| E8 | `finance` | Jamal's advance 2 (10,000), Settle against his claim `...00004` (4,200) | Outstanding 5,800; the claim is Reimbursed with nothing paid |
| E9 | `finance` | A claim bigger than what is outstanding: settle a 3,000 advance against a 5,000 claim | The advance becomes Settled; the claim keeps Approved and shows "to pay 2,000"; paying it pays 2,000 |
| E10 | `finance` | Settle an advance against another person's claim | Not found |
| E11 | `ctg.ops` | Wait for the worker (or `jobs_worker --once`) with advance 2 overdue | "An advance is overdue for settlement" with the outstanding amount; the next run the same day sends nothing; one a week later sends again; after four reminders no more; a settled advance is never reminded |
| E12 | `finance` | Pay advance 3 (Ripon's) | Paid; `syl.ops` told |
| E13 | `ctg.sales` | Withdraw an approved, unpaid advance | Cancelled; a paid advance cannot be withdrawn |
| E14 | `ctg.salesmanager` | Reject an advance with a comment, then the employee applies again | A new advance linked to the old one |
| E15 | `finance` | Open a payslip run in Payroll for the month with an outstanding advance | No deduction or line mentions the advance (Payroll does not know advances) |

## F. Reports (`finance`, `md`)

| # | Steps | Expected |
|---|---|---|
| F1 | Reports > Expenses by category, this year [`reports/expenses`] | Meals, Travel, Fuel with items, claims and amounts for approved and paid claims; switch basis to All: waiting claims join |
| F2 | Group by department, branch, employee, month | Totals add up to the same amount; "Over budget" counts claims flagged |
| F3 | Reports > Unpaid claims | Approved claims not yet paid, with the amount still to pay after advances and days waiting |
| F4 | Reports > Budget against actual (year) | Each budget with allocated, spent, committed, remaining, percent, state; totals per department |
| F5 | Reports > Advances outstanding; overdue only | Paid and not settled advances with outstanding and days overdue |
| F6 | Export each report as CSV | The file opens; a claim title or purpose starting with `=`, `+`, `-` or `@` appears with a leading apostrophe so a spreadsheet does not run it |
| F7 | `md` | Sees every report and every claim (read only), cannot pay or change |
| F8 | `ctg.manager` | Reports are not allowed (no report right) |
| F9 | A period over two years, an end before the start, an unknown grouping | A clear error |

## G. Gates and the Administrator

| # | Steps | Expected |
|---|---|---|
| G1 | `admin` switches Finance off | All Finance pages and routes answer "module disabled"; waiting claims stay waiting; Approvals no longer shows them; background jobs skip |
| G2 | `admin` switches Finance on again | Everything is back with the same data |
| G3 | `admin` switches the Reports feature off | Reports pages and exports are closed; claims still work |
| G4 | `admin` tries to switch Expenses off while Budgets or Reimbursements are on | Refused: they depend on it; switch those first |
| G5 | `admin` opens any Finance page | Not allowed: the Administrator sees no claim, advance, budget or report |
| G6 | A person without Finance rights opens a record by address | Not found (never a hint that it exists) |
| G7 | Receipt files | Only the claimant, view/pay holders reaching them and the approvers can download a receipt; anyone else gets not found |

## H. Notifications (read in the bell; links)

| Event | Who | Link |
|---|---|---|
| Claim approved | payers reaching the claimant (not the claimant) | Finance > Payable claims |
| Claim paid or settled | the claimant | the claim |
| Advance approved | holders of manage and view reaching the employee | the advance |
| Advance paid | the employee | the advance |
| Advance overdue | the employee | the advance |
| Budget at 80% or over | the budget owner (else the department head) | the budget when they may open it |
