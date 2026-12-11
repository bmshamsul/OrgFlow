# P1-A Final Governance Gate: Product Owner Decision Brief

Prepared 2026-12-10 by Kiro (implementation agent) for the Product Owner. Governance and verification only. **No decision in this brief is made, approved or recorded.** Nothing was implemented, committed, tagged, released or deployed to prepare it.

**Status update 2026-12-11 (added after the fact; the brief below is a point-in-time snapshot and is kept as written).** Where this brief says the P1-A report's PO approval line (section 9) is empty (the decision table in section 4, inconsistency item 4 in section 8, and entry requirement 5 in section 10), that was true when it was written. Since then the PO confirmed the approval statement and Kiro inserted it in P1-A.md section 9 as a transcription, with a transcription note (decision-register.md Part H, row "P1-A section 9, statement inserted"). The statement is the PO's approval, the insertion is Kiro's transcription, and the signature placeholder is **still unfilled**. Other facts in this brief (HEAD `08102af`, "12 commits behind", test counts) are likewise as of 2026-12-10.

Legend used throughout: **[VERIFIED]** = checked by a command run on 2026-12-10 for this brief. **[RECORDED]** = stated in the decision register Part H as a PO decision (the register is the authoritative record). **[RECOMMENDATION]** = Kiro's advice, not an approval. **[PENDING]** = needs the PO.

## 1. Current project status
| Item | State |
|---|---|
| Phase | Phase 1, under milestone gates (DR-42). |
| P1-A | Executed, reported, and **recorded as APPROVED at G1** with a conditional exit ("Approve all", register Part H). S5-iOS is NOT RUN / DEFERRED, not passed. |
| P1-B | **Not started.** Not authorized: approval of P1-A does not authorize P1-B. |
| Milestone order | A to G, then I (Android), then H (Web), then J, K, L. P1-J needs both H and I approved. |
| Clients | Web and Android mandatory in Phase 1, Android first. iOS deferred beyond Phase 1, not removed (C-11 long-term direction). |
| ADRs | All ten are PROPOSED. Nothing has been marked ACCEPTED. |

## 2. Repository state [VERIFIED]
- Branch `feature/orgflow-phase1-p1a`, HEAD `08102afb0e8bdcc539d203cd60683079c737135f` ("requested changes done"). Working tree clean. Identical to `origin/feature/orgflow-phase1-p1a` (0 ahead, 0 behind after `git fetch`).
- **`origin/main` is 12 commits behind this branch** (main is at `c1e2d3d`). Main contains none of the P1-A code, the approvals or the governance updates. Nothing has been merged to main.
- Working-tree changes: none. This brief is the only new file and is untracked.
- Files changed by this task: only this brief. No code, config, dependency or lockfile change.

## 3. P1-A verification (re-run today; earlier reports were not assumed accurate)
| Check | Result [VERIFIED] |
|---|---|
| `make test-all` | exit 0: ruff and mypy clean; import boundaries KEPT; backend 15 passed; web 3 passed; mobile 4 passed; contract check passed; bandit and pip-audit clean; secret scan clean; lockfiles reproduce the committed baselines |
| `make e2e-web` | 1 passed (Playwright + axe on the production build) |
| `make pre-commit` | all five hooks passed |
| `npx expo-doctor`, `npx expo install --check` | 20/20 checks passed; dependencies up to date |
| `pnpm audit --prod` | 0 high or critical; **8 moderate** findings (5 advisories in minimatch/glob via Expo CLI and Jest tooling), the ones accepted in Part H |
| `git ls-files` for Docker/compose; `tenant_id` in code | none found |
| Local roles | `orgflow_migrator` and `orgflow_app` still exist on the local PostgreSQL (created by P1-A; no passwords) |
**Not re-run today:** the Android emulator build and launch (S5). Its earlier evidence (Gradle `BUILD SUCCESSFUL`, app showing "Server status: ok" through the generated client) is from the P1-A run, with screenshots reviewed then. It is also not an automated test; the automated Android E2E arrives in P1-I.
**Not done by design:** any iOS check; authentication, authorization and organization tests (P1-E, P1-F, P1-D).

## 4. Decisions: what the record says and what is still open
The five decisions you asked about are **already recorded as approved** in Part H. They are listed so you can confirm the record says what you intend. Nothing here changes them.

| ID | What was decided [RECORDED] | Why it matters | Options considered | Kiro's view [RECOMMENDATION] | Roadmap impact | Blocks P1-A acceptance? Blocks P1-B? |
|---|---|---|---|---|---|---|
| DR-24 | Python 3.12 | Server packages, Django 6.1 minimum, uv pin | 3.12 / 3.13 / 3.14 | Keep 3.12 (verified working: tests ran on 3.12.13) | Pin used by all backend milestones | No / No |
| DR-02 | Django 6.1; Django 5.2 LTS fallback if S1 fails | Support window, drf-spectacular compatibility | 6.1, 5.2 LTS, wait for 6.2 | Keep. S1 passed on 6.1 (including pytest-django and drf-spectacular), so the fallback was not needed. Plan the 6.2 LTS upgrade at a phase boundary (Apr 2027) | One planned minor upgrade | No / No |
| DR-01 | React + TypeScript + Vite SPA | Deployment without Node on servers; single authorization authority | Vite SPA, Next.js export, Next.js server | Keep (built and tested in P1-A) | Web in P1-H | No / No |
| DR-34 | TypeScript ~6.0.3 (not 7), React 19.3.0, Vite 8.4.x, Expo SDK 58, Node 24, pnpm 9.15.4 | Toolchain compatibility | Newer majors (TS 7) rejected | Keep. All spikes ran on these pins | Revisit at Expo SDK upgrades | No / No |
| DR-42 | Strictly sequential milestones with G1/G2 gates | Prevents jumping ahead | Fewer gates, or parallel clients | Keep. It is what produced this clean gate | Defines P1-B onward | No / No |

**Still genuinely open [PENDING]:**
| ID / item | What must be decided | Why | Options | Recommendation | Roadmap impact | Blocks |
|---|---|---|---|---|---|---|
| **DR-40** (module taxonomy, `notifications.push` configurable) | Approve platform services (consumer-gated) vs core capabilities vs optional modules | It fixes the module manifest schema that P1-B builds | (a) as proposed; (b) flat "core" list; (c) make files/notifications/approvals optional modules | (a): it satisfies "disabling one module must not break others" and keeps the Organization Manager in control | Changing it after P1-B means reworking every module declaration | **Blocks P1-B** |
| **DR-09** (`403 MODULE_DISABLED`) | Status for disabled modules | Part of the API contract P1-B publishes | 403 with code, or 404 | 403 with code (clear client messages, easy debugging) | Low; one switch, but both clients map it | Blocks P1-B only weakly (default is 403 if unanswered; the register marks it low risk) |
| **Branch and merge path** | How P1-A reaches `main` and where P1-B branches from | `main` is 12 commits behind, so the approved baseline is not on main | (a) PR this branch into main, merge it, branch P1-B from main; (b) branch P1-B from the feature branch and merge later | (a): main then represents the approved baseline and P1-B diffs stay reviewable. Requires your explicit merge authorization | None on scope; affects review hygiene | **Blocks P1-B (process)** |
| **Separate written authorization of P1-B** | Explicit go-ahead | Required by AGENTS.md, the plan and DR-42 | n/a | Give it only after the items above | n/a | **Blocks P1-B** |
| **P1-A report section 9** (PO approval line) | The PO writes the approval line in the report itself; Kiro never does | The register records your message, but the report's line is still empty | Fill it, or state that the register entry is the record | Fill it (one line) so the report is self-contained | None | Not blocking, but leaves the milestone file looking unapproved |
| ADR statuses | Whether any ADR becomes ACCEPTED. All ten are PROPOSED, including ADR-001, 002, 004, 006 whose decisions you approved, and ADR-005 and ADR-008 which P1-B implements | AGENTS.md says only you mark ADRs ACCEPTED | Accept the ADRs matching approved decisions; accept ADR-005/008 together with DR-40; leave all PROPOSED until each milestone | Accept ADR-005 and ADR-008 when you approve DR-40, and the others when convenient. Not blocking, because P1-B is covered by the approved plan and DR decisions | None | No / No (Kiro will not change any status) |
| DR-43 (who installs, upgrades, supports) | Business model question | Operations documents (P1-K) | See register | No recommendation (business model) | Needed before P1-K | No / No |
| DR-12, 21, 20, 11 | Locale/currency, assignments, hierarchy, employee-user | Needed for P1-D | See register Part E | Per register | Needed at P1-D | No (P1-B) |
| DR-05, 18 | Auth scheme, login identifier and reset | Needed for P1-E | See register Part E | Per register | Needed at P1-E | No (P1-B) |
| DR-10 (a to f), DR-36 | Permissions model, bootstrap | Needed for P1-F | See register Part E | Per register | Needed at P1-F | No (P1-B) |
| DR-06 | Android distribution and server URL model | Needed for P1-I | See register | Per register | Needed at P1-I | No (P1-B) |

## 5. Dependency approvals
**[RECORDED]** The dependency list in plan section 2.4 (revision 2) is approved. Three deviations from it are approved: `.npmrc` `auto-install-peers=false`, direct dev dependency `@jest/globals`, and the root pnpm override for `js-yaml`. The current lockfile state is preserved and no further dependency changes are authorized.
**[VERIFIED]** Lockfiles reproduce their baselines; no unapproved package was found in the baselines (the Expo required peers arrive as listed in 2.4; Reanimated and related packages are not installed).
**[PENDING] Nothing new for P1-A.** Any package P1-B needs beyond the approved list requires a separate request. Kiro's expectation: P1-B needs no new runtime packages (it uses Django, DRF, drf-spectacular, import-linter and pytest already approved). Revisit accepted advisories (minimatch GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4; glob GHSA-3g3m-2fjr-6pw4, GHSA-qxr8-q827-836c, GHSA-c6wh-w8c3-cv3g) at every Expo SDK upgrade.

## 6. Xcode and iOS [RECORDED + VERIFIED]
iOS is deferred beyond Phase 1, not removed. Xcode selection is not required for any Phase 1 milestone. `xcode-select -p` still points to the command line tools and Kiro changed nothing. **Architecture still allows iOS:** the shared React Native codebase, `expo-secure-store`, the API contract and the documents are platform-neutral. One small thing to know: `mobile/app.json` sets `"platforms": ["android"]`, which keeps iOS tooling out now; adding `"ios"` back is the first step when iOS is scheduled. **[RECOMMENDATION]** Leave it as is; no action needed now. Not blocking.

## 7. Authentication and organization-isolation blockers
- **Authentication:** belongs to P1-E and needs DR-05 and DR-18 (login identifier, email availability, reset). Not a blocker for P1-A or P1-B.
- **Authorization and scope:** P1-F, needs DR-10 (a to f) and DR-36. Not a P1-B blocker.
- **"Organization isolation":** under confirmed requirement C-02 (one client per installation, no multi-tenancy, no `tenant_id`) there is no cross-organization isolation feature to build or test. The equivalent controls are department and branch scope enforcement, access-target rules and the module gates, implemented in P1-F and P1-G. **[RECOMMENDATION]** Keep this wording in all milestone prompts so a tenant-style isolation test is not requested again.

## 8. Platform priorities: documentation consistency check [VERIFIED by reading and searching]
Consistent with your decisions: AGENTS.md, plan (order, dependencies, iOS withdrawn), register (C-11 note, Part H), P1-A report, ADR-003 (Phase 1 Android testing wording), testing strategy, charter, roadmap paragraph, feature catalogue legend, security and deployment architecture (QR/invite wording).
**Inconsistencies found, reported and not changed:**
1. `docs/product/product-roadmap.md` Phase 1 row still says "web and mobile foundations" without saying Android; the paragraph below clarifies it. Suggest adding "(Android in Phase 1; iOS deferred)".
2. `docs/architecture/architecture-overview.md` says "Three clients (web, Android, iOS)" and draws all three. It is correct as long-term direction but could mislead; suggest one note that iOS is deferred beyond Phase 1.
3. `docs/planning/phase-1-implementation-plan.md` section 3.5 describes `make test-contract` as ending in `git diff --exit-code`; the implemented check is `scripts/check_contract.sh`, which compares against a temporary regeneration. Behavior is stricter than described; wording only.
4. The P1-A report's PO approval line (section 9) is empty by design.
None of these changes a requirement.

## 9. P1-A acceptance recommendation [RECOMMENDATION]
**Keep P1-A approved.** Every automated check re-run today passes; no failure is open; the only unrun item (S5-iOS) is explicitly deferred by you and is recorded as not run. Residual risks to carry forward: Android evidence is a manual emulator run (automation is P1-I); debug-only `ACCESS_LOCAL_NETWORK` prompt (to be checked in a release build in P1-I); eight accepted moderate advisories; the skeleton tests are intentionally shallow (15 backend, 3 web, 4 mobile) and prove tooling, not product behavior.

## 10. Entry requirements for P1-B
1. The governance updates are reviewed and committed (done through `08102af`; this brief is not committed).
2. **Decide DR-40 and DR-09** (needed by the manifest schema and API contract).
3. **Decide the merge and branch path** (recommended: merge this branch to main via PR, then branch `feature/orgflow-phase1-p1b` from main). Kiro will not merge without your explicit authorization.
4. **Give separate explicit written authorization of P1-B**, naming the branch policy.
5. Optional but advised: write the approval line in P1-A report section 9; decide whether to accept ADR-005 and ADR-008 with DR-40.
6. Machine prerequisites (all already present): PostgreSQL 18 running, dev roles, Node 24, pnpm 9.15.4, uv with Python 3.12. No Xcode.
P1-B scope stays exactly as in the plan card: backend foundation, error model, `/health`, `/system/info`, module framework with four gates, route-declaration meta-test, dummy modules. It excludes authentication, authorization and any organization/people models.

## 11. Risks and consequences of proceeding prematurely
| If P1-B starts before... | Consequence |
|---|---|
| DR-40 is decided | The manifest schema may be built on a taxonomy you later change; every module declaration would need rework. |
| The merge path is decided | P1-B work stacks on an unmerged feature branch; reviews mix P1-A and P1-B diffs; main never reflects the approved baseline. |
| Your separate authorization | Violates the gate rule (DR-42) and the AGENTS.md rule that approval of P1-A does not authorize P1-B. |
| DR-09 is decided | Low: default is 403; the API contract could change once if you prefer 404. |
| ADRs are accepted | None technically; the plan and DR decisions already govern. The risk is only that "PROPOSED" remains the formal status of what is being built. |

## 12. Proposed next Kiro task (after your decisions)
"Governance pre-flight for P1-B": (1) record your answers on DR-40, DR-09, the merge path and any ADR instructions in register Part H, quoting you; (2) if you authorize it, open the PR/merge as you specify; (3) stop for your separate written P1-B authorization. Only then: "Execute P1-B on a new branch from the agreed base, following card P1-B, stopping at its G1 gate with a report."
Kiro will not start either task without your explicit instruction.
