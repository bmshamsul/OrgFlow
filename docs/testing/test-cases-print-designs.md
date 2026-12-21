# Test cases: Print designs (D1: the print design applied to quotations, invoices and payslips)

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
