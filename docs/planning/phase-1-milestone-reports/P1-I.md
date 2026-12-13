# P1-I report: Android mobile foundation and screens

Date: 2026-12-12. Branch: `feature/orgflow-phase1-p1i` (stacked on P1-G, PR #11; none merged). Decision: DR-06 (a) shared app with server address entry (2026-12-12). Gate: **G2** (PO runs the app on the Android emulator). Evidence folder: `evidence/P1-I/` (manifest with hashes, console log, five screenshots).

## 1. Scope delivered (against card P1-I)
| Card item | Result |
|---|---|
| Server connection (DR-06, 3a.6) | Manual address or invite link `orgflow://connect?server=...` (Android intent filter from the `orgflow` scheme; the link only pre-fills). Address normalized to `https://host[:port]`; http, user info, paths, queries and fragments rejected; `/system/info` must be an OrgFlow response; a redirect elsewhere is refused; TLS failures (including invalid certificates) report "could not reach securely" with no bypass and no pinning; the user confirms "You are connecting to <host>". **No in-app QR scanning and no camera dependency.** The organization name is not shown (DR-06 sub-question still open), only the host. Changing server wipes the stored session. |
| Login via token endpoint | Done, with generic error, rate-limit message (`Retry-After`) and offline notice. |
| Secure token storage | Refresh token and server address only in `expo-secure-store` (Android Keystore); access token in memory; `allowBackup: false`; no AsyncStorage dependency. |
| Single-flight refresh with rotation | One refresh shared by concurrent requests; new refresh token stored before the new access token is used; requests retried once. |
| Forced logout on `SESSION_REVOKED` | Stored token wiped, return to sign-in with "Your session has ended" (also after a rejected refresh). |
| Update-required (426) and server-too-old screens | Done (426 from any call, `minimum_app_version` above the app version, or no common API major). |
| Forced password change | Guarded route: nothing else reachable until changed. |
| Role-aware navigation from `/me` | Home sections from `me.permissions` and `me.modules` (directory only with `people.employee.view` and `people` enabled). Usability only; the server enforces. |
| Screens | Home; employee directory (search with debounce, paging); read-only employee detail (fields as returned for the caller; 404 shows "not found or not available to you"); profile and settings (account, linked employee, roles, organization, change password, sign out, sign out everywhere); server information (address, versions, change server). |
| No push code; internal Android builds only; no iOS | Respected. |
| E2E tool decided by a spike | **Maestro 2.13.0** (approved candidate, plan 2.4): black-box flows in YAML, no app changes; Detox would need native build integration and a config plugin outside the dependency list. Downloaded once with checksum verification to `~/.cache/orgflow/` (outside the repository, no profile change). |

Other changes: strings through a small i18n layer (`src/strings.ts`, English, DR-12); app version 0.1.0 sent as `X-App-Version`, platform `android`; Android permissions minimized (`permissions: []` and `blockedPermissions` for storage, overlay, vibrate and biometric permissions that libraries add); the directory list's query parameters are now documented in the OpenAPI schema so the typed client can send them (schema only, no behavior change; a contract gap found here, as plan section 3.3 anticipated). F-07 is corrected (`EXPO_PUBLIC_API_URL` removed).

## 2. Verification (2026-12-12)
| Command | Result |
|---|---|
| `make test-all` | exit 0: lint, typecheck, boundaries, backend 652, web 3, **mobile 51**, contract check, security checks, lockfiles |
| `npx expo prebuild --platform android --no-install` | "Finished prebuild"; main manifest: `INTERNET` plus `tools:node="remove"` for the blocked permissions |
| `./gradlew app:assembleDebug app:processReleaseMainManifest` | exit 0 (3 min 21 s); `app-debug.apk` |
| Release merged manifest | `android.permission.INTERNET` and AndroidX's internal `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` (signature-level) only; no `usesCleartextTraffic` (cleartext off); `allowBackup="false"`; **no `ACCESS_LOCAL_NETWORK`** (it is in the debug manifest only, from React Native's debug manifest, together with `SYSTEM_ALERT_WINDOW` and cleartext for Metro) |
| `make e2e-mobile` (emulator `Medium_Phone_API_37.0`, Android 17, API 37) | exit 0, three flows passed: smoke (connect with host confirmation, sign in, directory search, employee detail, profile, sign out); forced re-login (sign in; account deactivated on the server; the next tap returns to sign-in with "Your session has ended. Sign in again."; the old password is rejected) |
| `npx expo-doctor` | 19/20: "Minor version mismatches: expo-router expected ~58.1.0, found 58.0.35; patch: expo expected ~58.1.3, found 58.1.2" (newer SDK 58 patch releases published after P1-A). Not blocking for the flows above; **upgrading is a dependency change and needs PO approval** |

## 3. Automated tests (51 mobile; was 4)
`serverUrl.test.ts` (accepts and rejects per 3a.6, including credentials, paths, ports, debug-only localhost), `discovery.test.ts` (not OrgFlow, TLS failure as unreachable, redirect to http or another host, update required, server too old, no cookies), `session.test.ts` (connect saves only after confirmation; only the refresh token persisted; headers and `credentials: "omit"`, no cookies; no AsyncStorage dependency; single-flight refresh under five concurrent requests; store-before-use order; wipe on `SESSION_REVOKED` and on rejected refresh; 426; restore from stored token; update required and server too old at start; unreachable keeps the token; forced password change; error codes; logout wipes even offline; logout-all; changing server), `screens.test.tsx` (the real Expo Router app: connect and confirm, http rejected, directory visible only with the permission, forced password change, update-required and server-too-old screens, revoked session returns to sign-in, sign-out).

## 4. Security requirements
| Requirement | Evidence |
|---|---|
| Tokens never in AsyncStorage or logs | storage tests; the app logs nothing; no AsyncStorage dependency |
| No cleartext traffic (config verified) | release merged manifest; URL validator rejects http outside debug builds |
| No cookie use | every request with `credentials: "omit"`; no cookie header (tests) |
| Minimal permissions | release manifest: `INTERNET` only (plus the AndroidX internal permission) |
| No third-party analytics | no analytics or crash-reporting dependency |

## 5. Exit criteria
| Criterion | Status |
|---|---|
| The Android smoke flow passes | Met (`make e2e-mobile`, evidence) |
| Security tests pass | Met |
| Release merged manifest has no unexpected permissions; `ACCESS_LOCAL_NETWORK` checked | Met |
| No blocking `expo-doctor` findings | One non-blocking version-drift finding; PO decision requested (section 6) |

## 6. Open issues and decisions
1. **PO decision:** apply the SDK 58 patch updates `expo` 58.1.3 and `expo-router` ~58.1.0 that `expo-doctor` reports (dependency change; would be its own PR with the full checks), or keep the approved pins.
2. Gate G2: the PO runs the app on the emulator (`make e2e-mobile` sets up everything; for manual use run the dev server, `adb reverse tcp:8000 tcp:8000` and enter `http://localhost:8000` in a debug build).
3. DR-06 sub-question: may the organization name be public on `/system/info` (shown on the confirmation screen)?
4. Release signing and distribution are not authorized; only debug builds were made.
5. Next: P1-H (web).

## 7. Memory/docs updated
AGENTS.md commands; finding register (F-07); plan status; this report and its evidence; `.kiro/memory/`.

## 8. PO approval
(written by the PO only)
