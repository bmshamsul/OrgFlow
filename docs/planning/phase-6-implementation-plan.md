# Phase 6 Implementation Plan: Sales and business records

Status: WORKING PLAN (written by Kiro, 2026-12-17). Branch `feature/orgflow-phase6-sales`, stacked on
`feature/orgflow-phase5-finance`. Nothing merges into `main` without the PO's approval. Items marked **OPEN** are not decided
by the PO; the working assumption stays reversible. This document covers the **backend** (built and tested). The web and
Android parts are separate work: section 12 lists the routes and notification links they must serve, and the test cases for all
roles are in `docs/testing/test-cases-phase-6-sales.md`.

## 1. Scope (feature-catalogue.md SAL-01 to SAL-14, RPT-08, RPT-09; BR-80 to BR-82, BR-90 to BR-99)

One optional module, `sales` (`available`, requires `people`, optional none). It records customers and vendors, a small
catalogue, quotations, invoices and their payments. It is not accounting: no ledger, no statutory tax filing, no currency
conversion, no stock.

| Features (`sales.<key>`) | Catalogue items | Depends on |
|---|---|---|
| `parties` | SAL-10 to SAL-14 (customers and vendors, contacts, documents, related documents, activity) | none |
| `quotations` | SAL-01 to SAL-05 | `sales.parties` |
| `invoices` | SAL-06 to SAL-09 | `sales.parties` |
| `reports` | RPT-08, RPT-09 | none (each report shows what exists) |

Items, tax rates and settings belong to the module (gated by the module, not by one feature), because quotations and
invoices both use them. Consumes: `files` (purposes `sales.party_document`, `sales.quotation_document`,
`sales.invoice_document`), `jobs`, `notifications`, `audit`. **Finance and Payroll never import Sales and Sales never imports
them**: two import-linter contracts and a manifest test. An invoice never reaches a claim, a budget or a payslip.

Out of scope (not built): recurring invoices, credit notes (a mistake is voided and a new invoice issued), purchase orders and
bills from vendors (vendors are records only), stock, discount rules, price lists, multi-currency conversion, payment
gateways, e-mailing documents, e-signature of quotations, iOS.

## 2. Numbering (BR-80)

* Quotations are numbered `QUO-YYYY-NNNNN` **when they are made** (so a cancelled quotation keeps its number). Invoices are
  numbered `INV-YYYY-NNNNN` **when they are issued**; a draft has none, so deleting a draft leaves no gap, and a void invoice
  keeps its number.
* The sequence is per document type and per **organization year** (the year of "today" in the organization's time zone: at 18:30
  UTC on 31 December in Dhaka it is already the next year). It restarts at 1 each year and never reuses a number: the counter
  row is changed only under a PostgreSQL advisory lock inside the caller's transaction, and the number columns are unique.
* The format is a setting (`sales.settings.manage`): prefix per type (1 to 10 letters or digits, starting with a letter,
  stored upper case; default `QUO` and `INV`) and a width (3 to 8 digits, default 5); the year is always present. A change applies
  to numbers given afterwards. Because the counter belongs to the kind and the year (not to the prefix), changing the prefix
  mid-year continues the sequence and can never repeat a number.
* The same counter table also gives customer and vendor codes (`PTY-00001`) and item codes (`ITM-0001`).

## 3. Customers and vendors (BR-82; SAL-10 to SAL-14)

* One record type, `Party`, with two flags `is_customer` and `is_vendor` (at least one; a database check). Fields: code
  (automatic), name, legal name, tax/registration id, email, phone (international `+8801...` form, validated), website,
  billing and shipping address, country, default currency, payment terms in days (default from settings), notes, active.
* Contacts (name, title, email, phone, one primary; the first is primary; another can be made primary; a contact on a
  document cannot be removed). Notes (append-only; never edited or deleted).
* A party is never deleted: it is made inactive. An inactive customer gets no new documents; existing ones keep it, and an existing
  draft can still be edited. A vendor-only record cannot be put on a quotation or invoice.
* Documents (files) attach to parties, quotations and invoices through the files service (section 8).
* **Activity** (`GET /sales/parties/{id}/activity`): quotation and invoice status changes, payments and reversals, notes and
  attached documents, newest first, at most 100 entries. Each source is limited to what the caller may read: quotations in
  their quotation scope, invoices and payments in their invoice scope, notes and party documents with party view.

## 4. Lines, discounts, tax and totals

Money is `Decimal(14,2)`; quantity is `Decimal(12,3)`. All rounding is `ROUND_HALF_UP` to the cent, **per line**; document
totals are sums of rounded line figures (`orgflow/modules/sales/calc.py`, a pure function; `tests/test_sales_calc.py` holds the
table below).

Per line: `gross = round(quantity x unit price)`; line discount = a percent of gross (rounded) or a fixed amount, never above
gross; `net = gross - line discount`. A **document discount** (a percent of the sum of the nets, rounded, or a fixed amount, never
above that sum) is shared over the lines in proportion to their nets in whole cents (largest remainder, ties to the earlier line),
so the shares add up to the discount exactly. `taxable = net - share`; `tax = round(taxable x tax percent / 100)`;
`line total = taxable + tax`. Document: `subtotal = sum of gross`, `discount_total = line discounts + document discount`,
`tax_total = sum of tax`, `total = sum of line totals = subtotal - discount_total + tax_total`.

Tax rates are simple percentages named by the organization (`VAT 15%`, 0 to 100, two decimals). A line stores the tax rate it
had when saved (name and percent), so changing or retiring a rate later never changes a document. A tax rate or item that is used is
made inactive instead of deleted. An inactive item or tax rate stays on a line that already has it but cannot be added to a new one.
An item fills in what a line leaves out (description, unit, price and its default tax).

| Case | Input | Result per line (gross, discount, net, share, tax, total) | Document (subtotal, discount, tax, total) |
|---|---|---|---|
| Plain line with tax | 2 x 1000, tax 15% | 2000.00, 0.00, 2000.00, 0.00, 300.00, 2300.00 | 2000.00, 0.00, 300.00, 2300.00 |
| Percent discount rounds half up | 3 x 33.33, 10% off, tax 15% | 99.99, 10.00 (9.999), 89.99, 0.00, 13.50 (13.4985), 103.49 | 99.99, 10.00, 13.50, 103.49 |
| Decimal quantity, fixed discount | 1.5 x 10.01, 0.02 off, tax 5% | 15.02 (15.015), 0.02, 15.00, 0.00, 0.75, 15.75 | 15.02, 0.02, 0.75, 15.75 |
| Tax is rounded per line | two lines of 0.10, tax 15% | each 0.10, 0.00, 0.10, 0.00, 0.02 (0.015), 0.12 | 0.20, 0.00, 0.04 (not 0.03), 0.24 |
| Document percent discount shared | nets 100, 200, 300; 10% off; tax 15% | shares 10, 20, 30; tax 13.50, 27.00, 40.50 | 600.00, 60.00, 81.00, 621.00 |
| Whole-cent shares | nets 33.33, 33.33, 33.34; 10 off | shares 3.33, 3.33, 3.34 (sum 10.00) | 100.00, 10.00, 0.00, 90.00 |
| Line and document discount, mixed tax | 2 x 50 less 20% tax 15%; 1 x 100; 18 off | line 1: net 80, share 8, tax 10.80, total 82.80; line 2: net 100, share 10, total 90.00 | 200.00, 38.00, 10.80, 172.80 |

Refused: quantity zero or negative, negative price, a discount above what it applies to, a percent above 100, a tax percent
above 100, no lines, more than 200 lines, a total above 9,999,999,999.99.

## 5. Quotations (SAL-01 to SAL-05)

Header: customer, optional contact (of that customer), salesperson (owner, an employee), issue date (default today), valid
until (default issue date + `default_valid_days`), currency, notes, terms (default from settings), document discount, lines. The
owner defaults to the caller; naming another employee needs the caller's `sales.quotation.manage` scope to reach that person.
The **department and branch of the owner are copied onto the document** when it is made (or when the owner of a draft changes);
a later transfer of the person does not move the document.

Currency: the organization's base currency, or the customer's default currency, or any ISO currency chosen on the document. There is
no conversion; every report keeps currencies apart. With no base currency and none chosen the server answers `NO_CURRENCY`.

States: `draft` -> `sent` -> `accepted` | `declined` | `expired`; `draft`, `sent`, `accepted` -> `cancelled`; `accepted` ->
`converted`. Only a draft changes (a sent quotation is fixed). Actions: send (refused when valid-until is past), accept and decline
(the salesperson records the customer's answer; accept is refused after valid-until), cancel (reason optional), revise (a new draft
with a new number linked to the old one; a sent quotation is cancelled with the note "Replaced by ..."; a declined or expired
one is left), convert. Every change writes a status history row and an audit entry.

**Conversion** makes a draft invoice (same customer, contact, owner, currency, lines, discount, notes; the customer's payment terms;
the invoice terms from settings) and marks the quotation `converted`. It needs `sales.invoice.manage` and the quotation's
`sales.quotation.manage` scope. Deleting that draft invoice makes the quotation `accepted` again.

**Expiry**: periodic job `sales.expire_quotations` every 6 hours (feature `sales.quotations`, so it is skipped with the feature off):
sent quotations whose valid-until date (organization time zone) has passed become `expired` and the owner gets one in-app
notification "A quotation has expired" with link `/sales/quotations/<id>`. The status change is the memory, so it is never repeated.

## 6. Invoices and payments (SAL-06 to SAL-09; BR-81)

* A **draft** is edited or deleted freely. **Issue** (`sales.invoice.issue`) gives the next `INV` number, sets the issue date to
  today (organization zone) and the due date to today + the invoice's payment terms (default: the customer's, editable on the draft), and
  freezes the invoice. An invoice needs at least one line and a total above zero to be issued.
* **Immutable after issue**: the service refuses edits, and the database refuses them too (migration 0002 triggers: the header,
  its lines and deletion are blocked once the status is not `draft`; only `status`, `paid_total` and the void fields can change; a
  void invoice cannot come back). Related documents (files) can still be attached.
* **Void** (`sales.invoice.void`, reason required): only an issued or part-paid invoice **with no net payments**. Reverse the
  payments first. The invoice keeps its number. "Copy" (`sales.invoice.manage`) makes a new draft from any invoice, which is how a
  replacement is issued. A draft is deleted, not voided.
* **Payments** (`sales.payment.record`, in the invoice's scope): amount above zero and **not above the balance** (`OVERPAYMENT`,
  with the balance in the message), method `cash | bank | cheque | mobile | card | other`, date not in the future and not before the
  invoice date, optional reference and note. A payment is never edited or deleted (the runtime database role has no UPDATE or DELETE
  on the table; also stated in `deploy/db-grants.sql`). A wrong payment is undone by a **reversing entry** (negative amount, a
  reason, linked to the payment; a payment is reversed once and a reversal cannot be reversed). Recording and reversing are audited.
* **Status**: stored `draft | issued | partly_paid | paid | void`; **overdue is computed**: an `issued` or `partly_paid` invoice
  whose due date is before today (organization zone). The API `status` is the effective one (`overdue` wins), `stored_status` is the
  stored one, `days_overdue` is today minus the due date. No job is needed and nothing is stale at midnight. A reversal that brings the
  paid total below the total moves `paid` back to `partly_paid` or `issued`.

## 7. Reports (RPT-08, RPT-09; `sales.report.view`, scoped; feature `sales.reports`)

All reports reach the documents in the caller's `sales.report.view` scope (the owner, or the department or branch snapshot), take
the filters `from`, `to` (issue date; default the current year, at most two years), `party`, `owner`, `department`, `branch`,
`currency`, and keep currencies apart (rows and totals carry their currency).

* `GET /sales/reports/quotations?group=status|owner|month`: counts and totals, and a summary with the **acceptance rate**
  (accepted or converted / sent) and **conversion rate** (converted / sent), where "sent" means quotations that left draft and were
  not cancelled before an answer: statuses sent, accepted, declined, expired, converted. Rates have one decimal.
* `GET /sales/reports/invoices?group=status|customer|owner|month`: issued invoices (drafts are not in a report) with total, paid and
  balance; totals leave void invoices out and show the overdue amount.
* `GET /sales/reports/aging`: receivables per customer and currency in the buckets **not yet due, 1-30, 31-60, 61-90, over 90
  days overdue** (days overdue = today minus the due date; a due date of today is not yet due), today's balances only.
* `GET /sales/reports/sales?group=month|item`: issued, non-void invoices by month (subtotal, discount, tax, total) or by item (quantity
  and the amount before tax; lines without an item are "Other lines (no item)").
* `GET /sales/reports/export?report=quotations|invoices|aging|sales` returns the same data as CSV (`csv_cell` neutralizes cells that
  start with `=`, `+`, `-` or `@`; `X-Content-Type-Options: nosniff`).

## 8. Files (BR-90 to BR-92)

Purposes `sales.party_document`, `sales.quotation_document`, `sales.invoice_document`; upload with the files API, then attach with
`POST .../documents {file_id}`. A file inherits the rules of its record (BR-91): readable by whoever may read the party (party view)
or the document (view scope, or manage scope), attachable by whoever manages it (party manage, or the document's manage scope; allowed
on an issued invoice because a related document is not part of the invoice). Removing a document retires the file (nobody can download it).
Every attach and removal is audited. The upload permission follows the purpose (`sales.party.manage`, `sales.quotation.manage`,
`sales.invoice.manage`); with the feature off, the files of that feature are unreadable and cannot be uploaded.

## 9. PDFs (SAL-04, SAL-08)

`GET /sales/quotations/{id}/pdf` and `GET /sales/invoices/{id}/pdf` build the PDF on request with the in-house writer
(`orgflow/common/pdf.py`, standard library only, DR-17): A4, Helvetica, WinAnsi. The writer was extended with `wrap_text`, `Column` and
`Flow`: wrapped text in cells, right-aligned numbers, **page breaks that never split a row and repeat the table header**, and a footer
with "Page n of m" on every page. Company name, address, tax id, phone, e-mail and footer come from the settings. A draft shows
"DRAFT" and no number, a void invoice "VOID" and its reason, an issued invoice paid and balance due. Tax is listed per rate. Characters outside
WinAnsi (for example Bengali script) print as `?` (the plain-writer limit of DR-17; **OPEN**: embed a font later). Every string is
escaped, so a party name such as `) Tj ET` cannot break the file. Tested with 60 lines (several pages, header on each).

## 10. Permissions (13; none sensitive; none in the Administrator baseline)

| Code | Scope | Notes |
|---|---|---|
| `sales.party.view`, `sales.party.manage` | organization only | customers and vendors are shared records (BR-82) |
| `sales.item.manage`, `sales.tax.manage`, `sales.settings.manage` | organization only | catalogue, tax rates, numbering, terms, company details |
| `sales.quotation.view`, `sales.quotation.manage` | scoped | own, reports, department, branch, organization |
| `sales.invoice.view`, `sales.invoice.manage` | scoped | `manage`: make, change and delete drafts, copy |
| `sales.invoice.issue`, `sales.invoice.void`, `sales.payment.record` | scoped | separate so duties can be split |
| `sales.report.view` | scoped | |

**Scope rule (decision for review).** A quotation or invoice belongs to its owner and to the department and branch the owner
worked in when it was made. A scope reaches it through any of the three. Customers and vendors are organization-wide records; their
permissions are organization-only, so a holder sees all of them (the alternative, scoping parties by their creator, would duplicate
contacts, which BR-82 exists to avoid). Every read route needs the view permission (the route gate). What a holder can open is the union of the scopes of their view and
manage permissions (and, for invoices, issue and payment): someone with `quotation.view` at own scope and `quotation.manage` at
department scope can open every quotation in the department by link, while the list shows what the view scope reaches. Out-of-scope
documents are "not found" (404). The catalogue and tax lists are readable by holders of a quotation or invoice view or manage
permission and of the two catalogue permissions (a price list is not for every signed-in user). The Administrator holds none of these.

## 11. Data and operations

* Migrations `sales.0001` (tables) and `sales.0002` (invoice triggers; append-only payments and party notes for the runtime role).
  `deploy/db-grants.sql` restates the two grants. Only additive changes are code-rollback safe; 0002 is reversible.
* Periodic job `sales.expire_quotations` (every 6 hours). No new configuration, dependency or timer.
* Every write is audited (create, update, send, accept, decline, cancel, revise, issue, void, delete draft, payment, reversal,
  contact, note, document, settings, tax rate, item); payment and settings entries are ordinary (no sensitive masking needed).
* Query counts: lists, details, the activity timeline and all reports run the same number of queries whatever the number of rows
  (`tests/test_sales_query_counts.py`); a list loads no lines.

## 12. API (`/api/v1/sales/...`, 58 operations) and what the clients must serve

Settings `GET/PATCH settings`. Tax rates `GET/POST tax-rates`, `PATCH/DELETE tax-rates/{id}`. Items `GET/POST items`,
`GET/PATCH/DELETE items/{id}`. Parties `GET/POST parties`, `GET/PATCH parties/{id}`, `POST parties/{id}/contacts`,
`PATCH/DELETE parties/{id}/contacts/{cid}`, `GET/POST parties/{id}/notes`, `GET parties/{id}/activity`,
`GET/POST parties/{id}/documents`, `DELETE parties/{id}/documents/{file}`. Quotations `GET/POST quotations`,
`GET/PATCH quotations/{id}`, `POST quotations/{id}/send|accept|decline|cancel|revise|convert`, `GET quotations/{id}/pdf`,
`GET/POST quotations/{id}/documents`, `DELETE quotations/{id}/documents/{file}`. Invoices `GET/POST invoices`,
`GET/PATCH/DELETE invoices/{id}`, `POST invoices/{id}/issue|void|copy`, `GET/POST invoices/{id}/payments`,
`POST invoices/{id}/payments/{pid}/reverse`, `GET invoices/{id}/pdf`, `GET/POST invoices/{id}/documents`,
`DELETE invoices/{id}/documents/{file}`. Reports `GET reports/quotations|invoices|aging|sales|export`.

Lists take `page`, `page_size` and the filters `status` (invoices also accept `overdue`), `party`, `owner`, `department`, `branch`,
`q` (number or customer name), `from`, `to`; unknown parameters are `400 INVALID_FILTER`. Every document body carries the booleans the
screens need (`can_edit`, `can_send`, `can_accept`, `can_decline`, `can_cancel`, `can_revise`, `can_convert`; `can_edit`, `can_delete`,
`can_copy`, `can_issue`, `can_void`, `can_record_payment`, `can_reverse_payment`), history, lines and documents on the detail.

Routes the notification link uses: `/sales/quotations/<id>` (the expiry notice). Web pages to build: customers and vendors (list,
detail with contacts, notes, documents and activity), quotations (list, editor with line table and totals, detail with actions and PDF),
invoices (list with overdue, editor, detail with payments, void and copy), catalogue and tax rates, settings, reports. Android: the
same with Android admin parity (settings, catalogue, taxes, reports), PDFs through the share sheet, document upload with the existing picker.

## 13. Demo data (`seed_demo_sales`, called by `seed_demo_company`; development and test only; the module stays off)

Written directly (no audit entries), like the Finance seed: 2 tax rates (VAT 15%, VAT 5%); 8 items (4 services, 4 products); 6
customers and 2 vendors (Dhaka, Chattogram, Sylhet) with contacts; 13 quotations owned by the sales staff of the three locations in
every status (2 draft, 3 sent, 2 accepted, 1 declined, 1 expired, 1 cancelled, 3 converted); **5 invoices**: three from the converted
quotations (one **paid**, one **partly paid**, one **overdue**), one issued without a quotation, one draft. (The brief said "two
invoices issued from quotations, one partly paid, one overdue, one paid"; three invoices cover the three states.)

New access level **Sales Executive** (party view and manage; own quotation and invoice view and manage) for `ho.sales`, `ctg.sales`,
`syl.sales`. Grants on existing levels: **Department Head** (`sales.head`, `hr.head`): party view and manage (organization),
quotation and invoice view and manage, invoice issue and void and report view in the department, catalogue, tax and settings
management (organization); **Branch Manager** (`ctg.manager`, `syl.manager`): the same documents in the branch (no catalogue or settings);
**Finance Officer** (`finance`, `payroll`): party view, invoice view, payment record and report view, organization wide; **Management**
(`chairman`, `md`): report view, organization wide. The Administrator gets nothing.

## 14. Assumptions made and tradeoffs (all reversible)

1. Quotation numbers at creation, invoice numbers at issue (section 2). A draft quotation cannot be deleted (cancel it); the number stays used.
2. Overdue is computed, not a stored state. Filters, reports and the aging report use the same rule.
3. A void invoice with payments needs the payments reversed first (no money on a void invoice). A quotation of a voided invoice stays `converted`.
4. The document discount is shared over lines before tax, so the tax follows the discount. Document totals are sums of rounded lines.
5. The salesperson (owner) may differ from the creator; scope follows the owner and the snapshot, not the creator.
6. Invoices keep one currency each; reports never add currencies; a customer's default currency is a default only.
7. Parties are organization-wide with organization-only permissions; the activity timeline hides documents the caller cannot read.
8. Catalogue and tax lists are readable by document makers only (not by every signed-in user).
9. The aging report is as of today (no historical "as of" date): it needs a snapshot of past balances, which is not recorded.
10. Seeds write rows directly and leave the module off, like the other demo seeds.

**OPEN for the PO**: (a) credit notes instead of "void and re-issue" for part corrections; (b) numbering restart per fiscal year versus calendar
year (calendar year of the organization zone is used); (c) embed a Bengali-capable font in PDFs (needs a font file and a licence decision);
(d) whether the salesperson of a quotation should be able to issue the invoice (today a separate permission); (e) e-mail delivery of
documents (needs SMTP and a template decision); (f) tax inclusive prices (all prices are exclusive of tax); (g) vendor purchase documents.
