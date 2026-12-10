# ADR-003: Mobile technology

Status: PROPOSED
Date: 2026-12-10

## Context
Android and iOS are first-class clients from the start. Features: check-in/out with location, leave and expense
flows, approvals, push notifications, payslip viewing, file upload from camera/gallery.

## Problem
Choose the mobile technology and whether Android and iOS share one codebase.

## Options considered
1. React Native + Expo (TypeScript), one codebase.
2. Flutter.
3. Native Kotlin + native Swift.
4. PWA only.

## Decision / recommendation
**Option 1: React Native with Expo SDK 58 (React Native 0.88), TypeScript, Expo Router, expo-secure-store,
expo-notifications.** One codebase for Android and iOS is effective for this feature set (forms, lists, camera,
location, push, secure storage). Web and mobile share generated API types and client code, not UI.
Managed workflow with config plugins; no ejecting unless a requirement forces it.

## Consequences
- Roughly one team can deliver both platforms; shared language with web.
- Needs apple/google developer accounts, signing and store review; Expo SDK upgrades every ~4 months to be budgeted.
- Mobile builds: EAS Build (cloud) or local (Android Studio for Android in Phase 1; Xcode only when iOS is scheduled) (DR-08).
- Distribution model (shared store app with server URL vs per-client builds) is undecided and shapes login and push
  (DR-06). Push delivery path (Expo Push Service vs direct FCM/APNs) undecided (DR-07).

## Risks
| Risk | Mitigation |
|---|---|
| SDK or library churn | Pin SDK 58; upgrade at phase boundaries; limit native libraries. |
| Platform differences (background location, push permissions) | **Phase 1:** Android implementation and testing only. **iOS:** implementation and native testing begin when iOS is scheduled in a future PO-approved milestone, and from then each phase tests both platforms. The shared React Native architecture remains the long-term direction. Keep attendance location logic simple (DR-27). |
| Store rejection risk (location, login-only apps) | Provide review credentials and a demo server; plan lead time. |
| iOS 27 requirements (scene lifecycle) | Not a Phase 1 risk (iOS deferred). SDK 58 handles it; validate on Xcode 27 when iOS is scheduled. |

## Related
ADR-007, ADR-010, technology-evaluation sections 6 and 12.

## Revision history
- 2026-12-10 (review): Expo SDK 58 confirmed as the current stable SDK (SDK 59 is canary only); requires Node ^22.13, ^24.3 or ^26; pins React 19.3.0, RN 0.88.2, TypeScript ~6.0.3. Local iOS builds need the full Xcode selected (currently command line tools only). Status unchanged (PROPOSED).
- 2026-12-10: the PO approved DR-34 (Expo SDK 58 and related pins) in the decision register. The ADR status is unchanged (PROPOSED); only the PO marks it ACCEPTED.
- 2026-12-10 (P1-A G1): the PO deferred iOS beyond Phase 1 without removing it from the product direction; Phase 1 mobile is Android. The decision to use one React Native codebase for Android and iOS is unchanged. Status unchanged (PROPOSED).
- 2026-12-10 (reconciliation): the Phase 1 testing language was clarified (Android only in Phase 1; iOS native testing starts when iOS is scheduled). The long-term React Native + Expo decision and the Android-and-iOS direction are unchanged. Status unchanged (PROPOSED).
