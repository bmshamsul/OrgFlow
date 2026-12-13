# Finding register: independent review of PR #1 (P1-A) and follow-ups

Created 2026-12-11. Finding IDs come from the independent read-only review of PR #1 (2026-12-11) and the post-merge review. IDs are never reused or renumbered. A finding is closed only after its correction is implemented, verified and reviewed, and the PO has accepted it. PO decisions are logged in `decision-register.md` Part H; this register tracks status only.

Status words: OPEN, OPEN (authorized), RESOLVED, INFORMATIONAL.

| ID | Severity | Summary | Status (2026-12-11) | Reference |
|---|---|---|---|---|
| F-01 | Medium | Section 9 of the P1-A report was described inconsistently (statement present, but records said "empty"). | **RESOLVED** by `2c6a369` (merged in PR #1). Section 9 approval of record: Part H (G-1). | Part H, rows "P1-A section 9" |
| F-02 | Medium | `scripts/check_contract.sh` line 11 uses `\|\| true`, so a failing generator can produce "contract check passed". | **OPEN (authorized)**: correction approved (D-2), PR `fix/orgflow-contract-generation-safety`. | Part H D-2 |
| F-03 | Low | The contract check regenerates tracked files in place (a failed run can leave them modified); test coverage covers only client drift and success. | **OPEN (authorized)**: same PR as F-02. | Part H D-2 |
| F-04 | Low | P1-A report contained stale statements after later commits (docs branch "not merged", test counts, clean-clone reference). | **RESOLVED by addendum** (P1-A.md section 11, D-7). Historical sections unchanged. | Part H D-7 |
| F-05 | Medium | Provenance and acceptance of the `check_contract.sh` change (`6b49e26`). | **ACCEPTED WITH CONDITIONS (D-1)** for the quoting correction and its two regression tests only. The conditions are F-02 and F-03, which stay open. | Part H D-1 |
| F-06 | Low | Android emulator evidence is not stored in the repository. | **OPEN, documented.** The addendum states the limitation. A retention format for future gates is recommended in P1-A.md section 11. | P1-A.md section 11 |
| F-07 | Low | `EXPO_PUBLIC_API_URL` is applied without a `__DEV__` guard although the report calls it debug-only. | **OPEN** (non-blocking; to be handled in P1-I or earlier by PO decision). **Update 2026-12-12: corrected in P1-I** (`EXPO_PUBLIC_API_URL` removed; the server address comes from the connection screen; plain HTTP to a developer machine only in debug builds, `__DEV__`); closure awaits PO review of P1-I. | `mobile/app/_layout.tsx` |
| F-08 | Low | The accepted-advisory follow-up had no owner or milestone. | **PROCESS APPROVED (G-2)**: Kiro reports advisory status at every milestone gate; formal security review at P1-K and every Expo SDK upgrade; the PO accepts or defers. Finding stays open until the F-12 audit policy is implemented. **Update 2026-12-12:** that condition is met (audit policy merged in PR #4, merge commit `f562b2d`, 2026-12-11). The finding stays open until the PO accepts the closure. | Part H G-2; security-architecture.md 11a, 11b |
| F-09 | Informational | Settings accept an empty secret key; production hardening and fail-fast validation belong to P1-B. | INFORMATIONAL. | Plan P1-B card |
| F-10 | Informational | Some commit messages are uninformative ("for review", "requested changes done"). Merge commit preserves them; no history rewrite. | INFORMATIONAL. | |
| F-11 | Informational | The Playwright accessibility test mocks `/api/v1/health`; `make e2e-web` is not in `make test-all`. | INFORMATIONAL. | |
| F-12 | Medium | Three `cross-spawn@7.0.6` advisories (GHSA-ghv9-86vm-4v8m critical, GHSA-m6qr-m48x-3xhh high, GHSA-w3gc-668g-rf8f high; Windows-specific) reached only through the development-only OpenAPI generator (`@hey-api/openapi-ts` > `@hey-api/shared`). `pnpm audit --prod` does not report them. | **OPEN (remediation authorized, D-3).** Interim position Option A (security-architecture.md 11a). The advisories are development-tooling findings, not production-dependency findings. PR `fix/orgflow-cross-spawn-security`. **Update 2026-12-12: REMEDIATION MERGED, closure awaits PO acceptance.** The override `@hey-api/shared>cross-spawn: 7.1.2` and the D-4 audit policy are on `main` (PR #4, merge commit `f562b2d`, 2026-12-11); `pnpm audit --dev` reports 0 critical and 0 high, and `cross-spawn@7.0.6` is no longer in the lockfile (verified 2026-12-12). Residual follow-up: keep the override until `@hey-api/shared` ships a patched `cross-spawn`; re-check at every generator upgrade. | Part H D-3, D-4; security-architecture.md 11a, 11b |

Not findings but recorded as outstanding in the P1-A report: the eight moderate `minimatch`/`glob` advisories (accepted at G1, follow-up per G-2).

## P1-L independent review (2026-12-12)

Three reviewer agents reviewed authentication, authorization, audit, operations and the web client. IDs Z-01 to Z-13, A-01 to A-12 and O-01 to O-17 are in [phase-1-security-review.md](phase-1-security-review.md) with severity, disposition and owner. They are not renumbered here. Summary: 1 High (Z-01, fixed), 9 Medium (7 fixed, 2 open: Z-02 for the PO, O-04 partly), 22 Low (8 fixed, 14 open or mitigated), 10 Info. No High is open. The human review is still to be arranged by the PO.

**Update 2026-12-13 (hardening round, branch `feature/orgflow-phase1-p1m-hardening`):** fixed with tests: Z-07, Z-08, Z-09, A-03, A-04, O-06, O-07; Z-12 tests added (no defect found). Details in phase-1-milestone-reports/P1-M-readiness.md. No High is open; the human review is still pending.

**Update 2026-12-13 (development completion, branch `feature/orgflow-phase1-p1n-completion`):** fixed with tests: Z-13 (login history append-only for the runtime role), A-10 (discovery never follows redirects). See PHASE1-DEVELOPMENT-COMPLETION.md section 4 for the remaining Low items.
