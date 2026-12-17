# Test cases: Phase 5, Finance (expenses, payments, budgets, advances, reports) on web and Android

Test server: the web address in `~/Desktop/OrgFlow-test-environment.txt` (also the Android server address). Company:
Meghna Trading Ltd. Passwords are in that file; every email ends with `@meghna.test`. The currency is BDT and amounts are
written `BDT 3,200.00` on the web (the phone shows the same figures).

Before testing, sign in as `admin`, open Administration > Modules and switch on **Finance** (its five features are on by
default). On the phone sign out and in once afterwards so the Me tab reloads. The demo data exists after a fresh
`seed_demo_company` (or `seed_demo_finance` on an existing demo database; it does nothing when categories already exist).
Overdue-advance reminders and budget alerts come from the background worker (advances every six hours, budgets every hour).
`jobs_worker --once` runs a periodic task only when its interval has passed, so a second run within the hour does nothing. Wherever a case says
"run the check", run it directly on the test server instead of waiting:
`~/.cache/orgflow/testenv/run-check.sh budgets` (budget alerts) or `~/.cache/orgflow/testenv/run-check.sh advances`
(overdue-advance reminders). The script uses the test server's database and settings and prints how many messages it sent.

Reading rule for every role: a record outside your reach is "not found" (a page that says so), never "forbidden". A menu
entry or phone row appears only while the module, the feature behind it and the permission are all present. When the server
refuses an action, its message shows next to the field or in a banner.

Run the sections in order (A, B, C, D, E, F ...): later cases use claims and figures the earlier ones create, and say so where
it matters. Amounts that depend on earlier steps are written relative to what the page shows.

Rules to check on every screen (not repeated below):

- **Phone width (375 px) and dark mode:** no page scrolls sideways (tables scroll inside their own box); bars and text stay
  readable; every status is written in words (colour is never the only signal).
- **Keyboard (web):** dialogs open with focus inside, Tab stays inside, Escape closes; the budget bars have a spoken label
  such as "Sales 2026: BDT 400.00 spent and BDT 200.00 waiting of BDT 1,000.00".
- **Money:** two decimals, thousands separators, the record's currency.

## Demo data you will use

| Item | Detail |
|---|---|
| Categories | Travel (receipt above 1,000), Meals (above 500; daily limit 1,500, monthly 20,000), Office supplies (above 500), Fuel (always; monthly 15,000), Training (always), Communication (above 300; monthly 3,000) |
| Large-claim amount | 20,000: a claim above it also goes to the head of the claimant's department (Finance settings, "Amount above which the department head also approves") |
| Budgets (current year, active, owner = department head) | Sales: Travel 300,000 and Meals 120,000. Management: Travel 400,000 and Office supplies 80,000. Finance & Accounts, Human Resources, Operations, IT: Office supplies 60,000 and Communication 36,000 (six budgets) |
| Claims (written directly, no approval history) | `EXP-<year>-00001` Shirin Akter (`ctg.sales`) "Client visit to Dhaka", 3,200 (Travel 1,800, Meals 1,400), **approved, not paid**. `...00002` Mamun Mia (`syl.sales`) "Sylhet market survey", 3,050 (Fuel 2,400, Meals 650), **paid** (bank, TRX-0001). Mitu Das (`ho.sales`) "Office supplies for sales desk", 1,250, **draft** (no number). `...00003` Rafiq Islam (`ctg.salesmanager`) "Training course fee", 12,000, **rejected**. `...00004` Jamal Uddin (`ctg.ops`) "Warehouse trips", 4,200 fuel, **approved, not paid**. Items are dated 2 to 20 days before the data was made; data made in the first weeks of January falls in last year's budget |
| Advances (`ADV-<year>-0000n`) | 1 Shirin Akter 20,000 **partly repaid** (8,000 returned, 12,000 outstanding, settle by in 15 days). 2 Jamal Uddin 10,000 **paid and overdue** (settle date 10 days ago, nothing repaid). 3 Ripon Das (`syl.ops`) 5,000 **approved, not paid** |
| Approval | Claims: the line manager decides; a claim above the large-claim amount also goes to the head of the claimant's department (level "Department head (large claims)"). Advances: the line manager. If the manager has no account the request goes up the line (Babul Mia has none, so Ripon's requests go to `syl.manager`). Nobody approves their own request |
| Budget owners | The head of each department. Heads with the Department Head level (`sales.head`, `hr.head`) can read their own department's budget and get alerts with figures. The Chairman owns the Management budget and holds no budget right, so his alerts carry no figures and no link (case F9) |

## Who can do what

Every account holds the Employee level (own claims and advances). "Reaches" is the scope of the access level (reports =
people below them in the reporting line; department = everyone in the department in any branch; branch = everyone working
there). Nobody pays, settles or records repayments on their own claim or advance.

| Account | Person | Finance rights beyond the Employee set | Can | Cannot |
|---|---|---|---|---|
| `admin` | Administrator | none | switch Finance and its features on or off | see any claim, advance, budget, report or approval (no Finance entry at all; addresses answer "not found") |
| `chairman` | Kamal Chowdhury | Management: reports and claim view, organization | read every claim and report; make own claims (nobody above: waits for an approver); owner of the Management budget (told when a line nears its limit, without figures) | pay, approve, change anything; Pay claims, Budgets (cannot open the Management budget he owns), categories |
| `md` | Farida Rahman | Management + Line Manager (reports = everyone below) | read every claim and report; decide requests of those below | pay; budgets; categories |
| `hr.head` | Arif Hossain | Department Head + Line Manager: claims view and approve, advances view, **budget view** for Human Resources (all branches) | own claims and advances; decide and list claims and advances of Human Resources; read the Human Resources budget; owner of that budget | pay; change a budget; see other departments' budgets; reports |
| `payroll` | Ruma Begum, Accountant | Finance Officer (and Payroll Officer) | pay claims and advances, repayments, settling, categories, settings, budgets, reports | pay or settle her own claim or advance |
| `finance` | Jahid Hasan, Accounts Officer | Finance Officer | the same as `payroll` | the same |
| `hr.officer` | Lima Khatun | none | own claims and advances | any other Finance page |
| `sales.head` | Tanvir Ahmed, Head of Sales | Department Head + Line Manager: claims view and approve, advances view for Sales (all branches); **budget view** (department) | decide and list claims and advances of Sales; read the Sales budget; owner of the Sales budget | pay; change a budget; see other departments' budgets |
| `ho.sales` | Mitu Das | none | own claims and advances | see anyone else's claim; budgets; reports |
| `ctg.manager` | Mahbub Alam, Branch Manager (CTG) | Branch Manager + Line Manager: claims view and approve, advances view for the branch | decide, list for Chittagong; decide as a superior above the claimant | Budgets (a branch reaches no department); pay; reports |
| `ctg.salesmanager` | Rafiq Islam | Line Manager (reports: Shirin, Habib, Tania) | decide and list reports' claims and advances | pay; budgets; reports |
| `ctg.sales` | Shirin Akter | none | own claims and advances (the seeded claim 1 and advance 1 are hers) | see anyone else's items |
| `ctg.supervisor` | Saiful Islam | Line Manager (reports: Jamal, Rina) | decide for his two reports | the same limits |
| `ctg.ops` | Jamal Uddin | none | own claims and advances (claim 4, advance 2 overdue) | see anyone else's items |
| `syl.manager` | Anwar Hossain, Branch Manager (SYL) | Branch Manager + Line Manager (Sylhet) | decide, list for Sylhet; decides Ripon's requests (passed up) | Chittagong; budgets; pay |
| `syl.salesmanager` | Sharmin Nahar | Line Manager (reports: Mamun, Poly) | decide for her reports | the same limits |
| `syl.sales` | Mamun Mia | none | own claims and advances (claim 2 is paid) | see anyone else's items |
| `syl.ops` | Ripon Das | none | own claims and advances (advance 3 approved) | the same |

## A. Staff: own claims (`ctg.sales`; web and phone)

On the phone the claims are under Me > Finance > **My expense claims** and Home has the card **My open claims** (shown only
while a claim is open).

| # | Steps (web / phone) | Expected |
|---|---|---|
| A1 | Open the menu / Me tab | Web: group **Finance** with **My expenses** and **My advances** only; `/finance/budgets` and `/finance/settings` say "Page not found". Phone: Me > Finance lists **My expense claims** and **My advances** only |
| A2 | My expenses | `EXP-...-00001` "Client visit to Dhaka", **Approved, not paid**, BDT 3,200.00. The status filter lists Draft, Waiting for approval, Approved not paid, Rejected, Cancelled, Reimbursed (phone: filter chip **Status**, button **New claim** at the bottom right) |
| A3 | New claim. Title "Taxi and lunch". Expense 1: today, Travel, "Taxi", 400. **Add another expense** (phone: **Add an expense**, then **Done**): today, Meals, "Lunch", 1,200 | The total reads BDT 1,600.00. Under Meals the hint reads "A receipt is needed above BDT 500.00. Daily limit BDT 1,500.00." |
| A4 | **Send for approval** without a receipt for Meals | Not sent. Web: under Expense 2 "Attach a receipt: Meals above 500.00 needs one."; phone: the expense sheet stays open with "Attach a receipt: this category needs one above 500.00."; everything typed is still there; the draft exists once (pressing again makes no second claim) |
| A5 | Choose a PDF in **Receipt** (phone: **Choose a file** from Files or Gallery; no camera on purpose), send | "Claim sent for approval." (phone: "Sent for approval."); the claim shows a new number `EXP-<year>-0000n`, status **Waiting for approval**, both expenses and the receipt (tap or click opens it) |
| A6 | **Send again after a refusal (web only; the phone checks receipts before Done).** New claim "Two parts": Expense 1 Travel 1,500 with a receipt; Expense 2 Meals 800 with no receipt. Send; then attach a receipt to Expense 2 and send again | The first send is refused under Expense 2 ("Attach a receipt: Meals above 500.00 needs one.") and the draft is kept. The second send works with no "receipt cannot be used" error: one claim, a new number, the receipt of Expense 1 attached once and the receipt of Expense 2 too |
| A7 | Home | Card **My open claims** lists this claim and the approved one |
| A8 | An expense dated tomorrow; amount 10.555, 0, -5; no category | Each is refused with a message next to its field (future date, at most two decimals, above zero, choose a category) |
| A9 | **Save draft** (phone: **Save as draft**) and open it | Status Draft, no number; **Edit**, **Send for approval**, **Delete draft** (asks first, then the draft is gone). Edit: change title and an amount, remove one expense, send; the total follows; an untouched receipt stays |
| A10 | Send a second small claim (Fuel 100, receipt), open it, **Cancel claim** (phone: **Withdraw**), confirm. Leave the claim of A5 waiting for B2 | Status Cancelled; it leaves the line manager's Approvals. An approved claim has no Cancel / Withdraw |
| A11 | Open the approved claim | Details, expenses, receipts, "See the approval and its comments" (phone: **See approval**), status history; once paid a **Payment** card with date, method, reference, paid by; phone also shows "Still to pay" |
| A12 | A Meals claim of 3,000 for one day | A **Limits** card (phone: a notice) says the daily limit of 1,500 is passed; it can still be sent |
| A13 | After a rejection (see B3) open the rejected claim, **Apply again** | A new draft opens with the expenses copied and **no receipts** (the note says so); attach them again and send. The old claim no longer offers Apply again; the new one links back. This works even if a copied category was switched off meanwhile or a linked budget was closed: the draft opens, and sending an inactive category is refused with a message |
| A14 | Sign in as `admin`, then as any account without an employee link | `admin`: no Finance entry. The second half cannot be done with the demo accounts (no account without an employee link holds the claim right); the server answers "Your account is not linked to an active employee." and both clients show that text |

## B. Approvals: line manager, superiors, large claims

| # | Account | Steps | Expected |
|---|---|---|---|
| B1 | `ctg.salesmanager` | Menu / Me: **My expenses**, **Team expenses**, **My advances**, **Team advances**, **Approvals** (phone: My expense claims, Expense claims of my people, My advances, Advances of my people) | No Payments, Budgets, Reports or Settings |
| B2 | `ctg.salesmanager` | Approvals (phone: bell) > "Expense claim from Shirin Akter" (the claim of A5) | Number, claimed by, title, total, one **Expense n** row per expense, the receipt as an attachment, the buttons **Reject** and **Approve**, and a link **Open the expense claim** |
| B3 | `ctg.salesmanager` | **Reject** with a comment | `ctg.sales` is told; the claim is Rejected and offers Apply again |
| B4 | `ctg.salesmanager` | After A13 **Approve** the new claim | The claim is **Approved, not paid**; `payroll` and `finance` get "An expense claim is approved and waits to be paid"; `ctg.sales` gets "Request approved" |
| B5 | `ctg.salesmanager` | Team expenses (phone: Expense claims of my people) | Claims of the people below him (never drafts) with employee and department; filters: search by number or title, status, department, branch, **Only claims over budget** (web). Someone outside his reach is never listed |
| B6 | `ctg.salesmanager` | Open a claim of a report | He can read it; no Cancel, no Pay |
| B7 | `finance` | Finance settings (phone: Expense categories) set the large-claim amount to 1,000. `ctg.sales` sends a 1,500 Travel claim with a receipt | It goes to `ctg.salesmanager`, then to `sales.head`: two levels, the second named "Department head (large claims)" |
| B8 | `finance`, then `ctg.sales` | `finance`: empty the large-claim amount ("Setting saved."). `ctg.sales`: send a Travel claim of 25,000 with a receipt, then cancel it after checking | Only `ctg.salesmanager` is asked (no department-head level while the amount is empty) |
| B9 | `finance` then `sales.head` | First set the large-claim amount back to 1,000 (B8 emptied it). Then, as `sales.head`, send a 1,500 claim of his own | It goes to `md` only (his line manager, who is above the head): no second level, and the claim does not block |
| B10 | `ctg.manager` | Approvals > Team | A superior above the claimant may decide a level and sees claims of his branch |
| B11 | `syl.ops` | Send a claim | It goes to `syl.manager` (Babul Mia has no account; the approval shows who it was passed up from) |
| B12 | `chairman` | Send a claim | Nobody is above him: the claim shows "Waiting for approval" and the approval shows **Blocked** (web: "This request is blocked because nobody is available to approve it. An administrator has been told."); a workflow manager is told; the Chairman can cancel it from the claim page |
| B13 | `admin` | Administration > Approval workflows > Expense claim approval; save it unchanged | Two levels: Line manager and "Department head (large claims)". After saving, a small claim that was waiting for an approver does not gain the head level; a large claim keeps it |
| B14 | `ctg.salesmanager` | Send a claim of his own | It goes to his manager `ctg.manager`, never to himself |

## C. Finance Officer: paying claims (`finance`, then `payroll`)

| # | Steps (web / phone) | Expected |
|---|---|---|
| C1 | Menu / Me > Finance | Web: **My expenses, Team expenses, Payments, My advances, Team advances, Budgets, Finance reports, Finance settings** (`payroll` also has the Payroll group). Phone: Expense claims of my people, **Pay claims**, Advances of my people, Budgets, Expense categories, Finance reports (plus My claims and My advances) |
| C2 | Payments, tab **To pay** | Approved claims, oldest first, with employee, department, **To pay** and days waiting: Shirin 3,200 and Jamal 4,200 (`...00004`), and after B4 Shirin's "Taxi and lunch" 1,600 (do not pay that one yet; case D7 uses it). A claim of your own has a disabled checkbox |
| C3 | Tick only `...00001` and `...00004` (not the B4 claim), **Pay selected (2)** (phone: **Pay 2 selected (BDT 7,400.00)**), choose bank, reference "TRX-100", date today, **Mark as paid** (phone **Record payment**) | "Payment recorded."; both leave the list; tab **Paid** shows one payment of 7,400.00 with method, reference, paid by and both claim numbers; `ctg.sales` and `ctg.ops` get "Your expense claim was paid" |
| C4 | Pay a claim that was just paid (a second tab or a second device) | Nothing is paid twice. Phone banner: "Claim EXP-... was already paid."; web banner: "This is not possible in the record's current state." |
| C5 | Open an approved claim of someone else | Button **Pay** (phone **Pay this claim**) opens the same dialog for one claim; an own claim has none |
| C6 | `payroll`: make her own claim, have it approved, try to pay it | Nothing is paid, even in a batch. The checkbox of an own claim is disabled and it has no Pay button, so the banners cannot be reached in the UI; the server also refuses (a direct API call answers 403) |
| C7 | Pay with a future date; with no claim selected | Refused with a message next to the field |
| C8 | `ctg.manager` opens Payments by address | "Page not found" (no pay right) |

## D. Advances (`ctg.sales`, `ctg.salesmanager`, `finance`, `ctg.ops`)

| # | Account | Steps | Expected |
|---|---|---|---|
| D1 | `ctg.sales` | My advances > **Ask for an advance**: purpose "Trade fair", 15,000, a date next month, **Send for approval** | "Advance sent for approval."; status Waiting for approval, `ADV-<year>-0000n`; the manager has it in Approvals, with her other outstanding advances (12,000) shown |
| D2 | `ctg.sales` | Amount 0, a past date, an empty purpose | Each refused next to its field |
| D3 | `ctg.salesmanager` | Approve the advance | `ctg.sales` is told; `payroll` and `finance` get "An advance is approved and waits to be paid" |
| D4 | `finance` | Team advances (phone: Advances of my people) > the advance > **Mark as paid** (phone **Pay out the advance**): bank, reference | Status Paid; `ctg.sales` is told; Still owed (phone Outstanding) 15,000 |
| D5 | `finance` | **Record a repayment**: the amount starts at what is owed; enter 5,000 cash | "Repayment recorded."; status **Partly repaid**, owed 10,000; the repayments table has a row with your name. 10,000.01 is refused naming the amount still owed |
| D6 | `finance` | Record the last 10,000 | Settled; no further repayment is accepted |
| D7 | `finance` | Shirin's advance 1 (12,000 owed) > **Settle against a claim** > her approved, unpaid claim "Taxi and lunch" (1,600, from B4; `...00001` was paid in C3 and is not offered) | A repayment "Settled against EXP-..." of 1,600; owed 10,400; the claim is Reimbursed at once with nothing to pay out |
| D8 | `ctg.ops`, `ctg.supervisor`, `finance` | `ctg.ops` sends "Parcel stamps", Communication 250 (no receipt needed); `ctg.supervisor` approves; `finance` opens Jamal's advance 2 (10,000) > Settle against a claim > "Parcel stamps" | Owed 9,750; the claim is Reimbursed with nothing paid. (His claim `...00004` was paid in C3.) |
| D9 | `finance` | Settle a person who has no approved claim waiting | The dialog says so; the button stays off. Another person's claim is never offered |
| D10 | `finance` | Pay advance 3 (Ripon's) | Paid; `syl.ops` is told |
| D11 | `ctg.sales` | Cancel (phone Withdraw) an approved, unpaid advance, confirm | Cancelled; a paid advance has no such button |
| D12 | `ctg.salesmanager` | Reject an advance with a comment; the employee applies again | A new advance linked to the old one, with the old purpose and amount and a new settle-by date |
| D13 | `ctg.ops` | Open advance 2 | The row shows **Overdue**; the page says it should have been settled by the date. After the check runs (`run-check.sh advances`): "An advance is overdue for settlement" with the amount; a second run the same day sends nothing; one a week later sends again; four reminders at most |
| D14 | `finance` | Team advances, **Only overdue** (phone **Overdue only**) | Only overdue advances with money outstanding |
| D15 | `payroll` | Her own advance | No Mark as paid, Record a repayment or Settle button |
| D16 | `payroll` (Ruma Begum; `finance` has no Payroll right and would see "Page not found") | Open Payroll for the month with an outstanding advance | Nothing in a run or payslip mentions the advance (Payroll does not know advances) |

## E. Budgets and the over-budget flag

| # | Account | Steps | Expected |
|---|---|---|---|
| E1 | `sales.head` | Budgets | Only the **Sales** budget; opening another department's by address says "not found"; no New budget, Change allocation, Remove allocation or Activate button |
| E2 | `sales.head` | Open it | Allocated, Spent, Waiting, Remaining; a bar per allocation (Travel, Meals) with "Spent", "Waiting" in words and a state **Within budget / Nearly used / Over budget** (phone "NN% used", "close to the limit" from 80%, "over the limit" from 100%); the Revisions list |
| E3 | `finance` | Budgets | Six budgets and **New budget**. On fresh demo data Sales shows Meals spent 2,050 and Travel spent 1,800 (the seeded claims). Later cases add to this: after B4 Meals 3,250 and Travel 2,200; a Meals claim waiting (A12) shows under Waiting. Read the figures on the page; the later cases are written relative to them |
| E4 | `finance` | **New budget**: name "Operations Q3", department Operations, **Owner** `ctg.supervisor` (web and phone both offer the owner field; empty means the department head), from/to dates, starting allocation 20,000, **Save** | web "Budget saved.", phone "Saved."; the card appears with status Draft; **Activate** works because it has an allocation (a draft with none cannot be activated) |
| E5 | `finance` | **Add an allocation**: Fuel 5,000 on the active budget without a reason, then with "New route" | The dialog refuses without a reason; "Allocation saved."; a Fuel bar appears; Revisions shows "Fuel: added BDT 5,000.00" with reason, name and time |
| E6 | `finance` | **Change allocation** on Fuel to 6,500 with a reason; **Remove allocation** with a reason | Revisions: "Fuel: BDT 5,000.00 to BDT 6,500.00" and "Fuel: removed (was BDT 6,500.00)"; an active budget keeps at least one allocation |
| E7 | `finance` | **Close budget**, then try to change an allocation; **Reopen** | Closed: no change buttons (if forced, the phone says "A closed budget cannot be changed. Reopen it first.", the web "This is not possible in the record's current state."); Reopen brings them back |
| E8 | `finance` | A period over three years; an end before the start; the same name twice in one department | Each refused with a message |
| E9 | `finance` then `ctg.sales`, `ctg.salesmanager` | Note Meals **Spent** (S) and **Waiting** (W) on the Sales budget. Revise the Meals allocation to S + W + 50 (reason "Test"; with S 3,250 and W 3,800 after B4, A6 and A12 that is 7,100; on fresh data with neither, 2,100). `ctg.sales` sends a Meals claim of 200 with a receipt | The claim **is sent**. Its page shows **Over budget**: "Sales 2026, Meals: BDT 150.00 over the allocation of BDT <the new allocation>" (200 less the 50 left) and a pill beside the status; the list rows carry the pill |
| E10 | `ctg.salesmanager` | Approvals, open that request; Team expenses with **Only claims over budget** | A box says the claim takes a budget past its allocation and may still be approved; **Approve** works; the filter lists only flagged claims |
| E11 | `finance` | Compare the Sales budget before and after each step | Sent: **Waiting** rises, **Spent** does not move. Approved: the amount moves from Waiting to Spent. Rejected or cancelled: Waiting falls back |
| E12 | `ctg.manager`, `admin` | Open Budgets | `ctg.manager`: no Budgets entry, address "Page not found". `admin`: no entry, "Page not found" |

## F. Budget alerts and notifications (worker)

| # | Steps | Expected |
|---|---|---|
| F1 | Alerts forget a line that falls below a threshold, so each case first resets the line. As `finance` set the Sales Meals allocation high (20,000, reason "Test"), run the check; then set it to Spent ÷ 0.83, rounded up (for example Spent 3,250: 3,916), run the check again | `sales.head` (the owner) gets one "A budget line reached 80%"; a third run sends nothing. (The worker also runs by itself every hour; the reset and the direct check make the case independent of when it last ran) |
| F2 | Set Meals to Spent ÷ 1.02, rounded down (102%), run the check | One "A budget line is over its allocation" message; a second run sends nothing |
| F3 | Raise Meals to 20,000 (below both thresholds), run the check, then set it back to the 102% figure and run | The alerts arm again: one message |
| F4 | From 20,000 (run the check), set Meals to Spent ÷ 1.5 (a jump from below 80% straight past 100%) and run | One message (the 100% one), not two |
| F5 | A budget with no owner | The head of the department is told |
| F6 | A department with no head and no owner | Nobody is told; no error; the next run tries again once a head exists |
| F7 | Tap "Your expense claim was paid" | The claim opens with its Payment card |
| F8 | Tap "An expense claim is approved and waits to be paid" (Finance Officer); tap an advance notification (approved, paid, overdue) | Web: Payments / the advance page. Phone: the Pay claims screen / the advance |
| F9 | The Chairman owns the Management budget and holds no budget right. `ctg.manager` (Management department) sends an Office supplies claim "Printer paper" of 450 (no receipt needed); `md` approves it; as `finance` revise the Management Office supplies allocation to 500 (90%, reason "Test"); run the check | `chairman` is told "A budget line reached 80%" naming the budget (Management) and the line, **without** spent or allocated figures and without a link. `sales.head` (F1) got figures and a link for Sales |
| F10 | Tap "A budget line reached 80%" as `sales.head`; tap a notification about a claim you may no longer see | The budget opens. A claim you cannot see: web "Page not found"; phone "could not load" with **Try again**, no crash |

## G. Categories and settings (`finance`)

| # | Steps (web: Finance settings; phone: Me > Finance > Expense categories) | Expected |
|---|---|---|
| G1 | Open | Large-claim box at the top; the list of categories with receipt rule and limits |
| G2 | **Add a category** (phone: **New category**) "Phone", code `phone` (becomes `PHONE`), receipt above 100, daily limit 500 | "Category saved."; it appears; `ctg.sales` can pick it in a new claim and the hint shows the amounts. "Receipt needed above 0.00" means always |
| G3 | Edit a category in use: switch off **In use**; try Delete | A category that was ever used has no Delete (only switching off); an unused one is deleted after a confirmation. A switched-off category is not offered in new claims; old claims keep it |
| G4 | The same code twice | Phone banner: "A category with this name or code already exists."; web banner: "This conflicts with existing data." |
| G5 | Large-claim amount 20,000 and Save; empty it and Save | "Setting saved."; empty means no claim goes to the department head |
| G6 | `ctg.sales` opens the categories list in a new claim | The categories load at once (the list does not slow down as categories are added) |

## H. Reports (`finance`, `md`, `sales.head` is refused)

| # | Account | Steps | Expected |
|---|---|---|---|
| H1 | `finance` | Finance reports, tab **Expenses**; **Group by** category / department / branch / employee / month; **Include** "Also claims waiting for approval" | Claims, Expenses, Claims over budget and Amount per row and a **Total** line; the totals agree between groupings; an empty period says "Nothing in this period" |
| H2 | `finance` | Tabs **Unpaid claims**, **Budgets** (year, department), **Advances outstanding** (only overdue) | Unpaid: approved claims with the amount still to pay after advances and days waiting (the day is the organization's day, not UTC). Budgets: each budget with allocated, spent, waiting, remaining, percent, state and a department summary. Advances: paid, unsettled, with owed and days overdue |
| H3 | `finance` | **Download CSV** on each tab (phone: **Share as CSV**, the share sheet opens) | The file has the same figures; a title or purpose starting with `=`, `+`, `-` or `@` shows with a leading apostrophe |
| H4 | `finance` | A period over two years, an end before the start | A clear error |
| H5 | `md` or `chairman` | Finance reports (all tabs); Team expenses | Every claim and report of the company; no Pay, Settle, Approve or edit buttons; phone has no Pay claims, Budgets or categories row |
| H6 | `ctg.manager`, `sales.head` | Open Finance reports by address | "Page not found" (no report right) |

## I. Access checks and gates

| # | Account | Steps | Expected |
|---|---|---|---|
| I1 | `hr.officer` | Menu | Only **My expenses** and **My advances**; every other Finance address says "Page not found" |
| I2 | `admin` | Menu with Finance on; open `/finance/expenses/team`, `/finance/budgets`, `/finance/reports` | No Finance entry; each address "Page not found" |
| I3 | `ctg.sales` | Open another person's claim by address (`/finance/expenses/<id>`) | "Page not found" |
| I4 | any | Open a receipt of someone else's claim by its link | Not found; only the claimant, holders of view or pay who reach them, and the approvers can download it |
| I5 | `admin` | Modules > Finance off, then on | Off: every Finance entry disappears for everyone (an open page answers "not found" after the next click); waiting claims stay waiting; background jobs skip. On: all back with the same data |
| I6 | `admin` | Switch the feature **Budgets** off | Budgets and the Budgets report tab disappear; My expenses is unaffected. Switching **Expense claims** off also removes Team expenses, Payments and the claim approvals; it is refused while Budgets or Reimbursements are on |
| I7 | `ctg.sales` | Make a claim while the organization has no currency (Organization settings: clear, then restore it); do the same with an advance | A banner with the server's sentence: "Set the organization's currency before sending claims." (advance: "...before asking."), on the web and on the phone |
| I8 | `finance` | Pay with a method that is not cash, bank or mobile | Refused with a message next to the field |
| I9 | any | Sign out with a dialog open, sign back in | The page loads fresh; no figure from the previous person shows |

## J. Phone only

| # | Steps | Expected |
|---|---|---|
| J1 | Me tab for each of the accounts above | Rows follow the "Who can do what" table (for example `ctg.manager` has no Budgets; `admin` has no Finance section) |
| J2 | Pick a receipt from Gallery, then from Files | The file name shows with Remove; Remove clears it; a file over 10 MB is refused before sending |
| J3 | Make a claim with no network, send | The error shows on the form; the form keeps everything; sending again after the network returns makes one claim |
| J4 | Dark mode and light mode on the budget screen | Bars, notices and pills stay readable; the state is also written as words |
| J5 | Rotate or use a small phone | No text is cut off; buttons stay reachable |

## What the computer already checks (for the record, not a replacement for the steps above)

Backend tests (`backend/tests/test_finance_*.py`: claims, payments, budgets, reports, query counts, independence from
Payroll, seed data), web `src/finance.test.tsx` (34 cases), Android `__tests__/finance.test.tsx` (65 cases), Playwright
journeys in Chromium, Firefox and WebKit (an employee sends a claim with a receipt, the manager approves, a finance officer
pays; budget figures move; over-budget flag; advance asked, approved, paid, repaid; category and budget set-up; CSV
download; every Finance page at 375 px and in dark mode) and the Maestro flows `finance-claim-approve`,
`finance-advance-approve` and `finance-pay` on the emulator. They use their own users (`employee@`, `manager@`, `hr@`),
not the demo accounts above.

## Limits you will notice (by design, not bugs)

- Receipts are chosen from Files or Gallery; the phone does not use the camera.
- A payment or a repayment cannot be undone in the app yet.
- Apply again copies the expenses but not the receipts.
- Who approves is set in Administration > Approval workflows, not in Finance. The "large claims" level is recognized by its
  name: renaming it makes it apply to every claim.
- A budget counts a claim for the department the claimant belonged to when it was sent; sub-departments do not roll up.
- Payroll never takes an advance off pay; repayments are recorded in Finance only.
