# Test cases: employees change some of their own details

Server: the ZOJE test installation. Accounts are in `docs/testing/test-accounts.md` (passwords are in
the PO's environment file). Needs the HR module on. Setup for an existing database, once, as the
migrator user: `cd backend && uv run python manage.py hr_default_self_edit` (turns on "The employee can
change this at any time" for emergency contact name, phone, relation and present address; safe to
repeat; prints what changed).

| # | Account | Steps | Expected |
|---|---|---|---|
| S1 | `service.engineer@zoje.test` (web) | Open **My HR record**. | A "Personal contact" card shows personal email and phone, with an Edit button. |
| S2 | same | Edit the card: set email `me@home.test`, phone `+8801712345678`, Save. | "Saved." appears and the card shows the new values. |
| S3 | same | Edit again, email `nope`, Save. | The email field says "Enter a valid email address."; nothing changes. |
| S4 | same | On the Personal section of My HR record press Edit. | Only emergency contact name, phone, relation and present address are inputs. Other fields (for example gender, national ID) stay read-only. |
| S5 | same | Change the emergency contact name, Save. | "Personal saved" toast; the new name shows. |
| S6 | same (web) | Open your own page in People. | The same Edit buttons are there even without HR permissions. |
| S7 | `service.engineer@zoje.test` (Android) | Me > My HR record > Details. | "Personal contact" card with Edit; saving shows "Details saved."; a bad email shows the field message. |
| S8 | same (Android) | Edit the Personal section. | Only the four fields above are inputs. |
| S9 | `service.engineer@zoje.test` | Open a colleague's profile. | No Edit on their personal contact (no HR right); personal contact is not shown unless allowed. |
| S10 | `hr.head@zoje.test` | Settings > HR > Fields > Emergency contact name > turn off "The employee can change this at any time", Save. | The setting is saved. |
| S11 | `service.engineer@zoje.test` | Reload My HR record, Personal section. | Emergency contact name is now read-only. |
| S12 | `hr.head@zoje.test` | Turn the switch on again. | S5 works again. |
| S13 | Owner `shamsul` (no employee link) | Open My HR record. | No personal-contact card (not linked to an employee); no error loop. Calling `GET /api/v1/me/contact` returns 400 NO_EMPLOYEE. |
| S14 | HR module off | `GET /api/v1/me/contact` still works (People is core); HR fields are not offered. | Contact edit works; the HR sections are not shown. |
