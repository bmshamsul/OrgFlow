# Polish checklist (round 1, before the PO's findings)

## Checked by automated tests (kept)
- **Web, `web/e2e/menu.spec.ts` ("every menu entry opens a page")**: ten accounts built from the
  demo access levels (`role-staff`, `-linemanager`, `-head`, `-branch`, `-hr`, `-payroll`,
  `-finance`, `-sales`, `-management`, `-admin`; seeded in `scripts/e2e-web.sh`, all modules on).
  Each link of the main navigation, the bell and the account menu is clicked. Each page must have
  a title, not be "Page not found", show no error banner, not scroll sideways at 375 px, and have no
  search field taller than 48 px. Every tab of the page is opened and checked the same way, and so
  is the first profile in People with all its tabs. Line manager and Administrator also run at 1366 px.
- **Android, `mobile/__tests__/menuRoles.test.tsx`**: for ten roles (permission sets exported by
  `scripts/export_role_fixtures.py` into `mobile/test-support/roleFixtures.json`) every Home card and
  every Me row (Administration included) is pressed; the screen it opens must not show the
  not-allowed state. A control test proves the check sees that state.
- **Visual sweep, `web/e2e/sweep.spec.ts`** (only with `E2E_SCREENSHOTS=<dir>`): every navigation page
  of a line manager and the Administrator at 1366 and 375 px, light and dark.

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
