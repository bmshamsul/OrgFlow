# Test cases: Phase 6, Sales (customers and vendors, quotations, invoices, payments, PDFs, reports) by role

Test server: the web address in `~/Desktop/OrgFlow-test-environment.txt` (also the Android server address). Company: Meghna
Trading Ltd., currency BDT, amounts written `BDT 8,050.00`. Passwords are in that file; every email ends with `@meghna.test`.

**What exists now.** This hand-over contains the Sales **backend** (58 API operations, PDFs, reports, demo data). The web and Android
screens follow in the next steps. Every case below names the screen action and, in brackets, the API route behind it, so the cases run
on the screens when they land and today against the API with any REST client (sign in with `POST /auth/token`, send
`Authorization: Bearer ...`). A case passes only if the *result* matches; the route is a hint, not part of the expectation.

Before testing, sign in as `admin`, open Administration > Modules and switch on **Sales** (its four features are on by default).
The demo data exists after a fresh `seed_demo_company`, or after `seed_demo_sales` on an existing demo database (it does nothing when
tax rates already exist). Quotations expire from the background worker (every 6 hours); `jobs_worker --once` runs it only when its
interval has passed.

Reading rule for every role: a record outside your reach is "not found" (404, a page that says so), never "forbidden". A menu entry or
row appears only while the module, the feature behind it and the permission are all present. Server messages show next to the field or in
a banner.

Run the sections in order (A, B, C ...): later cases use records the earlier ones create. Amounts that depend on earlier steps are written
relative to what the page shows.

Rules to check on every screen (not repeated below): no page scrolls sideways at phone width (375 px) and dark mode stays readable; every
status is written in words; money has two decimals, thousands separators and the document's currency; documents open with the keyboard.

## Demo data you will use

| Item | Detail |
|---|---|
| Tax rates | VAT 15%, VAT 5% |
| Items | Services: Consulting (hour, 3,500, VAT 15%), Website design (project, 85,000, 15%), Annual maintenance (year, 24,000, 15%), Training day (day, 12,000, 5%). Products: Laptop (pcs, 78,000, 15%), Office chair (pcs, 9,500, 15%), Printer paper (box, 1,400, 5%), Wi-Fi router (pcs, 6,800, 15%). Codes ITM-0001 to ITM-0008 |
| Customers (6) | Dhaka: Padma Textiles Ltd. (30 days), Jamuna Foods (15 days, two contacts). Chattogram: Karnaphuli Shipping (45), Port City Hardware (30). Sylhet: Surma Tea Estates (30), Sylhet Print House (15). Codes PTY-00001 to PTY-00006 |
| Vendors (2) | Dhaka Office Supplies (PTY-00007), Chattogram Cables (PTY-00008): vendor only, so they cannot go on a quotation |
| Quotations `QUO-<year>-000nn`, in this order | 01 draft Mitu Das, Padma, 62,177.50. 02 draft Shirin Akter, Karnaphuli, 269,100.00. 03 **sent** Mitu, Jamuna, 112,815.00. 04 sent Mamun Mia, Surma, 153,870.00. 05 sent Habib Rahman, Port City, 102,500.00 (valid 5 more days). 06 **accepted** Shakil Mahmud, Padma, 450,215.80. 07 accepted Shirin, Port City, 96,600.00. 08 declined Poly Rani, Print House, 97,750.00. 09 **expired** Tania Sarker, Karnaphuli, 61,950.00. 10 **cancelled** Shakil, Jamuna, 131,100.00. 11, 12, 13 **converted**: Mitu 86,250.00, Shirin 206,466.40, Mamun 92,400.00 |
| Invoices (numbers use the year they were issued) | From quotation 11: **paid** in full (bank), 86,250.00. From 12: **partly paid**, 103,233.20 paid (cheque) of 206,466.40, due in about 33 days. From 13: **overdue** about 40 days, 92,400.00, nothing paid (Surma Tea Estates). One invoice made without a quotation, **issued** 3 days ago for Jamuna Foods, 30,800.00, due in 12 days (owner Shakil Mahmud). One **draft** invoice for Jamuna Foods (30,800.00, no number) |
| Owners with an account | Mitu Das `ho.sales`, Shirin Akter `ctg.sales`, Mamun Mia `syl.sales`. Shakil, Habib, Tania, Poly have no sign-in |
| Company on PDFs | Meghna Trading Ltd., Gulshan-1 Dhaka, tax id, footer "Thank you for your business." (Sales settings) |

## Who can do what

Scopes: **own** = their own documents; **department** = everyone in the department in any branch (by the department the owner worked in
when the document was made); **branch** = everyone working there; **organization** = all. Customers, vendors, items, tax rates and
settings are organization-wide. The Administrator holds none of the Sales permissions.

| Account | Person | Sales rights | Can | Cannot |
|---|---|---|---|---|
| `ho.sales` | Mitu Das | Sales Executive: customers view and manage; own quotations and invoices view and manage | Make and send own quotations, convert accepted ones, edit own draft invoices, add customers, contacts, notes, documents | Issue or void invoices, record payments, see others' documents, reports, settings |
| `ctg.sales`, `syl.sales` | Shirin Akter, Mamun Mia | Sales Executive | The same for their own documents | The same |
| `sales.head` | Tanvir Ahmed | Department Head: quotations and invoices view, manage, issue and void, and reports in the Sales department; customers; items, tax rates, settings | Everything about the department's documents, the catalogue and the settings | Record payments |
| `ctg.manager`, `syl.manager` | Mahbub Alam, Anwar Hossain | Branch Manager: the same for their branch (no catalogue or settings) | Manage, issue, void and report on branch documents | Other branches; payments; settings |
| `finance`, `payroll` | Jahid Hasan, Ruma Begum | Finance Officer: customers view; invoices view, payment record, reports, organization wide | See all invoices, record and reverse payments, reports | Quotations; make, issue or void invoices; settings |
| `md`, `chairman` | Farida Rahman, Kamal Chowdhury | Management: reports, organization wide | Read the four reports and export CSV | Any list or document |
| `hr.head` | Arif Hossain | Department Head level of the HR department | Catalogue, tax rates and settings (organization-wide grants); HR department documents (none exist) | Other departments' documents |
| `admin` | (no employee) | Administrator: installation management only | Switch the module and its features on or off | Any Sales page or data (403) |
| `ctg.ops`, `ctg.salesmanager` | Jamal Uddin, Rafiq Islam | none | Nothing in Sales (no menu entry) | Everything |

## A. Sales executive: customers and own quotations (`ho.sales`)

| # | Steps | Expected |
|---|---|---|
| A1 | Open Customers and vendors [`GET /sales/parties`]. Filter Vendors; filter Customers; search `mill`, then `PTY-00003` | 8 records; vendors: 2 (Dhaka Office Supplies, Chattogram Cables); customers: 6; each search finds its record; the list shows the primary contact |
| A2 | Add a customer: name `Test Garments Ltd`, phone `01712345678` [`POST /sales/parties`] | Refused with a message on the phone field ("Use an international number such as +8801712345678") |
| A3 | Repeat with phone `+8801712345678`, email `Buy@Test.example`, country Bangladesh, payment terms 20 | Saved as code `PTY-00009`, email stored in lower case, role Customer; the record opens |
| A4 | On it add contact `Rahim` (title Buyer), then `Karim`; make Karim the primary one; delete Rahim [`/contacts`] | The first contact was primary; after the change only Karim is primary; Rahim is gone |
| A5 | Add the note `Met at the trade fair`; add a second note [`/notes`] | Notes appear newest first; there is no edit or delete |
| A6 | Attach a PDF to the customer [upload, then `POST /documents`]; open it; then remove it | It downloads; after removal it is gone from the list and cannot be downloaded |
| A7 | Open Activity of Jamuna Foods [`/activity`] | Shows only what you may see: quotation 03 (yours) with its history (draft, sent). Quotation 10 and the two invoices of Jamuna Foods belong to Shakil Mahmud, so they are **not** listed |
| A8 | Make a quotation for Test Garments Ltd: line Consulting, quantity 2 [`POST /sales/quotations`] | Number `QUO-<year>-00014`, status Draft, valid until 30 days after today, owner you, unit price 3,500.00 and VAT 15% filled from the item. Subtotal 7,000.00, tax 1,050.00, total **8,050.00** |
| A9 | Edit the draft: add a second line "Delivery", quantity 1, price 500, no tax; document discount 10% [`PATCH`] | Subtotal 7,500.00, discount 750.00, tax 945.00 (15% of 7,000 - 700 = 6,300), total **7,695.00**. The first line's tax is 945.00 and the second 0.00 |
| A10 | Download the PDF [`GET .../pdf`] | A4 PDF with the company details, "QUOTATION", the number, "Prepared for" the customer, the two lines, the discount, the VAT line and the total. While the status is Draft the page carries a "DRAFT" mark |
| A11 | Send it; then try to change the notes [`POST /send`, `PATCH`] | Status Sent; the change is refused with a message that a sent quotation cannot change (409) |
| A12 | Accept it with the note "By phone"; open the history | Status Accepted; history lists draft, sent, accepted with your name and the note |
| A13 | Convert it [`POST /convert`] | A draft invoice appears with no number, the same lines and total 7,695.00; the quotation shows Converted and links to it. Converting again is refused |
| A14 | Edit the draft invoice (change a note); look for Issue | You can edit; there is **no** Issue button and `POST .../issue` answers 403 |
| A15 | Delete that draft invoice | It disappears; the quotation is Accepted again and can be converted again |
| A16 | Open quotation 02 (Shirin's) by its address [`GET /sales/quotations/<id>`] | "Not found". The list contains only quotations 01, 03, 11 and your new one |
| A17 | Try Reports and Settings | No menu entry; the routes answer 403 |

## B. Line arithmetic you can check by hand (`ho.sales`, on new draft quotations; each case on its own quotation)

| # | Lines and discounts | Expected |
|---|---|---|
| B1 | Free line "Lamp", quantity 3, price 33.33, line discount 10 percent, tax VAT 15% | Line amount 89.99 (99.99 less 10.00); tax 13.50; total **103.49** |
| B2 | Two free lines, each quantity 1, price 0.10, tax VAT 15% | Tax 0.02 on each line; tax total **0.04**; total 0.24 |
| B3 | Free lines of 100, 200 and 300 (VAT 15% each), document discount 10 percent | Document discount 60.00; tax 81.00; total **621.00** |
| B4 | Free lines of 33.33, 33.33 and 33.34, document discount 10 (amount), no tax | Total 90.00; the three shares are 3.33, 3.33 and 3.34 (check on the PDF or the line detail) |
| B5 | Quantity 1.5, price 10.01, discount 0.02, tax VAT 5% | Gross 15.02, amount 15.00, tax 0.75, total **15.75** |
| B6 | Try quantity 0; a discount larger than the line; a percentage of 120; a price with three decimals; no lines | Each is refused with a message on the field |
| B7 | Choose currency USD on one quotation | The totals show USD; it appears in reports under USD, never added to BDT |

## C. Quotation workflow (`ctg.sales`)

| # | Steps | Expected |
|---|---|---|
| C1 | Open your quotations | 02 (Draft), 07 (Accepted), 12 (Converted) |
| C2 | Open 07 (accepted) and convert it | A draft invoice for Port City Hardware, 96,600.00; quotation 07 is Converted |
| C3 | Open 02 (draft): edit a line quantity; send it; then choose Revise | A new draft with the next number, "Revision of QUO-...-00002"; the old one is Cancelled with "Replaced by ..." in its history |
| C4 | Cancel the new draft; make another quotation | The cancelled number is **not** used again (the next number is one higher) |
| C5 | Open 12 (converted) | No edit, send or cancel actions; it links to its invoice |
| C6 | As `ctg.manager` open 09 (expired, Tania Sarker) and 05 (sent) | 09 shows Expired and offers Revise only; 05 shows Sent with Accept, Decline, Cancel, Revise |
| C7 | As `ctg.manager` accept 05 | It becomes Accepted. (Past its valid-until date it would refuse: "past its valid until date") |
| C8 | Expiry (needs time): make a quotation valid until today, send it, wait for the next worker run after midnight (or run `jobs_worker --once` on the day after) | It becomes Expired and the owner gets one notification "A quotation has expired" linking to it; running the job again sends nothing more. Quotation 04 (valid 15 days) expires after that many days |

## D. Heads: documents in their scope (`sales.head`, `ctg.manager`, `syl.manager`)

| # | Account and steps | Expected |
|---|---|---|
| D1 | `sales.head` opens Quotations and Invoices | All 13 demo quotations and the 5 demo invoices (the Sales department), plus anything you made |
| D2 | `sales.head` opens the draft invoice (Jamuna Foods) and chooses Issue | Number `INV-<year>-` the next one (after the demo ones), issue date today, due date today + 15 days, status Issued |
| D3 | Try to edit it, change a line, delete it [`PATCH`, `DELETE`] | No edit or delete action; the server refuses with "cannot change" (409). Notes and lines stay as they were |
| D4 | Download its PDF | "INVOICE", the number, the due date, "Balance due" equal to the total, no DRAFT or VOID mark |
| D5 | Void it with the reason "Wrong customer" | Status Void, the reason shown, number kept; the PDF shows VOID and the reason |
| D6 | Copy the void invoice; issue the copy | A new draft with the same lines; issued, it gets the **next** number (the voided number is not reused) |
| D7 | Try to void the partly paid demo invoice (from quotation 12) | Refused: "This invoice has payments. Reverse them before voiding it." |
| D8 | `sales.head` tries to record a payment | No such action; `POST .../payments` answers 403 |
| D9 | `ctg.manager` opens Quotations and Invoices | Quotations 02, 05, 07, 09, 12 (the branch's owners Shirin, Habib, Tania); invoices: Shirin's one from quotation 12 (and the draft case C2 made) |
| D10 | `ctg.manager` opens quotation 04 (Mamun, Sylhet) by its address | Not found |
| D11 | `syl.manager` opens Invoices | Only the overdue invoice from quotation 13; it shows Overdue with "about 40 days" and its balance 92,400.00 |
| D12 | `ctg.manager` opens Settings, Items, Tax rates | Items and tax rates can be read (document makers) but not changed; Settings is refused (403) |

## E. Finance Officer: payments and receivables (`finance`; `payroll` has the same rights)

| # | Steps | Expected |
|---|---|---|
| E1 | Open Invoices | All invoices (5 demo ones, including the draft and anything made), with status words: Paid, Partly paid, Overdue, Issued, Draft |
| E2 | Open the overdue invoice (Surma Tea Estates, 92,400.00) and record a payment of 40,000 by bank, reference `TT-77`, today | Paid 40,000.00, balance 52,400.00; the stored state is Partly paid, but the page still shows **Overdue** because the due date has passed; the history shows the change |
| E3 | Try to record 52,400.01 | Refused: "The amount is more than is still owed (52,400.00)" (`OVERPAYMENT`); nothing changes |
| E4 | Try a future date; try a date before the invoice date; method `bitcoin`; amount 0 | Each is refused with a message on its field |
| E5 | Record 52,400.00 cash | Status **Paid**, balance 0.00; no more payments are accepted ("paid in full") |
| E6 | Reverse the 52,400.00 payment with the reason "Cheque bounced" | A reversing entry (-52,400.00) appears; the original is marked reversed and unchanged; the invoice has a balance of 52,400.00 again (shown as Overdue) |
| E7 | Try to reverse the same payment again, or the reversal | Refused ("already reversed", "a reversal cannot be reversed") |
| E8 | Try to void, edit or issue an invoice; open Quotations | No actions; the routes answer 403; no Quotations menu entry |
| E9 | Open Reports > Aging | Customer rows by bucket: Surma Tea Estates in "31-60 days" with its remaining balance; Karnaphuli Shipping and Jamuna Foods in "Not yet due"; totals per currency |
| E10 | Open customer Jamuna Foods > Activity | Quotation and invoice events you may read, and the payment events, newest first |

## F. Management: reports only (`md`, `chairman`)

Numbers assume the untouched demo data and no cases above run first (otherwise they differ by what those cases changed).

| # | Steps | Expected |
|---|---|---|
| F1 | Open Reports > Quotations, group by status | draft 2, sent 3, accepted 2, declined 1, expired 1, cancelled 1, converted 3. Summary: 10 sent, 5 accepted (accepted or converted), **acceptance 50.0%**, 3 converted, **conversion 30.0%** |
| F2 | Group by salesperson, then by month | Counts per owner: Mitu 3, Shirin 3, Shakil 2, Mamun 2, Habib 1, Poly 1, Tania 1 (13 in all); the month list covers the last months |
| F3 | Reports > Invoices, group by status | issued 1, partly paid 1, paid 1, overdue 1 (drafts are not in reports). Totals (BDT): 4 invoices, total 415,916.40, paid 189,483.20, balance 226,433.20, **overdue 92,400.00** |
| F4 | Reports > Aging | Not yet due 134,033.20 (103,233.20 + 30,800.00); 1-30 days 0; **31-60 days 92,400.00**; others 0; total 226,433.20 |
| F5 | Reports > Sales by month, then by item | Months list the invoices by issue month with subtotal, discount, tax and total; items list quantity and amount before tax, biggest first; no void invoices |
| F6 | Export each report as CSV | A file downloads; the header row is present; a customer named `=HYPERLINK(...)` (create one as `ho.sales`, put it on an invoice) appears with a leading apostrophe |
| F7 | Open Quotations, Invoices, Customers | No menu entries; the routes answer 403 |
| F8 | `ctg.manager` opens Reports | Only the branch's documents are counted (quotation report shows 5 quotations) |

## G. Catalogue, tax rates and settings (`sales.head`, `hr.head`)

| # | Steps | Expected |
|---|---|---|
| G1 | Add item `Hosting`, unit `Month`, price 500, service, no code | Code `ITM-0009` given; unit stored as `month` |
| G2 | Change Laptop's price to 80,000; open an old quotation line with the Laptop | The old document keeps 78,000.00; a new quotation takes 80,000.00 |
| G3 | Make an item inactive | It is no longer offered for new lines; an existing draft that has it keeps it |
| G4 | Delete an item that is on a document; delete one that is not | First refused ("on a document, make it inactive"); second deleted |
| G5 | Add tax rate `Zero` 0%; add `zero` again; add 101% | Second refused (name exists); third refused (0 to 100) |
| G6 | Change VAT 15% to 10%; open an old quotation | The old document still shows 15%; new lines use 10% |
| G7 | Delete VAT 15% | Refused: in use; make it inactive instead |
| G8 | Settings: invoice prefix `bill`, width 6; make and issue an invoice | Number `BILL-<year>-` followed by six digits continuing the sequence (not restarting); the example under the field shows the new format |
| G9 | Settings: prefix `9X`, prefix of 15 letters, width 2 or 9 | Each refused |
| G10 | Settings: company name, address, tax id, footer, default terms; download a quotation PDF | The new company details and footer appear; the default terms are used by new documents |
| G11 | `hr.head` opens Items, Tax rates, Settings, Quotations | Catalogue and settings work; the quotation list is empty (HR department has none) |

## H. Access checks and gates

| # | Steps | Expected |
|---|---|---|
| H1 | `admin` opens the Sales pages and routes (parties, quotations, invoices, reports, settings, items) | Every one answers 403; the Modules page can switch Sales and its features |
| H2 | `ctg.ops` and `ctg.salesmanager` look for Sales | No menu entry; every route answers 403 |
| H3 | Switch off the Sales feature **Invoices** (Administration > Modules) | Invoice pages and routes answer "feature off"; quotations, customers and reports of quotations still work; Convert is refused |
| H4 | Switch it on; switch off **Quotations** | Quotation pages and the expiry job stop; invoices work; related documents of quotations cannot be opened |
| H5 | Switch off the Sales module | Every Sales page and route says the module is off (403); the data stays; switching on restores it |
| H6 | Switch off **Customers and vendors** | Refused: Quotations and Invoices need it (switch them off first) |
| H7 | A document owned by someone else, opened by its address | Not found (never "forbidden") |

## I. Related documents (files)

| # | Steps | Expected |
|---|---|---|
| I1 | `ho.sales` attaches a PDF to quotation 03, `sales.head` opens it | Downloads for both; `ctg.sales` gets "not found" for the file address |
| I2 | Attach a document to an **issued** invoice (as `sales.head`) | Allowed; the invoice itself is unchanged |
| I3 | Attach a file uploaded for another purpose (for example an HR document) | Refused |
| I4 | Remove the document | It is gone and cannot be downloaded by anyone |
| I5 | Switch off the Quotations feature; open the file address of a quotation document | Refused until the feature is on again |

## J. Phone only (when the Android screens land)

| # | Steps | Expected |
|---|---|---|
| J1 | Download a quotation PDF and an invoice PDF | The system share sheet opens with the PDF; nothing stays in the app cache after sign-out |
| J2 | Make a quotation with three lines on the phone | The totals update as lines change and match the web figures for the same input (cases B1 to B5) |
| J3 | Administration parity: settings, items, tax rates and reports are available to the same roles as on the web | Same rights, same refusals |

## What the computer already checks (for the record, not a replacement for the steps above)

Line arithmetic table (rounding, shares of a document discount, tax per line); numbering under 6 parallel requests, at the year boundary
of the organization zone and after cancel, void and deleted drafts; issued invoices refused for edits and deletes in the service **and in
the database**; payments append-only for the runtime role; void rules; conversion and re-opening; payment status, overpayment, reversal; overdue and
the aging buckets; expiry once; PDF with 60 lines (several pages, header on each) and escaping; scopes and 404s; the Administrator sees nothing; module and
feature gates (API, service, job, files); CSV formula safety; every route in the authorization matrix (about 300 cases); the same number of queries for lists and
reports whatever the row count.

## Limits you will notice (by design, not bugs)

- A sent quotation cannot be edited; revise it. An issued invoice cannot be edited; void it (no payments) and copy it.
- Overdue is computed from the due date; there is no stored "overdue" and no reminder notice for overdue invoices.
- PDF text is plain Helvetica: characters outside Western European letters (for example Bengali) print as `?`.
- Reports and aging show today's balances only; amounts in different currencies are never added together.
- Customers and vendors are shared records for everyone with customer rights; quotations and invoices follow the owner's department and branch.
- Prices are exclusive of tax; there is no credit note, recurring invoice or e-mail delivery.
