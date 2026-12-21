# ADR-011: Libraries for the in-app file viewer on Android

Status: PROPOSED
Date: 2026-12-21

## Context
The PO approved (decision-register Part H, row 2026-12-21 05:45) a phone viewer library so that PDF, video and audio
open inside the Android app. Until now `mobile/src/viewer/FileViewerModal.tsx` showed images only; every other type went
to the system sheet, and "Open only" files said "use the web". Stack: Expo SDK 58 (`expo` 58.1.2), React Native 0.88.2,
React 19.3.0, New Architecture.

## Problem
Pick the smallest set of dependencies that shows PDF, video and audio in the app, keeps the "open only" rules (no copy
leaves the app, watermark on top) and adds no permission that the release allowlist forbids.

## Options considered
- Video: `expo-video` (official, SDK-matched `~58.0.14`) or `react-native-video` (community).
- Audio: `expo-audio` (official, SDK-matched `~58.0.12`) or `expo-av` (deprecated).
- PDF: `react-native-pdf` 7.0.5 with its peer `react-native-blob-util` 1.2.0 (native renderer, autolinked, no config
  plugin needed); or `react-native-webview` with a bundled pdf.js asset (adds a WebView, a few MB of JavaScript to keep
  patched, and loads the file through a bridge).

## Decision / recommendation
`expo-video`, `expo-audio`, `react-native-pdf` and `react-native-blob-util`.
The two Expo modules are versioned with the SDK, so they move with Expo upgrades. `react-native-pdf` renders with the
platform PDF renderer, scrolls pages and zooms (pinch and double tap) without extra gesture libraries, and needs no
asset to maintain; the cost is a second native library (`react-native-blob-util`) that the PDF view requires.

Release manifest: the four libraries add `MODIFY_AUDIO_SETTINGS` and `DOWNLOAD_WITHOUT_NOTIFICATION`; both are blocked in
`mobile/app.json` (`blockedPermissions`), so the allowlist of `scripts/check-android-permissions.sh` is unchanged. No
`expo-video` or `expo-audio` config plugin is used (it would add microphone and background-playback options).

## Consequences
- The viewer opens image, PDF, video (mp4, webm) and audio (mpeg, mp4, ogg, wav) only when the server says the type is
  previewable. Word, Excel, PowerPoint, text and SVG stay download only.
- Bytes still come through the generated client with the session token into the cache and are deleted on close; the
  watermark overlay sits over every type and "Share a copy" appears only with `can_download`.
- `react-native-pdf` and `react-native-blob-util` read the cached `file://` copy; `react-native-blob-util` is not used
  for network access.
- Jest maps the four modules to stubs (`mobile/test-support/stubs`); tests mock them per file.

## Risks
| Risk | Mitigation |
|---|---|
| `react-native-pdf` is community maintained and RN 0.88 is new | Debug build and viewer tests pass; the viewer is isolated in one component; fall back to the system sheet for PDF if it breaks. |
| Both libraries need a native rebuild (no Expo Go) | The app already uses prebuild. |
| A screenshot or photo of the screen defeats the watermark | Accepted limit, stated in the file viewer test cases. |
| Advisories in the new packages | `make check-security` is run on every change; see the milestone note. |

## Related
Decision register Part H (2026-12-20 19:04 items 1 and 3, 2026-12-21 05:45); ADR-003 (mobile technology);
`docs/testing/test-cases-file-viewer.md`.
