# Polish checklist (round 1, before the PO's findings)

## Checked by automated tests (kept)
- **Web, `web/e2e/menu.spec.ts` ("every menu entry opens a page")**: ten throwaway accounts built from the
  demo access levels of the ZOJE seed (`role-staff`, `-linemanager`, `-head`, `-branch`, `-hr`, `-payroll`,
  `-finance`, `-sales`, `-management`, `-admin`; seeded in `scripts/e2e-web.sh` in the throwaway database
  `orgflow_e2e_web`, never in the test server's `orgflow_zoje`; all modules on).
  Each link of the main navigation, the bell and the account menu is clicked. Each page must have
  a title, not be "Page not found", show no error banner, not scroll sideways at 375 px, and have no
  search field taller than 48 px. Every tab of the page is opened and checked the same way, and so
  is the first profile in People with all its tabs. Line manager and Administrator also run at 1366 px.
- **Android, `mobile/__tests__/menuRoles.test.tsx`**: for ten ZOJE accounts (`admin`, `service.engineer`,
  `sales.head`, `ctg.manager`, `hr.head`, `hr.officer`, `accounts`, `finance`, `dhaka.sales`, `chairman`;
  their permission sets are exported from the ZOJE seed by `scripts/export_role_fixtures.py` into
  `mobile/test-support/roleFixtures.json`, which holds all 20 accounts including the Owner `shamsul`) every Home card and
  every Me row (Administration included) is pressed; the screen it opens must not show the
  not-allowed state. A control test proves the check sees that state.
- **Visual sweep, `web/e2e/sweep.spec.ts`** (only with `E2E_SCREENSHOTS=<dir>`): every navigation page
  of a line manager and the Administrator at 1366 and 375 px, light and dark.

## Manual pass on the ZOJE test server (by role)

Sign in with each account of [test-accounts.md](test-accounts.md) (web at https://relaxed-gelding-ideally.ngrok-free.app, then the
phone) with every module switched on. For the accounts `admin`, `shamsul`, `chairman`, `intl.sales`, `country.manager`, `ctg.manager`,
`sales.head`, `hr.head`, `finance`, `accounts`, `dhaka.sales`, `ctg.sales`, `service.engineer` and `store`:

| # | Steps | Expected |
|---|---|---|
| P1 | Click every entry of the navigation, the bell and the account menu (phone: every Home card and Me row) | Each opens a titled page; none says "Page not found" or shows an error banner, except an entry the account does not hold, which must not be listed at all |
| P2 | Open People and the first profile; open every tab it offers | Each tab loads; a tab the account may not read is not offered |
| P3 | Repeat P1 at 375 px width on the web and in dark mode | No sideways scroll; text and figures stay readable |
| P4 | In People look for the Owner `shamsul` and the Administrator `admin` | Neither is a person in the directory (they have no employee record); the Chairman, Jianguo Zhou, is |
| P5 | Phone, first start of a test build with a built-in server address | The app goes straight to sign-in; "Use a different server" opens the empty server screen |

## Found and fixed
| Finding | Fix |
|---|---|
| Profile tabs (Leave, Attendance, Pay, Documents, History, Onboarding, HR sections) showed for another person when the permission was held only as "own" (the Employee level), ending in "Not found" banners. Web and Android. | `canFor(me, permission, employeeId)`: an own-only permission reaches only the signed-in person; wider scopes stay with the server. |
| `/tasks` scrolled sideways at 375 px (six-option segmented control). | `.segmented` wraps and is `max-width: 100%`. |
| Tapping the current page's entry in the mobile drawer left the drawer open. | Nav links close the drawer on click. |
| Shared `.search-field` had `flex: 1 1 240px`, which becomes a height in a column container (Messages list, Documents side, Tasks, Reports, HR choice search). | Default `flex: none`; only `.toolbar` and `.toolbar-fields` rows let it grow. The one-off Messages override is removed. |
| Month calendar: many "On leave: name" lines crowded out events. | Month cell: events, then holidays and task due dates, then one "N on leave" button that opens the week. Week/day lists: events, holidays, tasks, then leave. Android day list: events, holidays, tasks, then one "N on leave" row that expands to names. |

## Looked at, nothing to change
Home, People, Messages, Calendar, My leave, My attendance, My tasks (manager, 375 px and 1366 px,
light): no overlap or clipped content. Empty states use the shared EmptyState with a title and a hint.

## Not done or left for the PO
- Consistency pass on copy was limited to a scan of strings and money/date helpers (no change needed
  found); buttons such as "New message" are noun-first by the existing convention.
- A tab for a person reached by `reports`/`department`/`branch` scope can still answer "not found"
  when that permission's reach differs from the people-view reach; only the server knows. A backend
  per-person abilities field would remove it (not built).
- The dark-mode screenshots were captured but only a sample was inspected.
