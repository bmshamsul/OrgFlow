# Phase 1 development completion

Last updated: 2026-12-13. Branch: `feature/orgflow-phase1-p1n-completion` at `f34824e` (stacked on the hardening branch, PR #17, which is stacked on #16; nothing merged, `main` = `205c878`). This is an engineering status report. It records no PO decision, approval or acceptance; the PO approval fields of all milestone reports are unchanged.

**Status: PHASE 1 DEVELOPMENT COMPLETE — READY FOR PRODUCT OWNER DEVICE TESTING AND DEPLOYMENT VALIDATION.** Every approved Phase 1 requirement below is implemented and the development-level verification in section 3 passes. This is not Phase 1 acceptance: physical-device testing, the Ubuntu 24.04 deployment stage, the human security review and the PO decisions in section 6 are still open.

## 1. Requirements and implementation status
Scope: plan section 1 and the catalogue items it names (ORG-01..06, MOD-01..06, USR-01..08, SEC-01..08, SEC-09 admin part, INT-01, INT-02, INT-04, RPT-01 basic). The platform column of `docs/product/feature-catalogue.md` (W = web, M = mobile) decides what each client must offer.

| Item | Requirement (platforms) | Backend | Web | Android |
|---|---|---|---|---|
| ORG-01 | Organization profile (W, M read) | Done | Done (edit) | **Done this round** (read-only screen, needs `organization.profile.view`) |
| ORG-02 | Organization settings (W) | Done | Done | n/a |
| ORG-03 | Departments (W, M read) | Done | Done (tree, create, edit, deactivate, reactivate) | **Done this round** (read-only tree) |
| ORG-04 | Branches (W, M read) | Done | Done | **Done this round** (read-only list) |
| ORG-05 | Employee directory (W, M) | Done | Done (search, filters, paging, create, edit, transfer, deactivate) | Done (search, paging, detail) |
| ORG-06 | Hierarchy: reporting lines and department tree (W, M read) | Done | Done | **Done this round** (direct reports on the employee screen, department tree) |
| MOD-01..06 | Module and feature configuration, dependencies, gates, separation from permissions | Done (four gates, registry, dependency reasons) | Done (toggles with blocker reasons) | Navigation follows enabled modules |
| USR-01 | User account creation (W) | Done | Done; **display-name edit added this round** | n/a |
| USR-02, USR-03 | Roles and permissions (W) | Done | Done (permission and scope grid, system role read-only) | n/a |
| USR-04, USR-05 | Department and branch access (W, API) | Done (scopes, access targets, 404 out of scope) | Done (assignments with targets, effective-access preview) | Enforced by the API |
| USR-06 | Activation and deactivation (W) | Done (sessions revoked at once) | Done | Forced sign-out on the next request |
| USR-07 | Login history (W) | Done; **append-only for the runtime role this round** | Done | n/a |
| USR-08, SEC-03 | Secure authentication (W, M) | Done (web session with CSRF, mobile rotating tokens, throttling, forced password change) | Done; **sign out on all devices added this round** | Done (secure store, single-flight refresh, sign out everywhere) |
| DR-18 (a) | Self-service reset by email when SMTP is configured; administrator reset always | Done | **Done this round**: request page and the `/reset-password` page the emailed link opens (it was missing, so the link led to "page not found") | **Done this round**: reset request from the sign-in screen when the server offers it |
| SEC-01, 02, 04, 05 | RBAC, department and branch restrictions, enforcement | Done (285-case route matrix) | Usability guards only, by design | Usability guards only, by design |
| SEC-06..08, SEC-09 (admin) | Audit with actor and timestamp, administrative-action history | Done (append-only at database level) | Audit log viewer | n/a |
| INT-01, 02, 04 | `/api/v1`, in-process interfaces, consistent errors | Done (import contracts, one error shape) | Every error code mapped to a message | Error codes mapped |
| RPT-01 (basic) | Basic employee list | Directory list | Done | Done |

Out of Phase 1 and not built (plan section 1): iOS, files, notifications/push, approvals engine, background jobs, HR detail, optional business modules, PDF, import/export, MFA. The requested priority "notifications and integrations" therefore has no Phase 1 work.

## 2. Changes since the P1-M readiness report
- **Android:** organization, departments and branches screens; direct reports on the employee screen; email reset request on sign-in; discovery never follows a redirect (review A-10); token-rotation race fix (A-04, in PR #17).
- **Web:** forgot-password and reset-password pages; user display-name edit; sign out on all devices; responsive layout and department/branch journeys (PR #17).
- **Backend:** login history append-only for the runtime role (migration `accounts.0003`, `deploy/db-grants.sql`, checked by `orgflow_verify_install`; review Z-13). Earlier in PR #17: Z-07, Z-08, Z-09, A-03, Z-12 tests.
- **Test harness:** the emulator scripts set the emulator's `hide_error_dialogs` developer setting, wait for the device to settle, clean up reliably (a cleanup step stopped early under `set -e` and left servers running), and the relaunch wait is 30 s. These failures were all emulator and harness problems; no app defect was found.

## 3. Verification (2026-12-13)
| Check | Result | Kind |
|---|---|---|
| Fresh clone of `f34824e`: `make setup && make test-all` | PASS in 57 s: backend **693**, web **26**, mobile **60**, lint, typecheck, import contracts, contract check, audit policy (0 critical, 0 high), secret scan, lockfiles | automated |
| Web journeys, Chromium / Firefox / WebKit | PASS 14/14 each (`evidence/P1-N/e2e-web-*.txt`; axe checks run in Chromium and WebKit) | browser runtime |
| Web production build | PASS, `index.js` 375 kB (111 kB gzip) | build |
| Android debug APK from current code | PASS (prebuild and Gradle); release manifest `INTERNET` only, `allowBackup=false` | **build only** |
| Android Maestro flows, emulator `Medium_Phone_API_37.0` (Android 17) | PASS 4/4: smoke; organization, departments, branches, direct reports; forced re-login after deactivation (`evidence/P1-N/e2e-mobile.txt`, screenshots 01 to 08) | **emulator runtime** |
| Cross-client (web and Android on one backend) | PASS 5/5 steps, twice in a row after the harness fixes (`evidence/P1-N/cross-client-e2e.txt`) | emulator and browser runtime |
| Gate proofs | PASS 7/7 (last run on PR #17; this round added no gate) | automated |
| Mac install, upgrade, rollback and backup/restore rehearsals | PASS (`rehearse-install-mac.txt`, `drill-backup-restore-mac.txt`) | Mac rehearsal, **not Ubuntu evidence** |

Before the harness fixes, about ten emulator runs failed. Every failure had one of three causes: the emulator's "System UI isn't responding" dialog after a cold boot, a slow first start after relaunch, or servers left running by the cleanup bug (section 2). None pointed to an app defect, and the final runs above passed.

## 4. Remaining engineering items (none is a Phase 1 requirement)
| ID | Severity | Item | Plan |
|---|---|---|---|
| A-06 | Low | Login throttling is check-then-act without a lock; overshoot bounded by 3 workers and nginx | Hardening backlog |
| A-07 | Low | Password change has no pair throttle; DRF throttles use per-process memory | Hardening backlog (a shared cache may need a decision) |
| O-11 | Low | More systemd hardening directives | Tune with `systemd-analyze security` on the Ubuntu VM |
| O-12 | Low | Retention counts backups, not days | Deployment stage |
| O-13 | Low | The environment file is sourced by shell scripts and parsed by systemd differently (mitigated by documented plain values) | Deployment stage |
| Info | Info | A Node `url.parse()` deprecation warning appears during the test run; it comes from a toolchain dependency (source not traced) | Watch |
| Expo drift | Info | `expo` 58.1.2 vs 58.1.3, `expo-router` 58.0.35 vs ~58.1.0 | PO decision (dependency change) |

## 5. Blocked development tasks
None of the approved requirements is blocked. Work that would follow a PO decision:
- **I-1 / Z-02** (grant ceiling): code change in `accounts/roles.py` if chosen.
- **I-2 / Z-05** (placement rule): code change in `people/api.py` if scenario 10 is chosen; documents otherwise.
- **I-4 / A-08** (temporary password expiry): model field, check and migration if chosen.
- **I-5 / O-04** (additive migrations): `deploy/upgrade.sh` change.
- **I-6 / DR-22** (release signing): build and upgrade scripts.
- **I-8** (`pytest-cov`): new dev dependency.

## 6. Product Owner decisions required
Part I items I-1 to I-9 (including Z-02 and O-04); DR-43, DR-28, DR-23; DR-13 and DR-14 confirmation; ratification of the P1-J early start, of the review-fix behaviour rules (privileged-target, own-role-widening and self-link refusals) and of the changes in PR #17 and this branch (including the Android read screens added from the catalogue's mobile column); the G1/G2 decisions for P1-B onward; the Expo patch updates; whether the organization name may be public on `/system/info`.

## 7. Deferred to the PO's testing and deployment stage
- **Physical Android device tests:** NOT RUN (no device; release signing not authorized).
- **Ubuntu 24.04:** install, configuration, services, nginx and TLS, reboot persistence, upgrade, backup/restore, rollback: NOT RUN (no VM). Scripts and guides are ready: `docs/operations/`, `deploy/`, `scripts/rehearse-install.sh`, `scripts/drill-backup-restore.sh`.
- **Human security review:** PENDING (reviewer not named).
