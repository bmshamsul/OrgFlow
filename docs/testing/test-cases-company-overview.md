# Test cases: Company overview (Reports page)

Data: the ZOJE demo company (`seed_demo_company`, Payroll, Finance and Sales seeds). Accounts are in `docs/testing/test-accounts.md`; passwords come from the environment file. Every module is switched on. For a payroll figure the month needs a finalized payroll run (the demo seeds have none; finalize one first, or the Payroll cost card is correctly absent).

The Reports page opens on **Company overview**. **All reports** (second tab) is the old list. A person whose rights give no overview figure at all sees only the list.

## A. Chairman (`chairman@zoje.test`, Management level, whole company)

| # | Steps | Expected |
|---|---|---|
| A1 | Sign in, open Reports. | Tab "Company overview" is selected. Cards: People (the headcount), Joined, Left, Turnover, and the cards of the modules that are on (Attendance, Leave, Payroll cost, Claims, Invoiced, Collected, Open quotations, Tasks, Approvals). Each card has a big value, a change line such as "+3 (+9.7%) vs last month" with an arrow and, where there is history, a small 12-month line. |
| A2 | Read the change line of a card that went down (for example Collected). | It starts with "−", has a down arrow and is red only when down is bad for that figure. The words carry the meaning too (screen reader: "Down ... , worse"). |
| A3 | Scroll. | Groups People, Time, Money, Sales, Work. Each section: title, one plain sentence, one chart, link "See the full report". The People chart is stacked bars by office with department colours, a legend and the office total at the end. |
| A4 | Money section. | "Payroll cost by department": columns, totals only. No person's name or pay appears anywhere (also not in the hidden tables). "Budget and spend by department": paired bars (Budget, Spent). |
| A5 | Sales section "Invoiced and collected by month". | Twelve months as grouped columns (two series, legend). Only the highest bar is labelled. |
| A6 | Choose "This quarter", then "This year". | The note under the filters changes (period and dates), figures reload, change lines say "vs last quarter" / "vs last year". The address keeps `period=...`. |
| A7 | Choose Custom. | Two date fields appear and "Choose both dates to see this period." Enter From after To: an alert says to choose a start date that is not after the end date and nothing is requested. Enter a valid range: figures reload for "Chosen dates". |
| A8 | Open the Office select, choose "Dhaka Office". | Figures reload for Dhaka only (headcount smaller). "Clear filters" appears. Budget cards and the budget chart disappear (a budget belongs to a department, not an office). |
| A9 | Choose a department. | Figures narrow further. The People chart and sentence follow. |
| A10 | Click the People card. | Opens the Employee report with `from` and `to` of the period (and the office or department chosen) in the address. |
| A11 | Click "See the full report" under Payroll cost. | Opens the Payroll report with the dates. |
| A12 | Open the "All reports" tab. | The list of reports with search; opening one works as before. |
| A13 | Resize to 375 px; switch the system to dark mode. | One column of sections, two columns of cards, no horizontal scrolling, text readable, charts keep their colours (blue first, orange second). |

## B. Managing Director (`md@zoje.test`, Management level)

| # | Steps | Expected |
|---|---|---|
| B1 | Open Reports. | Same cards and sections as the Chairman. |
| B2 | Compare Payroll cost to the sum on the Payroll report. | The card equals the gross total of the finalized run of the month. |

## C. Country Manager Dhaka (`country.manager@zoje.test`, Branch Manager)

| # | Steps | Expected |
|---|---|---|
| C1 | Open Reports. | Only Dhaka figures: The People card counts the Dhaka Office only. |
| C2 | Open the Office select. | Only "Dhaka Office". China and Chittagong are not offered. |
| C3 | Look for Payroll cost and Budget cards. | Absent (a branch manager holds neither totals-only money right). |
| C4 | Edit the address to `?branch=<id of Chittagong>`. | Not found message (404 from the server), no figures. |

## D. Head of Sales (`sales.head@zoje.test`, Sales Manager)

| # | Steps | Expected |
|---|---|---|
| D1 | Open Reports. | Sales cards only (Invoiced, Collected, Open quotations) and, if shown, Work cards for his reports. No People card, no Payroll cost. |
| D2 | Sales section. | "Invoiced and collected by month" covers his own and his reports' documents only. |
| D3 | Click "See the full report" under a section. | Opens the Sales report. |

## E. HR & Admin Manager (`hr.head@zoje.test`, HR Manager)

| # | Steps | Expected |
|---|---|---|
| E1 | Open Reports. | People cards (People, Joined, Left, Turnover) and Leave cards. No Payroll cost card and no Money group (HR holds no payroll right). |
| E2 | Open the Department select. | All departments (organization-wide people right). |

## F. Sales Executive (`dhaka.sales@zoje.test`)

| # | Steps | Expected |
|---|---|---|
| F1 | Look at the menu. | No Reports entry (no report right). |
| F2 | Open `/reports` directly. | The list view says there are no reports for you, or Page not found; no overview figure is shown. |

## G. Android (phone)

| # | Steps | Expected |
|---|---|---|
| G1 | Chairman: Me > Reports. | Segmented control "Company overview / All reports". The overview shows the period segments, Office and Department chips, then KPI cards in two columns. |
| G2 | Tap the People KPI card. | Opens the phone's Employee report. A card whose report has no phone screen (Payroll cost) is not a button. |
| G3 | Sections. | Same charts as the web, one sentence each. A section whose report has no phone screen says "Open this report on the web" instead of a link. |
| G4 | Tap the Office chip, choose a branch, then "Clear filters". | Figures reload each time. |
| G5 | Custom period. | Both dates are needed; the wrong order shows an error and nothing loads. |
| G6 | Sales head. | Only the sales and work cards. |
| G7 | Dark mode and font scale 2.0. | Cards wrap, nothing overlaps. |

## H. Privacy checks

| # | Steps | Expected |
|---|---|---|
| H1 | As a Department Head with 1 to 2 people in reach and the totals-only payroll right (add the right temporarily), open Reports. | No Payroll cost card: a total over fewer than three people is never shown. |
| H2 | As the Administrator (`admin@zoje.test`), open `/reports`. | No overview (no business right); the page does not list business reports. |
