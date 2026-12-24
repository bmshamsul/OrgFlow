# Test cases: the rest of the UI review (2026-12-24, part 2)

Accounts are in `docs/testing/test-accounts.md` (ZOJE). "Phone" is the Android app.

| # | Account | Steps | Expected |
|---|---|---|---|
| 1 | Sales manager (`sales.manager`) | Web: Documents with no folder visible to the account, then open an empty folder | The empty list shows a New folder button (with the create right) or an Upload a document button (with the upload right). An account without the right sees no button. Phone: same on Documents |
| 2 | Any | Open a list with more than 50 choices (time zones in Organization, country) and press the down arrow | At most 50 rows, then "Keep typing to narrow the list (N more)." Typing narrows it. Phone: the same line under a long picker sheet |
| 3 | Owner (`shamsul`) | Phone: Me, Administration, Audit log | Names appear for people and accounts in the entries. No preload of the whole directory: only the ids on screen are asked for |
| 4 | Payroll officer (`accounts`) | Web at 375 px: Payroll runs, open a run | The Details button of each line stays at the right edge while the table scrolls sideways |
| 5 | Payroll officer | Payroll inputs: type `1e5`, `abc`, `-3` in a quantity field; scroll the mouse wheel over a focused amount | Letters, `e` and a minus sign are not accepted; the wheel changes nothing; `150` then leaving the field with a value above the maximum shows "Enter a number from ..." |
| 6 | Any | Phone: sign-in screen, press Next on the keyboard in the email field; type the password and press Go | Focus moves to the password; Go signs in |
| 7 | Any | Web: open the bell, press Tab until focus leaves the panel | The panel closes |
| 8 | Any | Web: Home in a browser set to another time zone than the organization's | Dates and times (notifications, audit, approvals) are in the organization's zone; the leave calendar's today is the organization's day |
| 9 | Owner | Phone: People, type a name, pick a department, open a person, press Back | The search and the department stay. Same for team leave status, approvals (inbox or mine), claims, requisitions, quotations, invoices, customers |
| 10 | Owner | Web: Finance, Team expenses, tab To pay: go to page 2; open Paid: go to page 2; go back to To pay | Each list keeps its own page; the address shows `pay.page=2&paid.page=2`; reloading keeps both |
| 11 | Owner | Phone: add an employee, choose a branch only, press Back | "Discard changes?" appears. Same after a switch, a date or a check box |
| 12 | Any | Organization settings (web): click into the address field | The browser may offer the saved company address; employee forms never offer it |
