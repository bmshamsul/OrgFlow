# Phase 1 final readiness (hardening round after P1-L)

Date: 2026-12-13. Branch: `feature/orgflow-phase1-p1m-hardening` (stacked on P1-L, PR #16; nothing merged). This is an engineering report, not an approval record; it changes no PO decision, ADR status or approval field. Evidence: `evidence/P1-M/`.

## 1. Starting state (verified 2026-12-13)
`main` = `205c878`, unchanged. PRs #6 to #16 open, stacked in order, none merged; local and remote heads equal; no tags or releases. Branch protection unchanged. The working tree was clean at `585aab8`.

## 2. Ubuntu 24.04: BLOCKED
No VM is available: no virtualization tool on this Mac, no SSH host configured, none named in the repository. No cloud infrastructure was created and Ubuntu was not simulated. **Installation, upgrade, backup/restore and rollback on Ubuntu are NOT RUN.** The Mac rehearsals were re-run on the new code and passed (`rehearse-install-mac.txt`, `drill-backup-restore-mac.txt`); they are not Ubuntu evidence.

## 3. Fixed in this round (in-scope review findings)
| ID | Change | Test |
|---|---|---|
| Z-07 | An employee record no longer shows a manager the caller cannot open (list and detail). | `test_an_out_of_scope_manager_is_not_revealed...` |
| Z-08 | A department head must be an employee the caller may see; out of scope and unknown give the same answer. | `test_a_department_head_must_be...` |
| Z-09 | The transfer audit entry records the linked account and the implicit department/branch before and after. | `test_a_transfer_records...` |
| Z-12 | Added the two missing last-administrator races (removal vs removal, removal vs deactivation). Both leave exactly one administrator; no code change was needed. | `test_concurrent_removals...`, `test_a_removal_racing_a_deactivation...` |
| A-03 | The CSRF secret is rotated at login, logout and password change. | `test_the_csrf_secret_changes...` (fails with the old call) |
| A-04 | Android: a request whose token was rotated by another request while it was in flight is retried, not treated as a revoked session. | mobile `session.test.ts` (fails without the fix) |
| O-06 | Restore refuses a backup that does not match its checksum; `--replace` needs a typed confirmation and refuses while `orgflow-web` runs. | backup drill |
| O-07 | The encrypted backup streams from `pg_dump` into `age`; no plaintext dump is written to disk. | backup drill |
| Web | Responsive layout below 760 px (menu becomes a scrolling bar, no sideways page scroll). | phone-width journey |
| Web | Journey for creating, renaming and deactivating a department and a branch (closes the gap under criterion 3). | journey 6 |

Test-only change: the E2E backend raises the per-address auth throttle so 13 journeys can sign in from one address (`tests/settings_with_dummies.py`); production settings are unchanged.

## 4. Verification
| Check | Result | Kind |
|---|---|---|
| Fresh clone of `e117b51`, `make setup && make test-all` | PASS: backend 691, web 20, mobile 53, lint, typecheck, boundaries, contract, audit policy, secret scan, lockfiles (51 s) | automated, macOS |
| `make check-security` | PASS: bandit clean, pip-audit no known vulnerabilities, npm 0 critical / 0 high (8 moderate prod, 9 dev, `glob`/`minimatch`, already tracked) | automated |
| Gate proofs | PASS, 7 of 7 breaks caught | automated |
| Web journeys, Chromium | PASS 13/13 | browser, macOS |
| Web journeys, Firefox | PASS 13/13 (axe checks skipped: the axe script crashes Playwright's Firefox; they run in Chromium and WebKit) | browser, macOS |
| Web journeys, WebKit | PASS 13/13 | browser, macOS |
| Android debug build (prebuild + Gradle, current code) | PASS; release manifest: `INTERNET` only (plus AndroidX internal), `allowBackup=false`, no cleartext | build |
| Android Maestro flows on emulator `Medium_Phone_API_37.0` | PASS 3/3: connect with host confirmation, sign in, directory search, detail, profile, sign out, forced re-login after server-side deactivation | runtime, emulator |
| Cross-client (web and Android, one backend) | PASS 5/5 steps | runtime, emulator + browser |
| Mac install/upgrade/rollback/nginx rehearsal | PASS | Mac rehearsal (not Ubuntu) |
| Mac backup/restore drill (now also: tampered-file restore refused, `--replace` without confirmation refused) | PASS | Mac rehearsal (not Ubuntu) |
| Android release build, signing, physical device | NOT RUN (signing not authorized; no device) | |
| File upload/download | Not applicable: Phase 1 has no file storage | |

## 5. Security review areas (requested list)
| Area | State |
|---|---|
| Authentication, sessions, CSRF | Reviewed (P1-L, A-xx); A-01 to A-05 fixed; A-06, A-07 open (Low) |
| Authorization, RBAC, module permissions, API endpoints | Reviewed (Z-xx); every route in the 285-case matrix; Z-01, Z-03, Z-04, Z-06, Z-07, Z-08, Z-09 fixed |
| Organization-level isolation | Not applicable as multi-tenancy (single client per installation, no `tenant_id`, tested); within the organization, scope isolation is tested |
| Sensitive data exposure | Z-07 fixed; logs redact secrets (tested); `/system/info` exposes no organization name |
| File upload/download | Not in Phase 1 |
| Input validation, SQL injection | Unknown fields and parameters rejected; ORM only; no raw SQL with user input (bandit clean) |
| XSS | No HTML sinks in the web client, strict CSP, lint rule |
| CORS | None configured: the web client is same-origin; mobile uses bearer tokens |
| Secrets and environment | Env file root-only, never logged; verify command checks it |
| Audit | Append-only at database level for the runtime role (tested) |
| Mobile | Secure store, HTTPS only (release), host confirmation, no cleartext, A-04/A-05 fixed |

Severity count after this round: Critical 0, High 0 open, Medium 2 open (Z-02 PO decision, O-04 partly mitigated), Low 11 open, Info 9 open. **The human security review is PENDING**: no human reviewer has been named.

## 6. Still open: decisions (PO), not engineering defects
Part I items I-1 (Z-02 grant ceiling), I-2 (Z-05), I-3 (audit-severity wording), I-4 (temporary password expiry), I-5 (O-04 additive migrations), I-6 (release signing), I-7 (`age`), I-8 (`pytest-cov`), I-9 (human reviewer); DR-43, DR-28, DR-23, DR-13/14 confirmation; ratification of the P1-J early start, of the review-fix behaviour rules and of this round's changes; G1/G2 decisions for P1-B to P1-L.

Open Low items that remain engineering work: A-06 (throttle race), A-07 (password-change throttle, shared cache), A-10 (discovery redirect check), O-11 (systemd hardening, to be tuned on the VM), O-12 (retention by day), O-13 (env-file parsing), Z-13 (login-history append-only).

## 7. Readiness
**Not ready for Product Owner acceptance.** Blockers: (1) criterion 11, Ubuntu 24.04 install, upgrade, backup/restore and rollback: BLOCKED (no VM); (2) criterion 12, human review: PENDING; (3) the PO decisions in section 6. Everything that can be verified without a VM and without a human reviewer passes.
