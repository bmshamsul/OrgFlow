# P1-H report: Web client

Date: 2026-12-12. Branch: `feature/orgflow-phase1-p1h` (stacked on P1-I, PR #12; none merged). Gate: **G2** (PO runs the web app). Evidence folder: `evidence/P1-H/` (`e2e-web.txt`, five screenshots). Also on this branch: default roles at bootstrap, as decided by the PO on 2026-12-12 (Part H).

## 1. Scope delivered (against card P1-H)
| Card item | Result |
|---|---|
| Shell, `/me`-driven navigation, route guards | Sidebar items follow `/me` permissions and enabled modules; direct URLs without permission show "No access"; unknown URLs "Page not found". Usability only, the server enforces. |
| Login, logout, session expiry, CSRF, forced password change | Cookie session with `X-CSRFToken` on every unsafe call and one retry with a fresh token after `CSRF_FAILED`; a 401 mid-use returns to sign-in with "Your session has ended"; forced password change blocks everything else. |
| Change password, organization profile and settings | Account page; organization page (settings fields read-only without `organization.settings.manage`). |
| Departments tree, branches | Tree with create, edit, deactivate (confirmation when access targets point at it), reactivate; branches table. |
| Employee directory | Search, department (with sub-departments), branch, status filters, paging; create, edit, transfer, deactivate (asks for a replacement manager when needed), reactivate. |
| Users | List, create (one-time password shown once), detail, deactivate/activate, reset password, link/unlink employee, sign out everywhere. |
| Roles and permission editor, effective-access preview | Grid of permissions with one scope each; system roles read-only; organization-only permissions offer only that scope; deactivate, delete. |
| Role assignments with access targets | Assign a role to a user, add/remove department (with sub-departments) and branch targets. |
| Module and feature configuration | Per-module and per-feature toggles; blocked changes are disabled with the server's reasons. |
| Audit log, login history | Cursor feeds with filters and "Load more". |
| i18n scaffolding, error mapping, 403/404/update/maintenance pages | One English dictionary behind `t()`, language follows the organization setting; every backend error code has a message (tested); 426 and 503 show full-page notices. |

Not built: a screen for the sensitive-access list (an API exists; the card does not list a screen), and no language other than English (DR-12: English first).

## 2. Changes outside `web/` (needed by the web client)
- `GET /permissions` now returns `organization_only` so the editor does not guess which permissions accept only the organization scope (new test; schema and client regenerated).
- List endpoints document their query parameters in the OpenAPI schema (so the generated client types them).
- `bootstrap_organization` creates the four default roles (PO decision, 2026-12-12).
- `scripts/e2e-web.sh` and `make e2e-web` (see section 3).

## 3. Verification (2026-12-12)
| Command | Result |
|---|---|
| `make test-all` | exit 0: lint, typecheck, boundaries (3 contracts kept), backend **654**, web **20**, mobile 51, contract check, audit policy (0 critical, 0 high; moderates reported), secret scan, lockfiles |
| `make e2e-web` | **11 passed** (11.4 s), see `evidence/P1-H/e2e-web.txt` |
| `make pre-commit` | all hooks passed |
| `pnpm --filter @orgflow/web build` | `index.js` 370.57 kB (110.57 kB gzip), CSS 3.07 kB, HTML 0.69 kB |
| Secret scan of `web/dist` | clean |

`make e2e-web` creates the throwaway database `orgflow_e2e_web` (recreated each run), seeds synthetic data and five test users with a random per-run passphrase, starts the API on port 8100, builds and serves the web app with `vite preview` on 4173 (same origin, `/api` proxied), and runs Playwright in Chromium.

## 4. Automated tests
- **Vitest + RTL + MSW (20):** sign-in page; CSRF header on login; no web storage use; CSRF retry; login error text; session expiry; sign-out; forced password change; error-code coverage; 426 and 503 pages; navigation from `/me`; people module off hides Employees; no-access and not-found pages; blocked module toggle; directory filters reach the API; one-time password; role editor read-only for system roles and organization-only scope.
- **Playwright (11 journeys):** CSP and storage; login, wrong password, logout; forced password change; directory search and detail; create employee (and duplicate code); create role and assign with a target, then preview effective access; administrator ends a user's sessions and that user is sent to sign-in; deactivated user is rejected; module toggle; audit log, login history and admin pages; a user without permission.
- **Accessibility:** axe (WCAG 2.0/2.1 A and AA) runs inside the journeys on login, employees, new employee, new role, modules, audit log, login history, roles, users, departments, organization, employee detail, user detail and the role editor: no violations. axe runs in the real browser; running it in jsdom would need a new dependency.
- **Console errors:** every journey fails on a console error, page error or CSP violation. API answers 400, 401, 403, 404 and 409 that the journeys provoke on purpose are the only ignored messages.

## 5. Security requirements
| Requirement | Evidence |
|---|---|
| No tokens in localStorage or sessionStorage | unit tests and the CSP journey; the session cookie is HttpOnly (`document.cookie` does not show it) |
| Strict CSP in the served build | `<meta>` in the built `index.html` and a header from `vite preview`: `default-src 'self'`, no `unsafe-inline` or `unsafe-eval`, `frame-ancestors 'none'` (header only); journeys run under it with no violations. Production sends the same header from nginx (P1-K). |
| `dangerouslySetInnerHTML` banned | ESLint rule; lint passes |
| CSRF header on unsafe calls | unit test and live journeys |
| No secrets in the bundle | scan of `web/dist` clean |
| Production audit clean or waived | 0 critical, 0 high; 8 moderate (`glob`, `minimatch`) reported, tracked in section 11a |

## 6. Exit criteria
| Criterion | Status |
|---|---|
| All journeys pass against a seeded backend | Met (11 of 11) |
| Accessibility checks pass | Met |
| No console errors in journeys | Met |

## 7. Deviations to know about
1. **Module-toggle journey uses test modules.** No optional module is available in this release (PO decision), so nothing real can be toggled. `make e2e-web` runs the backend with `tests.settings_with_dummies`. The journey enables `dummy_a`, sees it listed under "Modules turned on" on Home (added for this purpose), and sees its API route change from 403 `MODULE_DISABLED` to 200 and back. No real navigation entry depends on an optional module yet.
2. **Departments and branches** are covered by axe and the shared components, but no journey creates or edits one.
3. The E2E operator role holds every permission at organization scope. It exists only in the throwaway database.

## 8. Defects found by the live run and fixed
- The API rejected logins from the web origin until `ORGFLOW_PUBLIC_URL` was set to the browser's origin (`CSRF_TRUSTED_ORIGINS`). This is deployment configuration for P1-K; the e2e script sets it.
- Sign-out left the old session on screen (clearing the query cache detached the session query). Fixed, with a test.
- Eleven backend error codes (for example `INVALID_CREDENTIALS`) had no message. Fixed, with a test over the full code list.
- The role editor guessed organization-only permissions from the wrong field. Fixed by the API field above.

## 9. Open issues and decisions (PO)
1. Gate G2 for the web client: run `make e2e-web`, or start the API and `pnpm --filter @orgflow/web dev`.
2. Expo SDK 58 patch updates (`expo` 58.1.3, `expo-router` ~58.1.0): not decided, pins kept.
3. May the organization name be public on `/system/info`: not decided, not exposed.
4. DR-43 (support model), the Ubuntu 24.04 VM for P1-K, the earlier branch-protection items.
5. Proposed review date 2027-01-11 is still "PROPOSED by Kiro, needs PO confirmation".
6. Next: P1-J (cross-client tests and CI consolidation).

## 10. Memory/docs updated
AGENTS.md commands; plan status table; this report and its evidence; `.kiro/memory/`.

## 11. PO approval
(written by the PO only)
