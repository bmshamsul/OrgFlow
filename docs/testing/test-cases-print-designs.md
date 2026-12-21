# Test cases: Print designs (D1: quotations, invoices and payslips; D2: expense claims, cash advances, payment vouchers, requisitions and leave applications)

Test server: https://relaxed-gelding-ideally.ngrok-free.app, database `orgflow_zoje`. Company: ZOJE (sewing machinery sales), currency BDT.
Every email ends with `@zoje.test`; the account list is in [test-accounts.md](test-accounts.md). Passwords are in the Product Owner's
environment file, not in this repository.

**What exists now.** Settings > Print designs (web only): one company design (logo, header, footer, colours, font, paper, margins, table
style, watermark) with a live sample preview and a list of saved versions. Quotation and invoice PDFs (Sales) and payslip PDFs (Payroll)
are drawn with it. The Android app has no design page; its PDFs open in the phone viewer as before (section G).

**Before testing** (by the person who runs the test server, once): migrate (`printing.0001`, `sales.0004`), restart the API and rebuild the
web app. Sign in as `admin@zoje.test` and make sure **Sales** and **Payroll** are on (Administration > Modules). The menu entry
**Settings > Print designs** exists after the migration (the Administrator and the Owner hold the new right; nobody else does).

**Rules the cases rely on.**
- Every save is a **new version**; nothing is overwritten. Saving without a change makes no new version.
- The preview shows **invented sample data** (a customer "Example Garments Ltd", an employee "Sample Employee"), never your records.
- A quotation or payslip printed now uses the **current** design. An **issued** invoice keeps the design it was issued with.
- A document shows the **address and phone of its own branch** when the branch has them, otherwise those of the organization.
- Automatic marks: DRAFT (draft quotation or invoice), PAID, VOID, CANCELLED (cancelled quotation) and COPY (see D4).

Cases are order-dependent within a section. Write the version numbers you see; they depend on earlier saves.

## A. Who may change the design

| # | Account | Steps | Expected |
|---|---|---|---|
| A1 | `admin` | Open Settings > Print designs. | The page opens with sections Header, Footer, Watermark, Look, Paper, a Preview pane and a Versions list with one version (Installation, "Default"). |
| A2 | `shamsul` (Owner) | Open the same page. | Same page. Save a small change (A3 style) works. |
| A3 | `finance` | Look in Settings. Open `/settings/print` by typing the address. | No "Print designs" entry. The address shows a page that says you may not open it. |
| A4 | `accounts` | Same as A3. | Same result. |
| A5 | `sales.head` | Same as A3. | Same result (selling and issuing invoices does not give the right to change the design). |
| A6 | `dhaka.sales` | Same as A3. | Same result. |
| A7 | `admin` | Open Administration > Access levels, the Administrator level. | `printing.design.manage` is among its rights. Business rights (payroll, sales) are still absent. |

## B. The page, the preview and saving (web)

| # | Account | Steps | Expected |
|---|---|---|---|
| B1 | `admin` | On the page, look at the Preview. | A PDF sample of an **Invoice** appears in the frame: company name and address of ZOJE, "Bill to Example Garments Ltd", three lines, totals, "Page 1 of 1". |
| B2 | `admin` | Change **Document** to Quotation, then Payslip. | Each shows its own sample (QUOTATION with "Valid until"; "Payslip for January 2030" with "Sample Employee"). Nothing from your real customers or staff appears. |
| B3 | `admin` | Type `#0F766E` in the **Accent colour** hex box. Then use the colour picker beside it. | The preview turns green (company name, rules, title). The hex box and picker stay in step. A wrong code such as `blue` is shown as an error when you save. |
| B4 | `admin` | Type `Thank you for choosing {company} - printed {date}` in **Footer text**. | The preview footer reads "Thank you for choosing ZOJE - printed <today>". Typing `{name}` and pressing Save shows "Only {company}, {date}, {page} and {pages} can be used between braces." and saves nothing. |
| B5 | `admin` | Press **Save design**. | "Saved as version 2." The notice "You have changes that are not saved." disappears. The Versions list shows 2 (Current, saved by Administrator or your name) above 1. |
| B6 | `admin` | Press Save design again without a change. | "Nothing has changed." No version 3. |
| B7 | `admin` | Set Font to **Times**, Text size **11 pt**, Tables **Shaded rows**, Paper **Letter**, Margins **25**. Save. | The preview changes accordingly (serif text, shaded alternate rows, a slightly shorter, wider page). Version 3 appears. |
| B8 | `admin` | Press **Reset to default**, confirm. | "The default design was saved as version 4." The preview returns to the blue Helvetica A4 look. The old versions stay listed. |
| B9 | `admin` | Narrow the window to a phone width (375 px) and turn the computer to dark mode. | The page has no sideways scrolling; the preview sits below the form; text is readable. |

## C. Header: logo, company details, branch

| # | Account | Steps | Expected |
|---|---|---|---|
| C1 | `admin` | Header > **Upload a logo**, choose a PNG (for example 400x120). | "The logo was saved as a new version." The logo appears beside the button and in the preview, at the left of the company name. |
| C2 | `admin` | Upload a JPEG, then an SVG, then a GIF, then a file over 2 MB. | The JPEG works. SVG, GIF and the large file are refused with a message ("Only PNG and JPEG pictures can be used." / "The logo must be 2 MB or smaller."); the logo stays as it was. |
| C3 | `admin` | Set **Logo position** to Centre, **Logo height** 80. | The logo is centred above the company text, taller. Values outside 20 to 120 are refused. |
| C4 | `admin` | Type **Company name on documents** `ZOJE Sewing Machinery Ltd`, **Tax ID** `BIN 1234567890`, switch off **Show the phone number**, switch on **Show the website**. Add two lines of **Extra header text**. Save. | The preview shows the new name, "Tax ID: BIN 1234567890", the website, your two lines, and no phone number. |
| C5 | `sales.head` | Open a quotation of the Dhaka Office and press Download PDF. | The letterhead shows ZOJE and the **Dhaka Office** address and phone (not the China head office). |
| C6 | `dhaka.sales` or `ctg.sales` | Download the PDF of one of their own quotations (Chittagong sales office staff: the Chittagong address). | The branch address and phone of that salesperson's office. A branch with no address or phone falls back to the organization's (change it in Organization > Branches as `admin` to check). |
| C7 | `admin` | Remove the logo. | "The logo was removed." A new version; the preview shows no logo. |

## D. Quotations and invoices

| # | Account | Steps | Expected |
|---|---|---|---|
| D1 | `sales.head` | Make a new quotation (a customer, one line) and download its PDF while it is a draft. | A large grey **DRAFT** watermark across the page, the letterhead, the footer text from B4, "Page 1 of 1". |
| D2 | `sales.head` | Send the quotation, download again. | No DRAFT mark. Same letterhead and footer. |
| D3 | `sales.head` | Cancel a sent quotation and download its PDF. | A **CANCELLED** mark. |
| D4 | `sales.head` | Convert a quotation to an invoice, issue it, download the PDF; then open the invoice's PDF address with `?copy=true` at the end (`/api/v1/sales/invoices/<id>/pdf?copy=true`). | The first download has no mark. The copy download has a **COPY** mark. |
| D5 | `finance` | Record the full payment on that invoice, download its PDF. | A green **PAID** mark. |
| D6 | `sales.head` | Void another issued invoice (reason required), download. | A red **VOID** mark and the void reason. |
| D7 | `admin` | Open the design, turn off **Mark drafts, paid, void and cancelled documents automatically**, save. Download the PAID invoice again as `finance`. | The invoice still has no mark added by the system (an invoice stays PAID in the system; only the printed mark is gone). Turn the switch back on. |
| D8 | `admin` | Set **Watermark** to Text `CONFIDENTIAL`, size 90, angle 30, strength 0.10. Save. As `sales.head` download a long quotation (60 lines). | The word CONFIDENTIAL runs faintly behind the text on **every** page. Status marks replace it on a draft. |
| D9 | `admin` | Set Watermark to **The logo** (needs a logo: upload one first). Download a sent quotation. | The logo appears faintly behind the text, centred. |
| D10 | `sales.head` | Download a long quotation (60 lines). | Several pages; the table header repeats; "Page 1 of N" ... "Page N of N"; footer on each page; the totals on the last page. |

## E. An issued invoice keeps its design

| # | Account | Steps | Expected |
|---|---|---|---|
| E1 | `sales.head` | Issue a new invoice. Download its PDF. Note the footer, colour and font. | The PDF follows the design **at that moment** (version N). |
| E2 | `admin` | Change footer text to `A completely new footer`, accent colour to red, font to Courier. Save (version N+1). | Saved. |
| E3 | `sales.head` | Download the PDF of the invoice from E1 again. | **Unchanged**: old footer, old colour, old font. |
| E4 | `sales.head` | Download a quotation made before E2. | It follows the **new** design (red, Courier, new footer). |
| E5 | `sales.head` | Issue another invoice and download. | New design. Only invoices issued after E2 carry it. |
| E6 | `sales.head` | Copy the E1 invoice as a new draft and download the draft. | A draft follows the current design (with DRAFT mark). |
| E7 | `admin` | Open Settings > Audit log, filter module "printing". | Entries "print_design.update" (and "print_design.reset" after B8) with who and what changed (old and new value of each changed setting). No document content. |

## F. Payslips

| # | Account | Steps | Expected |
|---|---|---|---|
| F1 | `accounts` | Open a published payslip (Payroll > Payslips of a finished month) and download it. | The ZOJE letterhead of the **branch the employee worked in** (Dhaka Office), the current footer, "Page 1 of 1", no status mark. The content (earnings, deductions, gross, net, days) is as before. |
| F2 | `admin` (design) then `accounts` | Change the footer text, save, download a payslip again. | The new footer (payslips always follow the current design). |
| F3 | `dhaka.sales` | Open My payslips and download your own. | Same design. You see only your own payslip. |
| F4 | `accounts` | Open a payslip with many items (or add 70 small adjustments to a run before calculating). | The payslip continues on a second page with "Payslip <month>" at the top of page 2 and the company name at the right; "Net pay" appears once, on the last page. |
| F5 | `admin` | Open the Preview with Document = Payslip. | Only "Sample Employee" data; no real names or amounts. |

## G. Phone

| # | Account | Steps | Expected |
|---|---|---|---|
| G1 | `sales.head` (phone) | Open a quotation, share/open its PDF. | The PDF opens in the viewer (or the system sheet) and looks like the web download, including letterhead, footer and marks. |
| G2 | `admin` (phone) | Look for a print design page. | There is none on the phone (web only). |

## H. Edge cases and safety

| # | Account | Steps | Expected |
|---|---|---|---|
| H1 | `admin` | Type a footer with `(`, `)` and `\` characters, then a Bengali word. Save and download a quotation. | The file opens; the parentheses and backslash print as typed; Bengali letters print as `?` (known limit: no Bengali font yet). |
| H2 | `admin` | Enter margins 5 or 40, size 8, opacity 0.5 and press Save. | Each is refused with its range ("Enter a number from 10 to 30."). Nothing is saved. |
| H3 | `finance` | Type `/api/v1/printing/design` into the address bar. | An error page with "PERMISSION_DENIED" (403). The same for `/api/v1/printing/kinds` and `/api/v1/printing/preview?kind=sales.invoice`. |
| H4 | `admin` | Turn Sales off (Administration > Modules), reopen Print designs. | Invoice and Quotation disappear from the Document list; Payslip remains while Payroll is on. A sales PDF cannot be drawn while Sales is off. Turn Sales back on. |
| H5 | `admin` | Press the browser's back and forward buttons after saving. | The page shows the saved design, no stale preview. |

## D2. Printable business documents (expense claims, cash advances, payment vouchers, requisitions, leave applications)

**What exists now.** Every record below has a **Print / PDF** button (icon: printer) on its page on the web, and on its screen in the
Android app. It opens a PDF drawn with the company print design (letterhead of the employee's office, footer, fonts, status mark) in the
in-app viewer, with a download button (web) or a share button (phone). The PDF carries the title, number and dates, the employee (name,
code, job title, department, office), the lines or details, totals, the **approval trail** (who approved or declined, when, comments),
the names of the attachments, and a signature block (**Prepared by**, **Checked by**, **Approved by**; the names are filled from the
trail). Marks: DRAFT (not sent yet), DECLINED (rejected), CANCELLED (withdrawn) and PAID (a paid claim, an advance paid out, a payment
voucher). Settings > Print designs now offers five more sample documents in the Document list: Expense claim, Cash advance, Payment
voucher, Requisition and Leave application.

**Before testing** (by the person who runs the test server): no migration is needed. Restart the API, rebuild the web app and install the
new Android build. Sign in as `admin@zoje.test` and make sure **Finance**, **Requisitions** and **Leave** are on.

**Who may print.** The people who may open the record: the owner (through "my" pages), and people whose access level reaches the person
(`expense.view`, `advance.view`, `request.view`, `application.view`). A payment voucher needs the right to pay claims
(`reimbursement.manage`) for at least one of the paid claims. Anybody else gets a "not found" page (their own scope) or "not allowed".
The Administrator holds none of these rights and cannot print them.

Cases are order-dependent. Use the claim, advance, requisition and leave application created in D2-1, D2-4, D2-6 and D2-8 below; write
down their numbers.

| # | Account | Steps | Expected |
|---|---|---|---|
| D2-1 | `service.engineer` | Finance > My expenses > New claim "Gazipur visit": expense 1 Travel 1,200.00 "Bus fare to Gazipur" (with a receipt picture), expense 2 Meals 450.00 "Lunch on site". Press **Send for approval**. Open the claim and press **Print / PDF**. | The viewer opens a PDF titled `expense-claim-EXP-....pdf`. It shows the Dhaka Office address in the letterhead, "EXPENSE CLAIM", the number, Sohel Rana, E00016, Service Engineer, department, office, both lines with a receipt column (Yes for the first, No for the second), the total BDT 1,650.00, the words "Taka One Thousand Six Hundred Fifty Only", the approval trail with `service.manager` waiting, the receipt file name under Attachments, and the three signature lines (Prepared by shows Sohel Rana). No mark. |
| D2-2 | `service.engineer` | Create another claim and keep it as a draft (do not send). Open it, press **Print / PDF**. | The PDF carries a big grey **DRAFT** mark and the number reads DRAFT. |
| D2-3 | `service.manager` | Approve the claim of D2-1 in Approvals (comment "Checked the receipts"). Open Team expenses, open the claim, **Print / PDF**. | The trail shows Rezaul Karim, his job title, Approved, the date and time (Dhaka time) and the comment. Approved by shows Rezaul Karim. Still no mark. |
| D2-4 | `finance` | Pay the claim (Finance > Reimbursements, bank, reference TRX-D2). Open the claim page: **Print / PDF**. Then Paid tab: press the Print / PDF of that payment. | The claim PDF has the green **PAID** mark and shows "Paid on" and "Bank transfer (TRX-D2)". The **payment voucher** says PAYMENT VOUCHER, number `PV-<date>-<8 characters>`, Payee Sohel Rana, method, reference, the claim number and title, total BDT 1,650.00, the amount in words, a PAID mark, and "Prepared by Nasrin Sultana". |
| D2-5 | `service.engineer` | Open the paid claim, **Print / PDF**; then try the voucher address `/api/v1/finance/reimbursements/<id>/pdf`. | The claim prints. The voucher address is refused (403): the claimant holds no payment right. |
| D2-6 | `service.engineer` | Finance > My advances > Ask for an advance: BDT 20,000, purpose "Dealer training travel", settle by a date next month. Open it, **Print / PDF**. | "CASH ADVANCE", the number, the employee, Purpose, Amount requested BDT 20,000.00, Amount approved "-", Amount paid out "-", the words "Taka Twenty Thousand Only", trail waiting. No mark. |
| D2-7 | `service.manager`, then `finance` | Approve the advance; `finance` pays it (cash) and records a repayment of 5,000. As `finance` open the advance, **Print / PDF**. | Amount approved and paid out BDT 20,000.00, Amount settled BDT 5,000.00, Still outstanding BDT 15,000.00, a repayment row (date, Cash, amount), the green **PAID** mark, the trail with Rezaul Karim approved. |
| D2-8 | `service.engineer` | Requisitions > New: type Spare parts purchase (any type), title "Needles for the service van", estimated amount 105,000, answers filled in, one attachment. Send. Open it, **Print / PDF**. | "REQUISITION", the number, "Requested by" with the employee block, Type, Title, Needed by, Estimated amount BDT 105,000.00, the answers by their field names, the words "Taka One Lakh Five Thousand Only", the attachment name, trail waiting. |
| D2-9 | `service.manager` | Reject the requisition with a comment. As `service.engineer` print it again. | Red **DECLINED** mark; the trail says Declined with the comment and time. Withdrawing another requisition gives a red **CANCELLED** mark. |
| D2-10 | `service.engineer` | Leave > Request leave: Annual leave, three working days next month, reason "Family event". Open it, **Print / PDF**. | "LEAVE APPLICATION", Leave type, Period "from to", Days 3, Reason, **Balance before** and **Balance after** (after is 3 less), trail waiting. |
| D2-11 | `service.manager` | Approve it. Print it from the Leave > Team page. As `service.engineer` print it again. | Trail shows Rezaul Karim, Approved, date and time; "Decided" date is filled; Approved by shows his name. Rejected applications show DECLINED; cancelled ones CANCELLED. |
| D2-12 | `store` | Type the address of a PDF of `service.engineer`'s claim, advance, requisition or leave application (`/api/v1/finance/expenses/<id>/pdf`, `.../expenses/me/<id>/pdf`, and so on). | Never a document: "not found" or "not allowed" every time. |
| D2-13 | `admin` | Same addresses; also open Finance in the menu. | Refused (403) or no menu entry: the Administrator reads no business data. |
| D2-14 | `chairman`, `country.manager` | Open the Team expenses / Requisitions / Leave pages and print one record of someone in scope. | It prints. Someone out of scope (`ctg.manager` for a Dhaka record) cannot open it at all. |
| D2-15 | `admin` | Settings > Print designs: pick each of the five new documents in the Document list. | A sample (Sample Employee, invented numbers) appears with the design's letterhead, a trail and signature lines; no real record is read. Change the accent colour, see it in the preview, and reset without saving. |
| D2-16 | `admin` | Save a design with a footer text and a different font. Print the claim of D2-1 again as `service.engineer`. | The new design is used (claims, advances, vouchers, requisitions and leave applications always use the current design). |
| D2-17 | `admin` | Switch **Leave** off (Administration > Modules); as `service.engineer` open a leave PDF address. Switch it on again. | Refused with MODULE_DISABLED while it is off. The Document list loses "Leave application" while it is off. |
| D2-18 | `service.engineer` (phone) | Open the claim, the advance, the requisition and the leave application on the phone; press **Print / PDF** on each. | The PDF opens in the phone viewer (pages scroll and zoom); **Share a copy** opens the system sheet. The voucher: `finance` opens Finance > Payments > a payment and presses **Print / PDF** in the sheet. |
| D2-19 | any | Print a document with a long description or a Bengali word in the title. | The text wraps inside its column; Bengali letters print as `?` (no Bengali font yet, DR-17). |

**Amount in words (BDT).** 0 reads "Taka Zero Only", 1 "Taka One Only", 105 "Taka One Hundred Five Only", 1,250,000.50 "Taka Twelve Lakh
Fifty Thousand and Fifty Paisa Only". Another currency reads in millions with its code ("USD One Million ...").


## D3. Layout styles and content choices per document (Settings > Print designs > Documents)

Account for all cases: `admin` (Print designs right) unless a row says otherwise. The preview on the right always shows the
document chosen under **Document type to edit**, with the unsaved choices. Nothing is saved until **Save design**.

| # | Account | Steps | Expected |
|---|---|---|---|
| D3-1 | `admin` | Open Print designs, scroll to **Documents**. Pick **Invoice**. | Three cards: Classic (selected), Modern, Compact, each with a small drawing. Lists of the parts (Title and dates, Customer or supplier, Items table, Totals, Notes, Terms, Void notice) and of the columns (#, Description, Qty, Unit, Unit price, Discount, Tax, Amount). Required ones say **Required** and their Show switch is off-limits. The preview is the classic invoice. |
| D3-2 | `admin` | Choose **Modern**. | The preview shows a coloured title band across the page with INVOICE and the number in white, a tinted table header, more space. "You have changes that are not saved" appears. |
| D3-3 | `admin` | Choose **Compact**. | Smaller gaps and type (never below 8 pt), thinner rules. The invoice takes less height. Choose **Classic** again: the changes message goes away. |
| D3-4 | `admin` | Type **Customer** in the heading box of "Customer or supplier"; switch **Show the column Discount** off; type **Rate** as the heading of Unit price. | The preview says Customer instead of Bill to, has no Discount column (the totals line "Discount" stays), and Rate instead of Unit price. |
| D3-5 | `admin` | Try to switch off Totals, the Items table, or the Amount column. | Not possible: the switches are disabled and say Required. (Sending it to the server anyway answers 400 REQUIRED_SECTION / REQUIRED_COLUMN.) |
| D3-6 | `admin` | Press **Move Terms up**. | Terms now comes before Notes in the preview; a spoken message "Terms moved to position 1 of 2." is announced. Totals, the table and the title have no move buttons (**Fixed place**). The first and last movable parts have one button off. |
| D3-7 | `admin` | **Add a text block**: title **Bank details**, text `Pay to {company}, account 0123 4567 on {date}.`, position **At the end**. Add a second, **Terms of sale**, position **After the details**. | Both appear in the preview at their places, with the company name and today's date filled in. After five blocks the add button is disabled and says so. **Remove text block 2** removes it. |
| D3-8 | `admin` | Type `{secret}` in a text block and press **Save design**. | The page does not save; the message "Only {company} and {date} can be used between braces." stands beside that block. |
| D3-9 | `admin` | Save with the choices of D3-2 to D3-7. Open the version list. | A new version is current. Reload: the choices are still there. |
| D3-10 | `sales.manager` (any user who may issue invoices) | Open an invoice issued **before** D3-9 and press Download PDF. Then copy it as a new draft, issue it and download. | The old invoice still says Bill to, shows the Discount column and has no Bank details (it keeps its design). The new one is modern, says Customer, has Rate, no Discount column and ends with Bank details. |
| D3-11 | `sales.manager` | Download a **quotation** PDF. | Unchanged (Prepared for, classic): the choices are for the Invoice only. |
| D3-12 | `admin` | Pick **Expense claim**, choose Modern, hide **Approval trail**, **Attachments** and **Amount in words**, rename the notes heading, move **Attachments** above **Approval trail** (show them again first). | The preview follows each step. A claim printed by `service.engineer` after saving uses them. |
| D3-13 | `admin` | Pick **Payslip**, choose Compact, hide the **Basis** column, rename the footnote to "Computer generated, no signature needed". | The preview shows no Basis column and the new footnote. A payslip printed later (new run) follows; payslips already published do not change. |
| D3-14 | `admin` | For each of the other kinds (quotation, cash advance, payment voucher, requisition, leave application) choose each of the three styles. | Every style draws every kind without overlapping, clipped or cut text; amounts and totals are the same in all three. |
| D3-15 | `admin` | Press **Reset this document to default**, then **Save design**. | The document is classic again with all parts and columns; other documents keep their choices. The button is off while a document is at its default. |
| D3-16 | `admin` | Open the Audit log. | The save is listed: layout, hidden and renamed parts, the title and length of each text block, never its wording. |
| D3-17 | `hr.head` | Open /settings/print. | Not found; no menu entry. |
| D3-18 | `admin` (phone width, dark mode) | Open the page at 375 px and in dark mode. | No sideways scrolling; every row can be used (the heading box takes the full width, the move buttons sit below). |
| D3-19 | `admin` (Chrome, Safari) | Look at the preview. | The browser's own PDF viewer shows the document inside the page (not "This content is blocked"). |
| D3-20 | `admin` | Enter a text of 1,000 characters six times over in long Bengali text. | The preview says it cannot show texts this long; saving still works. Bengali letters print as `?` in the PDF (DR-17). |
