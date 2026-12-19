# Test cases: the built-in Owner access level, by role

Test server: https://relaxed-gelding-ideally.ngrok-free.app, database `orgflow_zoje`. Accounts: [test-accounts.md](test-accounts.md).
Passwords are in the Product Owner's environment file, not in this repository.

The Owner level (PO decision 2026-12-19) holds every registered permission at organization scope. Only an Owner gives or removes it, or acts on an
Owner's account (reset password, deactivate, reactivate, sign out). The last active Owner cannot lose the level or be deactivated. A module that is
off still blocks the Owner. The Administrator is unchanged.

Order matters: O1 to O3 first, then O4 to O7. O7 changes the second account back.

| # | Account | Steps | Expected |
|---|---|---|---|
| O1 | `admin` | Users > open `shamsul` > Reset password, Deactivate, Sign out everywhere | Each is refused: "This account holds the Owner level; only an Owner can act on it." The refusal is in the audit log. |
| O2 | `admin` | Users > open any ordinary account > Access: look for the Owner level in the list of levels to give | Owner is not offered. Sending it through the API answers 403. |
| O3 | `admin` | Access levels > open Owner | Shown as a built-in, read-only card. Edit, delete and deactivate are not offered. Creating a custom level named "owner" is refused. |
| O4 | `shamsul` | Users > pick an ordinary account (for example `store`) > give the Owner level | Allowed. The audit log shows a security entry for the assignment. `store` now sees every menu entry for the modules that are on. |
| O5 | `shamsul` | Deactivate `store` (now an Owner), then, as `admin`, try to reactivate `store` | Deactivation works (another Owner remains). `admin` is refused on reactivation; the account stays inactive. |
| O6 | `shamsul` | Reactivate `store` | Works, and the audit log shows a security entry for the activation. |
| O7 | `shamsul` | Remove the Owner level from `store` | Works (security entry). `store` is an Employee again. |
| O8 | `shamsul` | Open your own account | Deactivate is not offered on your own account. Through the API, `POST /api/v1/users/<own id>/deactivate` answers 409 (the last Owner). |
| O8b | `shamsul` | Open your own account > Access: try to remove your own Owner level | Not offered on your own account. Through the API it answers 403 "You cannot change your own role assignments" (the self-assignment rule, not the last-Owner rule). |
| O9 | `shamsul` | Payroll > Runs, Employees > any profile > HR private fields, Finance > Reports | All open and show data. |
| O10 | `shamsul` | Settings > Modules: switch Payroll off, open /payroll | "Page not found" or module disabled even for the Owner. Switch it back on. |
| O11 | server | `manage.py assign_owner --email chairman@zoje.test` twice, then remove the level again as `shamsul` | The first run prints that the level was given, the second that it was already held; one audit entry as the system actor. |
