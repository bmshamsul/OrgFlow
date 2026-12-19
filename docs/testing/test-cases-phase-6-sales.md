# Test cases: Phase 6, Sales (customers and vendors, quotations, invoices, payments, PDFs, reports) by role

Test server: https://relaxed-gelding-ideally.ngrok-free.app (also the Android server address), database `orgflow_zoje`.
Company: ZOJE (sewing machinery sales), currency BDT, amounts written `BDT 8,050.00`. Every email ends with `@zoje.test`; the account
list is in [test-accounts.md](test-accounts.md). Passwords are not in this repository: they are in the Product Owner's environment file.

**What exists now.** The Sales backend (58 API operations, PDFs, reports, demo data), the web screens and the Android screens
(section J covers what differs on the phone). Every case names the screen action and, in brackets, the API route behind it. A case
passes only if the *result* matches; the route is a hint, not part of the expectation.

Before testing, sign in as `admin@zoje.test` (or `shamsul@zoje.test`, the Owner), open Administration > Modules and switch on **Sales**
(its four features are on by default). On the phone sign out and in once afterwards so the Me tab reloads. The demo data and the demo
access levels exist after a fresh `seed_demo_company`. On a demo database made **before** Sales three steps are needed, in this order,
by the person who runs the test server: (1) migrate (the Sales migrations 0001 to 0003 and the Sales permissions); (2) `manage.py
seed_demo_sales` (tax rates, items, customers, quotations, invoices; it does nothing when tax rates already exist); (3) `manage.py
seed_demo_access_levels` (adds the Sales grants to Department Head, Branch Manager, Finance Officer, Sales Manager and Management,
creates the **Sales Executive** and **Sales Manager** levels, and gives them to `dhaka.sales`, `ctg.sales` and `sales.head`; it changes
nothing else, never touches `admin@` or the Owner, and prints `Added 0 grants and 0 level assignments.` on a second run). Without step 3
the demo accounts have no Sales menu and nearly every case below fails. Then restart the API, the worker and rebuild the web app.

**Dates.** Demo documents are dated relative to the day `seed_demo_sales` ran (the overdue invoice is 25 days late, the partly paid one is due in
about 18 days, the aging bucket). The reports default to the current year to date; if you test after 1 January, set the period to cover
the seed date, and the aging bucket of the overdue invoice moves from "1-30 days" to "31-60 days" about 6 days after the seed.

**Background checks.** Quotations expire from the background worker (every 6 hours). `jobs_worker --once` runs a periodic task only
when its interval has passed, so wherever a case says "run the check", run it directly on the test server instead of waiting:

`~/.cache/orgflow/testenv/run-check.sh quotations`

It uses the test server's database and settings and prints how many quotations it expired (a sent quotation whose "Valid until"
date is before today becomes Expired; its owner gets one notification "A quotation has expired", only if the owner may read that
quotation). Running it twice in a row prints `0` the second time. The script also keeps `budgets` and `advances` (Finance checks).

Reading rule for every role: a record outside your reach is "not found" (404, a page that says so), never "forbidden". A menu entry or
row appears only while the module, the feature behind it and the permission are all present. Server messages show next to the field or in
a banner.

Run the sections in the order below unless a row says otherwise. Amounts that depend on earlier steps are written relative to what
the page shows.

| Section | Depends on | Why |
|---|---|---|
| F (reports) | **Run F1 to F5, F7 and F8 first** (right after the module is switched on); **run F6 last**, after J | Its figures are for the untouched demo data; cases in A, C, D, E and G add or change documents. F6 itself adds a customer, a quotation and an invoice, so it would shift the numbers `PTY-00009` and `QUO-<year>-00014` of A3 and A8 |
| A (customers, own quotations) | nothing | Creates customer `PTY-00009` (A3) and quotation `QUO-<year>-00014` (A8); sections B, I and J reuse the customer |
| B (arithmetic) | A3 (the customer) | Each case is its own draft quotation for Test Garments Ltd |
| C (workflow) | nothing | C2 makes a draft invoice that D9 expects |
| D (heads) | C2 for D9; C7 changes quotation 05 | D2 to D6 use the demo draft invoice for Savar Knitwear |
| E (payments) | nothing | E2 to E6 use the overdue demo invoice; E9 reads the result of E5 and E6 |
| G (catalogue, settings) | nothing | G8 changes the invoice prefix to `BILL`; cases after it (and I2, J11) show `BILL-<year>-...` numbers |
| H (gates), I (files) | A (a quotation of yours) | I1 uses quotation 03; H3 to H6 switch features off and must be switched on again |
| J (phone) | A to I done, or the same accounts on the phone | J7 repeats A9 on the phone |

Rules to check on every screen (not repeated below): no page scrolls sideways at phone width (375 px) and dark mode stays readable; every
status is written in words; money has two decimals, thousands separators and the document's currency; documents open with the keyboard.

## Demo data you will use

| Item | Detail |
|---|---|
| Tax rates | VAT 15%, VAT 5% |
| Items | Products: Single-needle lockstitch machine (direct drive) (pcs, 48,500, VAT 15%), 4-thread overlock machine (pcs, 68,000, 15%), Flatlock / interlock machine (pcs, 92,000, 15%), Bartack machine (pcs, 265,000, 15%), Buttonhole machine (pcs, 320,000, 15%), Spare parts kit (kit, 12,500, 15%). Services: Annual service contract (year, 45,000, 15%), Installation and training (per day) (day, 9,000, 5%). Codes ITM-0001 to ITM-0008 in that order |
| Customers (6) | Gazipur Apparels Ltd. (30 days, PTY-00001), Savar Knitwear Ltd. (30, two contacts, PTY-00002), Narayanganj Garments Co. (45, PTY-00003), Ashulia Fashion Wear Ltd. (30, PTY-00004), Chattogram EPZ Textiles Ltd. (30, PTY-00005), Tongi Sweater Factory (15, PTY-00006) |
| Vendors (2) | ZOJE Sewing Machine Co., Ltd. (Head Office) (PTY-00007), Eastern Freight Forwarders Ltd. (PTY-00008): vendor only, so they cannot go on a quotation |
| Quotations `QUO-<year>-000nn`, in this order | 01 draft Mitu Das, Gazipur Apparels, 1,077,680.00. 02 draft Shirin Akter, Chattogram EPZ, 469,200.00. 03 **sent** Mitu, Savar Knitwear, 750,375.00 (valid 20 more days). 04 sent Nusrat Jahan, Ashulia Fashion Wear, 1,693,375.00 (valid 15 days). 05 sent Habib Rahman, Chattogram EPZ, 638,250.00 (valid 5 more days). 06 **accepted** Shakil Mahmud, Gazipur Apparels, 563,327.50. 07 accepted Shirin, Chattogram EPZ, 736,000.00. 08 declined Arman Hossain, Tongi Sweater Factory, 304,750.00. 09 **expired** Tania Sarker, Chattogram EPZ, 85,850.00. 10 **cancelled** Shakil, Savar Knitwear, 317,400.00. 11, 12, 13 **converted** (shown as "Invoiced"): Mitu 2,257,318.22, Shirin 641,263.00, Nusrat 1,446,125.00 |
| Invoices (numbers use the year they were issued) | `INV-<year>-00001` from quotation 11: **paid** in full (bank), 2,257,318.22. `...00002` from 12: **partly paid**, 320,631.50 paid (cheque) of 641,263.00, due in about 18 days. `...00003` from 13: **overdue** 25 days, 1,446,125.00, nothing paid (Narayanganj Garments Co., owner Nusrat Jahan). `...00004` made without a quotation, **issued** 3 days ago for Savar Knitwear, 189,750.00, due in 27 days (owner Arman Hossain). One **draft** invoice for Savar Knitwear (189,750.00, no number) |
| Owners with an account | Mitu Das `dhaka.sales`, Shirin Akter `ctg.sales`. Shakil, Nusrat, Arman, Habib and Tania have no sign-in. By office: Dhaka Office owns quotations 01, 03, 04, 06, 08, 10, 11, 13 and invoices 00001, 00003, 00004 and the draft; Chittagong Sales Office owns quotations 02, 05, 07, 09, 12 and invoice 00002 |
| Company on PDFs | ZOJE Sewing Machine Co., Ltd., Plot 14, Tejgaon Industrial Area, Dhaka 1208, BIN 000987654-0101, footer "Thank you for your business." (Sales settings) |

## Who can do what

Scopes: **own** = their own documents; **reports** = their own and those of the people below them; **department** = everyone in the
department in any office (by the department the owner worked in when the document was made); **branch** = everyone working in the office;
**organization** = all. Customers, vendors, items, tax rates and settings are organization-wide. The Administrator holds none of the Sales
permissions; the Owner holds all of them.

Emails end in `@zoje.test`; sections below write only the part before the `@`.

| Account (email) | Person | Sales rights | Can | Cannot |
|---|---|---|---|---|
| `dhaka.sales@zoje.test`, `ctg.sales@zoje.test` | Mitu Das, Shirin Akter | Sales Executive: customers view and manage; own quotations and invoices view and manage | Make and send own quotations, convert accepted ones, edit own draft invoices, add customers, contacts, notes, documents | Issue or void invoices, record payments, see others' documents, reports, settings |
| `sales.head@zoje.test` | Tanvir Ahmed, Head of Sales Bangladesh | Sales Manager: customers; quotations and invoices of himself and his reports (the four Dhaka sales executives): view, manage, issue; Sales report for them | Everything about their quotations and invoices, including issuing | Void invoices, record payments, items, tax rates, settings; the Chittagong people (a dotted line gives no access) |
| `intl.sales@zoje.test` | Haoran Lin, International Sales Director | Department Head (Sales, all offices): quotations and invoices view, manage, issue and void, and reports; plus the Sales Setup level: customers, items, tax rates, settings | Everything about the Sales department's documents (China, Dhaka, Chittagong), the catalogue and the settings | Record payments |
| `country.manager@zoje.test`, `ctg.manager@zoje.test` | Iftekhar Rahman, Mahbub Alam | Branch Manager: the same for their office (no catalogue or settings) | Manage, issue, void and report on their office's documents | The other offices; payments; settings |
| `finance@zoje.test` | Nasrin Sultana | Finance Officer: customers view; invoices view, payment record, reports, organization wide | See all invoices, record and reverse payments, reports | Quotations; make, issue or void invoices; settings |
| `md@zoje.test`, `chairman@zoje.test` | Mingyu Chen, Jianguo Zhou | Management: reports, organization wide | Read the four reports and export CSV | Any list or document |
| `hr.head@zoje.test` | Arif Hossain | Department Head level of HR & Admin (department scope only) | HR & Admin department documents (none exist) | Customers, items, tax rates and settings (those need the Sales Setup level, held only by `intl.sales`); other departments' documents |
| `service.manager@zoje.test`, `warehouse@zoje.test`, `finance.controller@zoje.test`, `it@zoje.test` | Department heads | Department Head of their own department (department scope only) | Their own department's documents (none exist) | Customers, items, tax rates and settings; other departments' documents |
| `accounts@zoje.test`, `hr.officer@zoje.test` | Ruma Begum, Lima Khatun | none | Nothing in Sales (no menu entry) | Everything |
| `service.engineer@zoje.test`, `store@zoje.test` | Sohel Rana, Kamrul Islam | none (Employee only) | Nothing in Sales (no menu entry) | Everything |
| `admin@zoje.test` | (no employee) | Administrator: installation management only | Switch the module and its features on or off | Any Sales page or data (403) |
| `shamsul@zoje.test` | (Owner, no employee) | every Sales permission | Everything, including issuing, voiding and recording payments | Nothing by permission |

## A. Sales executive: customers and own quotations (`dhaka.sales`, Mitu Das)

| # | Steps | Expected |
|---|---|---|
| A1 | Open Customers and vendors [`GET /sales/parties`]. Filter Vendors; filter Customers; search `gazipur`, then `PTY-00003` | 8 records; vendors: 2 (ZOJE Sewing Machine Co., Ltd. (Head Office), Eastern Freight Forwarders Ltd.); customers: 6; each search finds its record; the list shows the primary contact |
| A2 | Add a customer: name `Test Garments Ltd`, phone `01712345678` [`POST /sales/parties`] | Refused with a message on the phone field ("Use an international number such as +8801712345678") |
| A3 | Repeat with phone `+8801712345678`, email `Buy@Test.example`, country Bangladesh, payment terms 20 | Saved as code `PTY-00009`, email stored in lower case, role Customer; the record opens |
| A4 | On it add contact `Rahim` (title Buyer), then `Karim`; make Karim the primary one; delete Rahim [`/contacts`] | The first contact was primary; after the change only Karim is primary; Rahim is gone |
| A5 | Add the note `Met at the trade fair`; add a second note [`/notes`] | Notes appear newest first; there is no edit or delete |
| A6 | Attach a PDF to the customer [upload, then `POST /documents`]; open it; then remove it | It downloads; after removal it is gone from the list and cannot be downloaded |
| A7 | Open Activity of Savar Knitwear Ltd. [`/activity`] | Shows only what you may see: quotation 03 (yours) with its history (draft, sent). Quotation 10 belongs to Shakil Mahmud and the two invoices of Savar Knitwear to Arman Hossain, so they are **not** listed |
| A8 | Make a quotation for Test Garments Ltd: line Spare parts kit, quantity 2 [`POST /sales/quotations`] | Number `QUO-<year>-00014`, status Draft, valid until 30 days after today, owner you, unit price 12,500.00 and VAT 15% filled from the item. Subtotal 25,000.00, tax 3,750.00, total **28,750.00** |
| A9 | Edit the draft: add a second line "Delivery", quantity 1, price 500, no tax; document discount 10% [`PATCH`] | Subtotal 25,500.00, discount 2,550.00, tax 3,375.00 (15% of 25,000 - 2,500 = 22,500), total **26,325.00**. The first line's tax is 3,375.00 and the second 0.00 |
| A10 | Download the PDF [`GET .../pdf`] | A4 PDF with the company details, "QUOTATION", the number, "Prepared for" the customer, the two lines, the discount, the VAT line and the total. While the status is Draft the page carries a "DRAFT" mark |
| A11 | Send it; then try to change the notes [`POST /send`, `PATCH`] | Status Sent; the change is refused (409) with "A sent quotation cannot do this." (the screen offers no Edit on a sent quotation; the message appears only through the API) |
| A12 | Accept it with the note "By phone"; open the history | Status Accepted; history lists draft, sent, accepted with your name and the note |
| A13 | Convert it [`POST /convert`] | A draft invoice appears with no number, the same lines and total 26,325.00; the quotation shows **Invoiced** (status `converted`) and links to it. Converting again is refused |
| A14 | Edit the draft invoice (change a note); look for Issue | You can edit; there is **no** Issue button and `POST .../issue` answers 403 |
| A15 | Delete that draft invoice | It disappears; the quotation is Accepted again and can be converted again |
| A16 | Open quotation 02 (Shirin's) by its address [`GET /sales/quotations/<id>`] | "Not found". The list contains only quotations 01, 03, 11 and your new one |
| A17 | Try Reports and Settings | No menu entry; the routes answer 403 |

## B. Line arithmetic you can check by hand (`dhaka.sales`, on new draft quotations; each case on its own quotation)

| # | Lines and discounts | Expected |
|---|---|---|
| B1 | Free line "Lamp", quantity 3, price 33.33, line discount 10 percent, tax VAT 15% | Line amount 89.99 (99.99 less 10.00); tax 13.50; total **103.49** |
| B2 | Two free lines, each quantity 1, price 0.10, tax VAT 15% | Tax 0.02 on each line; tax total **0.04**; total 0.24 |
| B3 | Free lines of 100, 200 and 300 (VAT 15% each), document discount 10 percent | Document discount 60.00; tax 81.00; total **621.00** |
| B4 | Free lines of 33.33, 33.33 and 33.34, document discount 10 (amount), no tax | Total 90.00; the three shares are 3.33, 3.33 and 3.34 (check on the PDF or the line detail) |
| B5 | Quantity 1.5, price 10.01, discount 0.02, tax VAT 5% | Gross 15.02, amount 15.00, tax 0.75, total **15.75** |
| B6 | Try quantity 0; a discount larger than the line; a percentage of 120; a price with three decimals; no lines | Each is refused with a message on the field |
| B7 | Three free lines of 70, 40 and 10 (VAT 15% on the first, none on the others is fine), document discount 40 (amount) | The shares are **23.34, 13.33 and 3.33** (the extra cent goes to the earlier line when remainders are equal); they add up to 40.00; total 80.00 plus the tax on the first line. The editor's live totals and the saved totals are the same |
| B8 | Choose currency USD on one quotation | The totals show USD; it appears in reports under USD, never added to BDT |

## C. Quotation workflow (`ctg.sales`, Shirin Akter)

| # | Steps | Expected |
|---|---|---|
| C1 | Open your quotations | 02 (Draft), 07 (Accepted), 12 (Invoiced) |
| C2 | Open 07 (accepted) and convert it | A draft invoice for Chattogram EPZ Textiles Ltd., 736,000.00; quotation 07 is Invoiced |
| C3 | Open 02 (draft): edit a line quantity; send it; then choose Revise | A new draft with the next number, "Revision of QUO-...-00002"; the old one is Cancelled with "Replaced by ..." in its history |
| C4 | Cancel the new draft; make another quotation | The cancelled number is **not** used again (the next number is one higher) |
| C5 | Open 12 (Invoiced) | No edit, send or cancel actions; it links to its invoice |
| C6 | As `ctg.manager` open 09 (expired, Tania Sarker) and 05 (sent, Habib Rahman) | 09 shows Expired and offers Revise only; 05 shows Sent with Record acceptance, Record decline, Cancel quotation and Revise |
| C7 | As `ctg.manager` choose Record acceptance on 05 | It becomes Accepted. (Past its valid-until date it would refuse: "past its valid until date") |
| C8 | Expiry (needs time). Quotation 03 (owner `dhaka.sales`) is valid until 20 days after the day the data was created (read "Valid until" on the page); quotation 04 (Nusrat Jahan, no account) until 15 days. On the first day **after** that date, run `~/.cache/orgflow/testenv/run-check.sh quotations` (the worker also does this every 6 hours, so it may already be done; the script then prints `0`) | End state, whichever ran first: 03 shows **Expired** (04 too, but nobody is told, its owner has no account), and `dhaka.sales` has exactly **one** notification "A quotation has expired" that opens it. Running the script again prints `0` and sends nothing more. Quotation 05 is Accepted since C7 and is not expired. To test earlier, as `dhaka.sales` make a quotation valid until today, send it, and run the script the next day |
| C9 | As `intl.sales`: open quotation 08 (declined, Arman Hossain, Tongi Sweater Factory); in Customers deactivate Tongi Sweater Factory; then choose Revise on 08 | Refused with the message "This customer is no longer active." in a banner at the top of the page (the action has no customer field); no new quotation appears. Activate the customer again afterwards |

## D. Heads: documents in their scope (`intl.sales`, `sales.head`, `ctg.manager`, `country.manager`)

| # | Account and steps | Expected |
|---|---|---|
| D1 | `intl.sales` opens Quotations and Invoices | All 13 demo quotations and the 5 demo invoices (the Sales department, all offices), plus what sections A to C added (owners in the Sales department). `sales.head` sees only the Dhaka sales executives' documents: quotations 01, 03, 04, 06, 08, 10, 11, 13 and invoices 00001, 00003, 00004 and the draft |
| D2 | `intl.sales` opens the draft invoice (Savar Knitwear) and chooses Issue | Number `INV-<year>-` the next one (after the demo ones), issue date today, due date today + 30 days, status Issued |
| D3 | Try to edit it, change a line, delete it [`PATCH`, `DELETE`] | No edit or delete action; the server refuses with "An issued invoice cannot do this." (409; the message appears only through the API). Notes and lines stay as they were |
| D4 | Download its PDF | "INVOICE", the number, the due date, "Balance due" equal to the total, no DRAFT or VOID mark |
| D5 | Void it with the reason "Wrong customer" | Status Void, the reason shown, number kept; the PDF shows VOID and the reason |
| D6 | Copy the void invoice; issue the copy | A new draft with the same lines; issued, it gets the **next** number (the voided number is not reused) |
| D7 | Open the partly paid demo invoice (from quotation 12) | There is **no** Void button while payments exist. Through the API, `POST .../void` is refused: "This invoice has payments. Reverse them before voiding it." (reverse the payments first, as `finance`; the API call must also carry a `reason`, or it is refused for that first) |
| D8 | `intl.sales` tries to record a payment | No such action; `POST .../payments` answers 403 |
| D9 | `ctg.manager` opens Quotations and Invoices | Quotations 02, 05, 07, 09, 12 (the office's owners Shirin, Habib, Tania), plus the ones C3 and C4 made (the revision of 02, and the quotation from C4); invoices: Shirin's one from quotation 12 (and the draft case C2 made) |
| D10 | `ctg.manager` opens quotation 04 (Nusrat Jahan, Dhaka) by its address | Not found |
| D11 | `country.manager` opens Invoices | Only Dhaka invoices: `...00001` (Paid), `...00003` (the overdue one from quotation 13: Overdue, 25 days late, balance 1,446,125.00), `...00004` (Issued) and the draft invoice (or, after D2, its number); not Shirin's `...00002` |
| D12 | `ctg.manager`: API only (no Settings entry exists for this account on the web or the phone): `GET /sales/items`, `GET /sales/tax-rates`, `POST /sales/items`, `GET /sales/settings` | The two lists are readable (document makers); creating an item and reading settings are refused (403) |
| D13 | `intl.sales` opens Home on the **web** | A card "Open quotations" lists the sent quotations 03, 04 (05 too until C7 accepts it; plus any you sent) with the link "See all quotations (N waiting for an answer)"; the card disappears when none is sent. The phone Home has no such card (only "Overdue invoices") |

## E. Finance Officer: payments and receivables (`finance`, Nasrin Sultana)

| # | Steps | Expected |
|---|---|---|
| E1 | Open Invoices | All invoices (5 demo ones, including the draft and anything made), with status words: Paid, Partly paid, Overdue, Issued, Draft |
| E2 | Open the overdue invoice (Narayanganj Garments Co., 1,446,125.00) and record a payment of 400,000 by bank, reference `TT-77`, today | Paid 400,000.00, balance 1,046,125.00; the stored state is Partly paid, but the page still shows **Overdue** because the due date has passed; the history shows the change |
| E3 | Try to record 1,046,125.01 | Refused: "The amount is more than is still owed (1,046,125.00)" (`OVERPAYMENT`); nothing changes |
| E4 | Try a future date; try a date before the invoice date; method `bitcoin`; amount 0 | Each is refused with a message on its field |
| E5 | Record 1,046,125.00 cash | Status **Paid**, balance 0.00; no more payments are accepted ("paid in full") |
| E6 | Reverse the 1,046,125.00 payment with the reason "Cheque bounced" | A reversing entry (-1,046,125.00) appears; the original is marked reversed and unchanged; the invoice has a balance of 1,046,125.00 again (shown as Overdue) |
| E6a | Repeat E6 on the phone or web a second time with another payment (record 1,000, reverse it) | The reversal works every time and never shows a server error; the server runs under its restricted database role, which cannot change a payment row, so this proves reversals are new entries |
| E7 | Try to reverse the same payment again, or the reversal | Refused ("already reversed", "a reversal cannot be reversed") |
| E8 | Try to void, edit or issue an invoice; open Quotations | No actions; the routes answer 403; no Quotations menu entry |
| E9 | Open Reports > Receivables by age | Customer rows by bucket: Narayanganj Garments Co. in "1-30 days" with its remaining balance; Chattogram EPZ Textiles Ltd. and Savar Knitwear Ltd. in "Not yet due"; totals per currency |
| E10 | After E2 to E6 open customer Narayanganj Garments Co. > Activity | Invoice events and the payment events of E2, E5, E6 and the reversal, newest first. No quotation events: `finance` holds no quotation right (the quotation behind the invoice is not listed) |

## F. Management: reports only (`md`, `chairman`)

Numbers assume the untouched demo data and no cases above run first (otherwise they differ by what those cases changed).

| # | Steps | Expected |
|---|---|---|
| F1 | Open Reports > Quotations, group by status | draft 2, sent 3, accepted 2, declined 1, expired 1, cancelled 1, **Invoiced** 3 (the status `converted`). Summary: 10 sent, 5 accepted (accepted or converted), **acceptance 50.0%**, 3 invoiced, **conversion 30.0%** |
| F2 | Group by salesperson, then by month | Counts per owner: Mitu 3, Shirin 3, Shakil 2, Nusrat 2, Arman 1, Habib 1, Tania 1 (13 in all); the month list covers the last months |
| F3 | Reports > Invoices, group by status | issued 1, partly paid 1, paid 1, overdue 1 (drafts are not in reports). Totals (BDT): 4 invoices, total 4,534,456.22, paid 2,577,949.72, balance 1,956,506.50, **overdue 1,446,125.00** |
| F4 | Reports > Receivables by age | Not yet due 510,381.50 (320,631.50 + 189,750.00); **1-30 days 1,446,125.00**; others 0; total 1,956,506.50 |
| F5 | Reports > Sales by month, then by item | Months list the invoices by issue month with subtotal, discount, tax and total (on data seeded in December: October 1 invoice, November 1, December 2); items list quantity and amount before tax, biggest first (Single-needle lockstitch machine first: quantity 65, amount 3,142,682.19, then 4-thread overlock machine: 8, 533,120.00); no void invoices |
| F6 (run last, after J) | Export each report as CSV | A file downloads; the header row is present; a customer named `=HYPERLINK("x")` (as `dhaka.sales` create the customer and a quotation, convert it after acceptance; then as `sales.head` issue the draft invoice, because drafts are not in reports and `dhaka.sales` cannot issue) appears with a leading apostrophe |
| F7 | Open Quotations, Invoices, Customers | No menu entries; the routes answer 403 |
| F8 | `ctg.manager` opens Reports | Only the office's documents are counted (quotation report shows 5 quotations: summary 4 sent, 2 accepted, acceptance 50.0%, 1 invoiced, conversion 25.0%) |

## G. Catalogue, tax rates and settings (`intl.sales`, `hr.head`)

| # | Steps | Expected |
|---|---|---|
| G1 | Add item `Hosting`, unit `Month`, price 500, service, no code | Code `ITM-0009` given; unit stored as `month` |
| G2 | Change the Single-needle lockstitch machine's price to 50,000; open an old quotation line with that machine | The old document keeps 48,500.00; a new quotation takes 50,000.00 |
| G3 | Make an item inactive | It is no longer offered for new lines; an existing draft that has it keeps it |
| G4 | Delete an item that is on a document; delete one that is not | First refused ("on a document, make it inactive"); second deleted |
| G5 | Add tax rate `Zero` 0%; add `zero` again; add 101% | Second refused (name exists); third refused (0 to 100) |
| G6 | Change VAT 15% to 10%; open an old quotation | The old document still shows 15%; new lines use 10% |
| G7 | Delete VAT 15% | Refused: in use; make it inactive instead |
| G8 | Settings: invoice prefix `bill`, width 6; make and issue an invoice | Number `BILL-<year>-` followed by six digits continuing the sequence (not restarting); the example under the field shows the new format |
| G8a | Add item `Special` and type the code `ITM-0011` yourself; then add two items without a code | The first is saved with your code; the next two get free codes (`ITM-0010`, then `ITM-0012`): a code taken by hand is skipped, never a permanent error |
| G9 | Settings: prefix `9X`, prefix of 15 letters, width 2 or 9 | Each refused |
| G10 | Settings: company name, address, tax id, footer, default terms; download a quotation PDF | The new company details and footer appear; the default terms are used by new documents |
| G11 | `hr.head` opens Items, Tax rates, Settings, Quotations | Catalogue and settings work; the quotation list is empty (the HR & Admin department has none) |

## H. Access checks and gates

| # | Steps | Expected |
|---|---|---|
| H1 | `admin` opens the Sales pages and routes (parties, quotations, invoices, reports, settings, items) | Every one answers 403; the Modules page can switch Sales and its features |
| H2 | `store`, `service.engineer`, `accounts` and `hr.officer` look for Sales | No menu entry; every route answers 403 |
| H3 | Switch off the Sales feature **Invoices** (Administration > Modules) | Invoice pages and routes answer "feature off" (403); the invoice, aging and sales reports and their CSV also answer 403 (the quotation report still works); a customer's Activity lists quotations only; Convert is refused |
| H4 | Switch it on; switch off **Quotations** | Quotation pages, the quotation report and the expiry job stop; invoices work and the invoice reports work; a customer's Activity lists invoices and payments only; related documents of quotations cannot be opened |
| H5 | Switch off the Sales module | Every Sales page and route says the module is off (403); the data stays; switching on restores it |
| H6 | Switch off **Customers and vendors** | Refused: Quotations and Invoices need it (switch them off first) |
| H6a | With **Invoices** off, `md` opens Reports | Only the quotation report is offered; the others are not listed |
| H7 | A document owned by someone else, opened by its address | Not found (never "forbidden") |

## I. Related documents (files)

| # | Steps | Expected |
|---|---|---|
| I1 | `dhaka.sales` attaches a PDF to quotation 03, `intl.sales` opens it | Downloads for both; `ctg.sales` gets "not found" for the file address |
| I2 | Attach a document to an **issued** invoice (as `intl.sales`) | Allowed; the invoice itself is unchanged |
| I3 | Attach a file uploaded for another purpose (for example an HR document) | Refused |
| I4 | Remove the document | It is gone and cannot be downloaded by anyone |
| I4a | As `dhaka.sales` attach a PDF to a draft invoice, then delete the draft invoice | The draft is deleted; the file can no longer be downloaded by anyone (its stored content is removed with it) |
| I5 | Switch off the Quotations feature; open the file address of a quotation document | Refused until the feature is on again |

## J. Android phone (same accounts; every section above can also run on the phone)

The phone has the same Sales screens as the web for the same rights: Me tab > **Sales** (Customers and vendors, Quotations, Invoices,
Sales reports, Sales settings, each only with its right), and the Home card **Overdue invoices** (only while one is overdue). Sections A
to I run on the phone with the same expected results; the cases below cover what is different on a phone.

| # | Account | Steps | Expected |
|---|---|---|---|
| J1 | `dhaka.sales` | Me tab | Sales section with Customers and vendors and Quotations and Invoices; no Sales reports, no Sales settings |
| J2 | `admin`, `store`, `hr.officer` | Me tab | No Sales section; opening a Sales screen by its link shows "You do not have permission to open this page." |
| J3 | `country.manager` | Home | Card **Overdue invoices** lists the Narayanganj Garments Co. invoice with "Overdue · 25 days late" (N grows each day) and its balance; the card is absent for `dhaka.sales` (none of hers is overdue) |
| J4 | `dhaka.sales` | Customers > Savar Knitwear Ltd.: tap the phone number, then a contact's Email and Call rows | The phone app opens with the number; the mail app opens with the address |
| J5 | `dhaka.sales` | Customers > + New customer or vendor: switch off "Is a customer" and save | "Choose customer, vendor or both." under the switches; nothing is saved |
| J6 | `dhaka.sales` | On Test Garments Ltd: Notes tab, add a note; Documents tab, attach a PDF from Files; open it; Remove (confirm) | The note appears with your name and has no edit; the PDF opens in the share sheet; after removal it is gone |
| J7 | `dhaka.sales` | New quotation from the customer's page: line 1 Spare parts kit, quantity 2; line 2 "Delivery", price 500; whole-document discount Percent 10 | Each line shows its total while you type in the sheet; **Totals while you edit** shows subtotal 25,500.00, discount 2,550.00, tax 3,375.00, total **26,325.00** (case A9) |
| J8 | `dhaka.sales` | Save draft, then open it | The quotation shows the same totals as saved by the server; Edit, Send, Cancel quotation and Share PDF are offered |
| J9 | `dhaka.sales` | Share PDF | The system share sheet opens with `QUO-<year>-000nn.pdf`; after sign-out no copy stays in the app |
| J10 | `dhaka.sales` | Send; Record acceptance (type a note in the dialog); Convert to invoice | Each step asks for confirmation where the web does; Convert opens the **Draft invoice** with the same lines and total; there is no Issue button (no right) |
| J11 | `sales.head` | Open that draft invoice (his report's); Issue (confirm) | The invoice gets `INV-<year>-…`; Edit disappears; Share PDF appears |
| J12 | `finance` | Invoices > the issued invoice > Record payment | Amount is prefilled with the balance; a payment of 1,000 by Cash makes it **Partly paid**; recording more than the balance shows the server's message under Amount |
| J13 | `finance` | Payments: Reverse (the confirm button stays off until a reason is typed) | A reversal row appears and the original is marked Reversed; the balance goes back up |
| J14 | `intl.sales` | Void invoice on an invoice with no payments | The confirm button stays off until a reason is typed; afterwards the page says "This invoice is void." with the reason, and keeps the number |
| J15 | `md` | Me > Sales reports: each report kind, Share CSV | Rates show on the quotation report; currencies are on separate rows; Share CSV opens the share sheet with the CSV text |
| J16 | `intl.sales` | Me > Sales settings: Documents tab (change the invoice prefix), Items tab (open a used item), Tax rates tab | Saving shows "Saved." and the example number changes; a used item says it is on documents and offers no Remove; a tax rate can be added and switched off |
| J17 | `hr.head` | Sales settings | All three tabs; Quotations show none |
| J18 | `finance` | Invoice > Record payment, read the date field | The payment date is **today in the organization's time zone**, even when the phone's own date is a day ahead; saving it is accepted (no "cannot be in the future") |
| J19 | `md` | Me > Sales reports | The year of the default period is the organization's current year |
| J20 | any | Switch the phone to dark mode and back | Every Sales screen stays readable; every status is written in words |

## Notes on dependencies between cases

- A3 creates `PTY-00009`; B, I and J use it. A8 creates `QUO-<year>-00014`; A9 to A15 continue with it.
- C2 creates a draft invoice that D9 lists. D2 issues the demo draft invoice, so D5 and D6 follow it, and later invoice numbers shift by one.
- E2 to E6 change the overdue demo invoice; F3 and F4, E9 and J3 describe it **before** E2 (after E5 it is Paid, after E6 it is Overdue again).
- G8 changes the invoice prefix to `BILL`; undo it (prefix `INV`) before sections that quote `INV-` numbers, or read them as `BILL-`.
- E10 reads the payments made in E2 to E6. F6 runs last (it adds a customer, a quotation and an invoice).
- H3 to H6 switch features off: switch them on again before the next case.

## What the computer already checks (for the record, not a replacement for the steps above)

Line arithmetic table (rounding, shares of a document discount, tax per line); numbering under 6 parallel requests, at the year boundary
of the organization zone and after cancel, void and deleted drafts; issued invoices refused for edits and deletes in the service **and in
the database**; payments append-only for the runtime role; void rules; conversion and re-opening; payment status, overpayment, reversal; overdue and
the aging buckets; expiry once; PDF with 60 lines (several pages, header on each) and escaping; scopes and 404s; the Administrator sees nothing; module and
feature gates (API, service, job, files); CSV formula safety; every route in the authorization matrix (about 300 cases); the same number of queries for lists, the item and tax-rate catalogue and
reports whatever the row count; payment reversal under the restricted database role; two payments or two reversals at once; the tie rule of document-discount shares; frozen void invoices and lines that cannot leave an issued invoice; reports and activity following the feature switches.

## Limits you will notice (by design, not bugs)

- A sent quotation cannot be edited; revise it. An issued invoice cannot be edited; void it (no payments) and copy it.
- Overdue is computed from the due date; there is no stored "overdue" and no reminder notice for overdue invoices.
- PDF text is plain Helvetica: characters outside Western European letters (for example Bengali) print as `?`.
- Reports and aging show today's balances only; amounts in different currencies are never added together.
- Customers and vendors are shared records for everyone with customer rights; quotations and invoices follow the owner's department and branch.
- Prices are exclusive of tax; there is no credit note, recurring invoice or e-mail delivery.
