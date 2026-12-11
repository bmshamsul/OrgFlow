# P1-A report: Repository, tooling and compatibility spikes

**Status (added 2026-12-10 after the report was delivered): APPROVED at G1 by the Product Owner with a conditional exit.** The approval is recorded in `docs/planning/decision-register.md` Part H (entry "P1-A G1 decision and related approvals", message "Approve all"). S5-iOS is recorded as **NOT RUN / DEFERRED** (iOS is outside Phase 1), not as passed. How to read this report: (1) **original P1-A evidence** is sections 1, 3, 5, 6 and 8 (unchanged); (2) **findings before PO approval** are sections 2, 4 and 7, each marked with a dated "Resolved by G1" note where the PO's G1 decision answered them; (3) the **final G1 decision and conditional exit** are in section 10 and in the decision register Part H. Sections 1 to 8 are otherwise unchanged; section 9 carries the approval statement the PO confirmed on 2026-12-10, transcribed by Kiro (see the transcription note in section 9). **Current approval of record (PO decision G-1, 2026-12-11): `docs/planning/decision-register.md` Part H.** The signature placeholder in section 9 is superseded, not filled; it is kept unchanged as historical text, and no name, signature or signing date exists. *(This sentence was corrected on 2026-12-11; it previously said the placeholder was reserved for the PO.)*

Date: 2026-12-10. Branch: `feature/orgflow-phase1-p1a`. Base: `cccf18c` (docs branch `docs/p1a-decisions-and-plan-rev2`, which carries the PO approvals; `main` does not yet).
Authorization: PO message of 2026-12-10 ("Execute Phase 1, Work Package P1-A"), logged in decision-register.md Part H together with the Android-first / no-iOS instruction.

## 1. Scope delivered (against the P1-A card)
| Card item | Result |
|---|---|
| Monorepo layout, uv project, pnpm workspace, lint/format/type configs, Makefile, pre-commit (local hooks), `.python-version`, `engines`, `.npmrc` with `save-exact`, lockfiles | Done. `backend/` (uv), `web/`, `mobile/`, `packages/api-client/`, `scripts/`. `deploy/` and `tests/` directories are not created (empty, no content yet). |
| S1 backend stack | **PASS**, no fallback needed (details 3). |
| S2 JavaScript workspace | **PASS**: single React 19.3.0, Metro resolves the workspace package with pnpm's default isolated layout (hoisted linker not needed). Requires `auto-install-peers=false` (see 4.2). |
| S3 API client generation | **PASS** with `@hey-api/openapi-ts` 0.99.0 (first candidate; the others were not needed). |
| S4 lint | **PASS**: ESLint 10.16, typescript-eslint 8.75, react-hooks plugin 7.1.1, Prettier 3.10.2 under TypeScript 6.0.3. A probe file proved the rules fire (hooks rule, `dangerouslySetInnerHTML` ban). |
| S5 mobile | **Android PASS. iOS NOT RUN** (PO instruction: no iOS work; `xcode-select -p` is still `/Library/Developer/CommandLineTools`). |
| S6 web test stack | **PASS** (Vitest + jsdom + Testing Library + MSW 3; Playwright chromium + axe). |
| S7 mobile test stack | **PASS** (Jest 30, jest-expo, RNTL 14, test-renderer). Jest 29 fallback not needed. |
| S8 repo tooling | **PASS** with the in-repo secret scanner (gitleaks not installed; plan fallback used, no machine change). |
| Deliverables | This report; Makefile; verified commands in AGENTS.md; lockfile baselines; dependency report (section 5). |

## 2. Out-of-scope items requested in the message (not done, by design)
*(Pre-G1 state at the time of delivery. **Resolved by the G1 decision of 2026-12-10:** the later PO decision approves Android-first priority and the reordered milestones (P1-I before P1-H) and keeps both web and Android mandatory; the sentence below that the reordering and simultaneous delivery "were not applied" describes the state during P1-A only. Out-of-scope items such as authentication, authorization and organization isolation stay out of P1-A; see decision-register.md Part H.)*
Authentication, authorization and "organization isolation" tests, organization context, application migrations beyond Django's own: these belong to P1-D to P1-F, and "organization isolation" has no meaning in a single-client installation (C-02). iOS work, Android-first reordering of milestones and the Android/web simultaneous delivery were not applied (recorded in the register). The message was cut off after "Web application builds successfully": please resend if text is missing.

## 3. Spike results (evidence)
**S1 (Python 3.12.13, Django 6.1.4, DRF 3.18.3, drf-spectacular 0.30.0, psycopg 3.3.10, pytest 9.2.0, pytest-django 4.14.0, PostgreSQL 18.3):**
- `uv run pytest`: 15 passed (also with `--create-db`, and twice with `--reuse-db`).
- pytest-django with Django 6.1: test database creation on PostgreSQL 18 as `orgflow_migrator`, `django_db` and `transaction=True` tests, `client`, `rf` and `settings` fixtures, DRF `APIClient`: all pass. A deliberately failing test failed for the right reason (`assert (1,) == (2,)`) and was not committed.
- Role split: the runtime role `orgflow_app` cannot run DDL (`InsufficientPrivilege`), asserted by a test.
- `manage.py spectacular --validate --fail-on-warn`: no warnings. Committed schema equals regenerated schema (test).
- Argon2 hash/verify OK. `gunicorn orgflow.wsgi` served `/api/v1/health` with HTTP 200 `{"status":"ok"}`.
- `manage.py check` clean; `makemigrations --check` "No changes detected"; `migrate` on the local `orgflow_dev` database applied `contenttypes` migrations only (`django.contrib.auth` is deliberately not installed so no default user tables exist before P1-E).
- mypy 2.4 strict with django-stubs and DRF stubs: "no issues found in 9 source files". ruff clean. bandit clean. pip-audit: "No known vulnerabilities found".
- Settings fail fast without `ORGFLOW_SECRET_KEY` (observed `KeyError`).

**S2/S3/S4/S6 (Node 24.15.0, pnpm 9.15.4, TypeScript 6.0.3, React 19.3.0, Vite 8.4.2):** `pnpm install --frozen-lockfile` OK; web typecheck, build (336 kB JS) and Vitest (3 tests) pass; Playwright axe test passes against the built app (`pnpm e2e`: 1 passed); the generated client type-checks under TypeScript 6.0.3 and is imported by web and mobile. Finding: MSW 3 renamed `onUnhandledRequest` to `onUnhandledFrame` (test code uses the new name).

**S5 Android (Expo SDK 58.1.2, React Native 0.88.2, Android emulator `Medium_Phone_API_37.0`, Android 17):**
- `npx expo install --check`: up to date. `npx expo-doctor`: 20/20 passed (after removing the generated `android/` directory, see 4.3).
- `expo export --platform android` bundles (2.5 MB Hermes bytecode). `expo prebuild` and Gradle `assembleDebug` build successfully (with Android Studio's bundled JDK 25 via `JAVA_HOME` for the command only; nothing changed on the machine).
- The APK installs, launches and, with the dev API URL pointed at the local backend, displays "Server status: ok" fetched through the generated API client (screenshots reviewed). Before the fix described in 4.4 it displayed "Server status: undefined".
- The final build used the minimal Expo Router dependency set: Reanimated, worklets and gesture-handler are not installed (0 references in the Gradle log).

**S7:** `pnpm --filter @orgflow/mobile test`: 4 passed (status ok, empty-response, failure, secure-store mock).
**S8:** import-linter passes on the real contract and fails on the deliberate fixture violation (asserted by tests); the secret scanner blocks a planted fake credential (found and fixed a real bug in my first regex: it missed `db_password`), passes clean files; pre-commit hooks pass.

## 4. Findings, deviations and items needing a PO decision (as raised before G1; each request is marked resolved)
1. **Exit criterion S5-iOS.** *(G1 outcome 2026-12-10: the PO approved the conditional exit; S5-iOS is NOT RUN / DEFERRED and iOS is deferred beyond Phase 1, not removed. No Xcode selection is required for Phase 1.)* The card requires S5-iOS to pass or the PO to approve in writing a conditional exit. The PO's instruction excludes iOS from the current scope, but that is not the same as approving the conditional exit, and confirmed requirement C-11 still lists iOS. *Original pre-G1 request, **resolved by G1:** the PO confirmed the conditional exit with S5-iOS recorded as NOT RUN / DEFERRED and iOS deferred beyond Phase 1, not removed (decision register Part H).*
2. **`auto-install-peers=false` (new `.npmrc` line).** *(G1 outcome: approved.)* With pnpm's default, Expo Router's peer chain silently installed Reanimated 4.8.1 and related packages (and compiled them into the APK), contradicting the approved list, which leaves them out. With the setting off, the app builds and runs without them; pnpm prints "missing peer" warnings for packages Expo Router marks optional. *Original pre-G1 request, **resolved by G1:** approved.*
3. **Dependencies beyond the approved list:** *(G1 outcome: `@jest/globals` and the `js-yaml` override are approved; no further dependency changes are authorized.)* `@jest/globals` 30.5.2 (typed test globals; already present as a transitive dependency of jest 30, now a direct dev dependency); `@hey-api/openapi-ts` 0.99.0 was the approved first candidate; a pnpm **override** for `js-yaml` (>=4.3.2) to remove three high-severity advisories from the Expo CLI tool chain (build-time only; Expo doctor, export and prebuild still pass). `@expo/metro-runtime` and `@expo/log-box` arrive transitively through `expo`. *Original pre-G1 request, **resolved by G1:** `@jest/globals` and the `js-yaml` override are approved; no further dependency changes are authorized.*
4. **Bug found and fixed in my own code:** the first mobile screen showed a success-like "Server status: undefined" when the server response had no data. It now reports "Unexpected server response" or "Server not reachable", with tests.
5. **Dev-only permission prompt on Android:** the debug build asks for "nearby devices" (`ACCESS_LOCAL_NETWORK`). It comes from React Native's own debug manifest (`ReactAndroid/src/debug/AndroidManifest.xml`), not from our code, and is not in `src/main`. To be verified in a release build in P1-I. The merged debug manifest also contains `SYSTEM_ALERT_WINDOW` (debug overlay) and biometric permissions (from expo-secure-store).
6. **Security audit:** *(G1 outcome: the eight moderate findings are accepted with a follow-up requirement; they are listed with advisory IDs in security-architecture.md section 11a and must be revisited when compatible fixes exist, especially at Expo SDK upgrades.)* `pnpm audit --prod --audit-level=high` passes after the override. **Eight moderate advisories remain, all in minimatch/glob inside Expo CLI and Jest tooling** (not shipped in the app bundle, no patched versions compatible with the Expo-pinned tree). They are waived for P1-A; revisit at each Expo SDK upgrade. *(Resolved by G1: accepted with follow-up. Advisory IDs: minimatch GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4; glob GHSA-3g3m-2fjr-6pw4, GHSA-qxr8-q827-836c and GHSA-c6wh-w8c3-cv3g. These are eight findings in `pnpm audit --prod`; they stay open in security-architecture.md section 11a and must be revisited when compatible fixes exist and at every Expo SDK upgrade.)* `pip-audit`: none.
7. **Placeholders:** Android application id `dev.orgflow.mobile` and scheme `orgflow` are development placeholders pending DR-06. The dev API URL comes from `EXPO_PUBLIC_API_URL` (debug only, cleartext to `localhost` through `adb reverse`); the documented server-URL entry, HTTPS requirement and validation are P1-I.
8. **Optional peer mismatch:** pnpm warns that `@react-native/metro-config` resolves to 0.89.0 while React Native 0.88.2 lists 0.88.2 (an optional peer). No functional effect observed.
9. **`/health` is a minimal public view**, not the P1-B health/system-info design.
10. The documentation branch is not merged into `main`; this branch builds on it.

## 5. Dependency report
Resolved top-level and transitive packages: Python 78 (`backend/uv.lock`, with hashes), JavaScript about 1,050 (`pnpm-lock.yaml`). Baselines of top-level resolved versions: `scripts/baselines/python.txt` (77 lines) and `scripts/baselines/js.txt` (44 lines). Final pins: Python 3.12.13; Django 6.1.4; DRF 3.18.3; drf-spectacular 0.30.0; psycopg 3.3.10 (binary extra; production variant decided in P1-K); argon2-cffi 25.1.0; gunicorn 27.0.1; Node 24.15.0; pnpm 9.15.4; TypeScript 6.0.3; React 19.3.0; Vite 8.4.2; Vitest 5.1.2; Expo 58.1.2; React Native 0.88.2; expo-router 58.0.35; Jest 30.5.2; ESLint 10.16.0; typescript-eslint 8.75.0. Production JS licenses (`pnpm licenses list --prod`): MIT 519, ISC 29, BSD-3-Clause 12, BlueOak-1.0.0 9, Apache-2.0 6, BSD-2-Clause 3, MPL-2.0 2, Unlicense 2, and single instances of 0BSD, CC-BY-4.0, PSF-2.0 and dual licenses (one is "BSD-3-Clause OR GPL-2.0"). The MPL-2.0 and CC-BY-4.0 packages should be reviewed before distribution.
Lockfile determinism: `make check-lockfiles` passes; editing a constraint without relocking makes `uv lock --check` fail, and editing `web/package.json` makes `pnpm install --frozen-lockfile` fail (both demonstrated).

## 6. Verification commands run (real results)
| Command | Result |
|---|---|
| `make setup` (clean clone in `/tmp`) | exit 0 |
| `make test-all` (clean clone) | exit 0: lint, typecheck, boundaries, backend 15 passed, web 3 passed, mobile 4 passed, contract check passed, security checks passed, lockfiles reproduce baselines |
| `make e2e-web` (clean clone) | 1 passed |
| `make pre-commit` | all hooks passed (after fixing two defects found by running it) |
| `git ls-files \| grep -Ei 'docker\|compose'` | empty |
| `grep -R tenant_id backend web mobile packages` | no matches |
| `uv run python -c "import sys;print(sys.version)"` | 3.12.13 |
| `npx expo install --check`, `npx expo-doctor` | up to date; 20/20 |
| Android emulator run | screenshots reviewed: "Server status: ok" |
Final results of the clean-clone run after the last commit are appended in section 8.

## 7. Exit criteria (original status before G1, with the G1 outcome per row)
| Criterion | Status |
|---|---|
| All commands pass | Met |
| Every spike passes or has a PO-approved fallback | Met except **S5-iOS NOT RUN / DEFERRED** (see 4.1; conditional exit approved at G1) |
| S5-iOS passes, or PO-approved conditional exit | **Conditional exit APPROVED by the PO at G1 (2026-12-10)**; S5-iOS NOT RUN / DEFERRED. Original result before G1: not met, awaiting the PO |
| Pins listed; lockfile determinism demonstrated | Met |
| No dependency outside 2.4 | Deviations listed in 4.2 and 4.3 (originally awaiting the PO); **approved at G1 on 2026-12-10** (`auto-install-peers=false`, `@jest/globals`, `js-yaml` override); no further dependency changes authorized |
| AGENTS.md commands verified from a clean clone | Met (section 8) |

## 8. Clean-clone verification after the final commit
Clean clone of the branch at commit `606203a` into `/tmp`, with `make setup`, `make test-all`, `make pre-commit` and `make e2e-web`: all exit 0. Highlights: ruff and mypy clean; backend 15 passed; web 3 passed; mobile 4 passed; contract check passed; pip-audit no vulnerabilities; `pnpm audit --prod --audit-level=high` passes; lockfiles reproduce the baselines; all five pre-commit hooks passed; Playwright axe test 1 passed. No Docker or compose files tracked. This report was committed afterwards (documentation only).

## 9. PO approval
P1-A is APPROVED at G1 by the Product Owner on 2026-12-10, with a conditional exit: spike S5-iOS is NOT RUN / DEFERRED (iOS is deferred beyond Phase 1, not removed). The approved dependency deviations (`.npmrc` `auto-install-peers=false`, `@jest/globals`, the root pnpm override for `js-yaml`) and the eight accepted moderate advisories are as recorded in decision-register.md Part H ("P1-A G1 decision and related approvals", message "Approve all"). This approval does not authorize P1-B. Signed: [name and form of signature to be supplied by the PO], [date].

*Transcription note: this statement was inserted by Kiro on 2026-12-10 on the Product Owner's written instruction to insert the confirmed approval statement. It is a transcription of the statement the PO confirmed. Kiro has not supplied a name, signature or date of signing; the bracketed placeholder is left for the PO.*

*Update 2026-12-11 (approval of record, PO decision G-1):* the Product Owner decided that `docs/planning/decision-register.md` Part H is the Product Owner approval record for P1-A, instead of a separate signature. The bracketed signature placeholder in the statement above is therefore **superseded, not filled**: no name, signature or signing date has been supplied by the PO or created by Kiro. The statement, the transcription note and the placeholder text above are kept unchanged as history. The approval is the PO's (Part H row "P1-A G1 decision and related approvals"); the insertion of the statement is Kiro's transcription; the approval of record is Part H.

## 10. G1 outcome record (written by Kiro; this is not the PO approval line)
- The PO's written G1 decision for P1-A is recorded in `docs/planning/decision-register.md` Part H, entry "P1-A G1 decision and related approvals" (message "Approve all"). It approves P1-A with the conditional exit for S5-iOS (NOT RUN / DEFERRED), defers iOS beyond Phase 1 without removing it from the product direction, requires both web and Android in Phase 1 with Android first, approves the three dependency deviations, accepts the eight moderate advisories with a follow-up requirement, and leaves the scope boundaries (C-02, P1-D/E/F ownership) unchanged.
- Accepted advisories (also tracked in `docs/architecture/security-architecture.md` section 11a): eight moderate findings from `pnpm audit --prod`, five distinct advisories in `minimatch` (GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4) and `glob` (GHSA-3g3m-2fjr-6pw4, GHSA-qxr8-q827-836c, GHSA-c6wh-w8c3-cv3g). Follow-up: revisit when compatible fixes exist and at every Expo SDK upgrade.
- Next milestone: P1-B (not started). The plan now runs P1-I (Android) before P1-H (Web); see `docs/planning/phase-1-implementation-plan.md` section 3.3.
- Later PO decisions on 2026-12-10 (DR-40b, DR-09, the merge strategy "PR with a merge commit", and the ADR-005 scope amendment) are recorded in decision-register.md Part H. They do not change the P1-A approval, which is preserved as recorded above. **Section 9 carries the approval statement that the PO confirmed on 2026-12-10.** Kiro inserted that wording as a transcription on the PO's written instruction, as the transcription note states (see the transcription note in section 9 and the Part H row "P1-A section 9, statement inserted"). The statement is the PO's approval; the insertion is Kiro's transcription; the signature placeholder ("Signed: [name and form of signature to be supplied by the PO], [date]") is **still unfilled** and is not written by Kiro. The wording follows the proposed text in docs/planning/p1b-preflight-decision-confirmation.md section 4; the only differences are the signature line and one added word ("the"). (Correction recorded 2026-12-11: this bullet previously said section 9 was still empty, which was no longer true.) **Later update 2026-12-11 (PO decision G-1):** the placeholder is no longer awaiting a signature. Part H is the approval of record, and the placeholder is superseded, not filled (see the update under section 9).

## 11. Post-merge addendum (2026-12-11; appended, sections 1 to 10 are not rewritten)
Approved by the PO as decision D-7. This section keeps three kinds of statement apart: **[RE-RUN]** executed on 2026-12-11 for this addendum, **[RECORDED]** evidence from earlier sections that was not repeated, and **[MISSING]** evidence that does not exist or is not archived.

**Merge.** PR #1 was merged into `main` with a merge commit, `9d023420710710c91213504672c23717fbf56046`, on 2026-12-11 (04:32 UTC). The PR carried 17 commits (head `2c6a369`), and the merged tree equals the PR head tree. This supersedes item 4.10 ("the documentation branch is not merged into `main`") and the Base line at the top of the report. Both feature branches are retained (decision G-3).

**Corrections to earlier statements.** The backend suite has **17 tests**, not the 15 in sections 3, 6 and 8: the two extra tests are the `check_contract.sh` regression tests added by `6b49e26`. Web 3, mobile 4 and the Playwright accessibility check 1 are unchanged.

**[RE-RUN] 2026-12-11, on the merged `main` working tree (not a fresh clone):** `make lint`, `make typecheck`, `make check-boundaries`, `make test-backend` (17 passed), `make test-web` (3 passed), `make test-mobile` (4 passed), `make test-contract` ("contract check passed"), `make e2e-web` (1 passed), `make pre-commit` (5 of 5 hooks passed), `uv lock --check` (78 packages) and both lockfile baselines, `pip-audit` (no known vulnerabilities) and `bandit` (clean). `pnpm audit --prod`: 8 moderate, 0 high, 0 critical. `pnpm audit --dev`: 9 moderate, 2 high, 1 critical; the high and critical findings are the three `cross-spawn` advisories of finding F-12, reached only through the development-only OpenAPI generator. Command output was reviewed in the session; **[MISSING]** no output files were archived.

**[RECORDED] clean-clone verification.** Section 8 records a clean-clone run at commit `606203a`. It was **not repeated** on later commits (including `6b49e26` and the merge). The 2026-12-11 re-run above was in the existing working tree, so it is not a clean-clone result.

**[RECORDED] Android emulator evidence.** A manual run on the emulator `Medium_Phone_API_37.0` (Android 17) built, installed and launched the app and showed "Server status: ok" through the generated client (section 3). **[MISSING]** No screenshots, logs or APK hashes are stored in the repository, and this addendum does not create any. The result cannot be re-examined from the repository and was not repeated on 2026-12-11. Automated Android E2E arrives in P1-I.

**Open items at this date** (see `docs/planning/finding-register.md`): F-02 and F-03 (authorized for a separate PR), F-12 (remediation authorized), F-06 and F-07 (documented, not fixed), F-08 (process approved). F-05 is accepted with conditions. Section 9 approval of record is Part H (G-1).

*Update 2026-12-12 (the paragraph above is kept as the state on 2026-12-11):* the F-12 remediation and the D-4 audit policy were merged in PR #4, merge commit `f562b2d`, 2026-12-11. `pnpm audit --dev` now reports 0 critical and 0 high findings. F-12 is recorded as remediation merged, with closure awaiting PO acceptance (finding-register.md).

**Recommended evidence-retention format for future milestone gates (adopted by the PO's approval of D-7).** Each gate report links to a folder `docs/planning/phase-1-milestone-reports/evidence/P1-X/` containing: a manifest (commit SHA, date, operating system, tool versions, and each command with its exit code and whether it ran in a clean clone); captured text output of each command; screenshots or recordings, each with a SHA-256 value (large binaries may stay outside git with the hash recorded in the manifest); and the prod and dev audit counts. Evidence that is not captured is stated as missing in the report, never described as archived.
