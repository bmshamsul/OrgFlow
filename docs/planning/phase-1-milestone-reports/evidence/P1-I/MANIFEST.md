# P1-I evidence (2026-12-12)

| Item | Value |
|---|---|
| Commit under test | `9635680` plus the uncommitted E2E flow files of this milestone commit |
| Host | macOS 27.2.1, Node v24.15.0, pnpm 9.15.4, JDK: Android Studio JBR 25.0.4 |
| Emulator | AVD `Medium_Phone_API_37.0`, 17 (API 37) |
| E2E tool | Maestro CLI 2.13.0 (`maestro.zip` SHA-256 `ccc536679ed35e3a84b7e9e5c364f2371204c291fb331fec8c00e3e496dda5ff`, matching the release's `checksums_sha256.txt`), unpacked under `~/.cache/orgflow/`, outside the repository; no shell profile change |
| Debug APK | `mobile/android/app/build/outputs/apk/debug/app-debug.apk`, SHA-256 `55e737325480cdea970e90bcfc9c280893408d7714daacb8aa7ce4a8446bf81b` (not committed; regenerate with the AGENTS.md commands) |
| Command | `make e2e-mobile` (clean-clone run: no; existing working tree) |
| Result | exit 0, all three flows passed: `e2e-mobile.log` (console output; Maestro's own logs and command dumps were not kept because they contain the throwaway test password) |

## Merged manifest permissions
- Release (`processReleaseMainManifest`): android.permission.INTERNET dev.orgflow.mobile.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION 
  - `usesCleartextTraffic` attribute: 0 occurrences (absent: cleartext disabled by default for the target SDK); `allowBackup="false"`; `ACCESS_LOCAL_NETWORK`: 0 occurrences.
- Debug (`processDebugMainManifest`, development only): android.permission.ACCESS_LOCAL_NETWORK android.permission.INTERNET android.permission.SYSTEM_ALERT_WINDOW dev.orgflow.mobile.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION ; `usesCleartextTraffic="true"` (React Native's debug manifest, for Metro and the local dev server).

## Screenshots (SHA-256)
```
5dc9f94cccc27309d9058f9bf4820ba22d2fd806a74d7c167283aa98f191f683  01-confirm-server.png
b57a6e7cadb02e928e75ef6da3256016dcdde0035985ac27a6cf8e0a5ad7f23f  02-home.png
020d568b34c7451e8db1040587947734e866bb0fa501930cf2f8284c2d55ffdc  03-employee-detail.png
ac81d3e1d779295afed16cb3473777474018a40243da912517ec6bec7ca4bfe2  04-profile.png
1f67b71e5163c04c8c61b7069faeadabb3b872863e3471e6632ff08ad47de862  05-session-ended.png
```
