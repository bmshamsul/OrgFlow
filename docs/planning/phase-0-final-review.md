# Phase 0 Final Review and Phase 1 Readiness Report

Date: 2026-12-10. Scope: documentation refinement only. No application code, dependency installation, migration, deployment, credential or commit was made.
No Product Owner (PO) approval was recorded or assumed. All ADRs remain PROPOSED. The original [phase-0-report.md](phase-0-report.md) is preserved (an addendum was appended; its text was not changed).

## Part 1. Review summary
**Inspected:** git history (`5a478a9` on `main`, also on `origin/main`; working tree was clean at the start), all 41 Phase 0 documents, and the environment. Compatibility was checked against package metadata and vendor documentation:
PyPI (`requires_python`, classifiers, dependencies) for Django, DRF, drf-spectacular, Procrastinate, psycopg, argon2-cffi; npm (`engines`, `peerDependencies`, dist-tags) for Expo, React Native, React, TypeScript, Vite, typescript-eslint, openapi-typescript, @hey-api/openapi-ts, Vitest, Playwright, jest-expo, expo-router and others;
Expo SDK 58's `bundledNativeModules.json` and template; Django 6.1 database documentation; Procrastinate documentation (Django integration, stalled jobs); Expo monorepo guide; nodejs.org release index.

**Changed (documentation only):**
- New: [authorization-model.md](../architecture/authorization-model.md), [background-jobs.md](../architecture/background-jobs.md), this report.
- Rewritten: [phase-1-implementation-plan.md](phase-1-implementation-plan.md) (milestone cards and gates), [decision-register.md](decision-register.md) (categorized).
- Extended: module-architecture.md (taxonomy), security-architecture.md (section 3a authentication), conceptual-data-model.md (section 3a organizational assignment vs access), technology-evaluation.md (section 2a compatibility), testing-strategy.md, api-standards.md, architecture-overview.md, business-rules.md (BR-13), feature-catalogue.md, glossary.md, ADR-001..010 (revision notes, no status change), ADR README, AGENTS.md, README.md, `.kiro/memory/*` (appended, nothing deleted).

## Part 2. Architectural observations
### A. Core modules versus configurable capabilities
- Problem found: the earlier list called eight things "core modules (always on)", mixing infrastructure (files, notifications, approvals, audit, module registry) with business capabilities (organization, people, accounts). Because `leave`, `requisitions`, `finance` and `forms` listed approvals as a hard dependency, enabling one business module implicitly pulled in another module's machinery.
- Resolution (module-architecture.md section 0, DR-40): four layers. **Platform services** (modules, audit, files, notifications, approvals, jobs) are always running but have no business function and are **consumer-gated**: a call is accepted only when the consuming module/feature is enabled. **Core business capabilities** (organization, people, accounts) are always on and permission-gated. **Optional modules** and **features** are configurable.
- Per item: *Files*: no generic upload or screen; uploads require a registered purpose of an enabled module (the user-facing file manager is the optional `documents` module). *Notifications*: in-app is fixed; creation needs an enabled source module; push is the configurable feature `notifications.push`. *Approvals*: engine only; the inbox and workflow configuration appear only for subject types of enabled modules. *Audit*: recording is non-negotiable (security control), viewing is permission-gated. *Organization/Accounts*: required for any installation to function; permission-gated.
- Module architecture is otherwise preserved. Changes: `kind` replaces `core` in manifests, `consumes` is added, hard dependencies on approvals/files/notifications become "platform services consumed", and a fourth enforcement layer (consumer gate) is specified and tested.
- Risk: more gating code and tests. Benefit: "disabling one module must not break unrelated modules" and "Organization Manager controls capabilities" hold without exceptions.

### B. Scope resolution
Specified in authorization-model.md. Key points: scopes **union** across roles (no deny, order-independent); permissions are independent; department/branch ranges come from the role assignment's **access targets** or, if none, the user's primary department (with descendants) and branch; targets never leak to the user's other roles; `organization` absorbs everything; no linked employee means `own`/`reports`/implicit ranges are empty. Escalation controls: no self role changes, immutable `Administrator` role, last-administrator rule, dedicated permission for organization scope on sensitive permissions, Phase 1 role administration at organization scope only. Ten worked examples and 15 test scenarios are included. Audit action codes are listed. Data model change: `UserAccessGrant` was replaced by `RoleAssignmentTarget` (a user-level grant would have silently applied to every role the user holds).

### C. Employee and organizational hierarchy
Recommendation (DR-20, DR-21, conceptual-data-model.md section 3a): department tree, branches independent, one primary department and branch per employee, one manager per employee, department head separate from manager. Additional work assignments are **not** built in Phase 1 unless the PO confirms real cases; if built they are informational and never affect scope. Regional coverage across several branches is solved by access targets, not assignments. Records about an employee belong to the employee's **primary** department/branch for scope purposes, which prevents secondary-department managers from seeing salary or leave data by accident. Implication: visiting staff do not show up in rosters of their secondary department until assignments exist.

### D. Authentication and mobile
All eleven requested topics were checked (coverage table in security-architecture.md 3a). Gaps found and closed in the design: password reset (two flows), CSRF mechanics for the SPA, mobile server URL validation and confirmation (deep links can be triggered by malicious pages), `/system/info` discovery and version compatibility both ways (app too old, server too old), throttling without Redis (derived from `LoginEvent`, progressive delay, no permanent lockout that would let an attacker lock the administrator), refresh failure modes (strict, no grace window, DR-41). A mandatory test list (3a.9) and an implementation checklist (3a.8) were added. No OAuth and no external service was introduced.

### E. Technology compatibility (verified 2026-12-10; details in technology-evaluation.md 2a)
- **TypeScript 7 (npm `latest`) must not be used.** typescript-eslint 8.75 requires `<6.1.0`, openapi-typescript 7.13 declares `^5`, and Expo SDK 58's template pins `~6.0.3`. Pin TypeScript ~6.0.3. This corrects the Phase 0 caveat that left it open.
- **React 19.3.0**, not 19.3.1: Expo SDK 58 pins 19.3.0 and React Native 0.88 needs `^19.3.0`; one version across web and mobile avoids duplicate-React problems.
- **drf-spectacular 0.30 declares Django up to 6.0**, not 6.1 (DRF 3.18 does declare 6.1). It may work, but is unverified: spike S1 with Django 5.2 LTS as fallback (DR-02).
- Django 6.1 officially supports PostgreSQL 15+; the project minimum of 16 is a policy choice and 18 is installed.
- Node: the installed 24.15.0 satisfies Expo 58 (`^24.3`), React Native 0.88, Vite 8 and react-router 8. Newer patches exist (24.24); not applied.
- pnpm: installed 9.15.4 is kept (npm `latest` is 12.28.0). Expo supports pnpm monorepos; the isolated layout is spike S2 with a hoisted-linker fallback.
- Expo SDK 58 is the current stable SDK; SDK 59 is canary only.
- openapi-typescript's TypeScript peer is `^5.x`: the generator is chosen in spike S3 (alternatives declare 6.x).
- Xcode is installed but not selected (command line tools active): required for iOS builds; needs `sudo xcode-select`, not done.
- Nothing installed on the developer machine was changed. Deployment model unchanged.

### F. Background jobs (background-jobs.md)
Conclusion: a PostgreSQL-backed queue is **sufficient** for the stated workload (tens of jobs per minute at peak; payroll for ~500 employees). Procrastinate's documented facts: worker heartbeats, stalled-job detection with a periodic retry task, cron periodic tasks, per-task retry strategies, `lock`/`queueing_lock`, Django integration via migrations. **Not verified:** Django 6.1 compatibility and whether `defer` participates in the caller's transaction. Hence the design does not rely on it: critical jobs keep their state in the domain row (`queued`) and a reconciler re-enqueues stuck rows; non-critical jobs use `on_commit`. Idempotency, per-resource locks, retry classes, failed-job handling, "compute from data" scheduling, module-disable skip-and-record, `kill -9` recovery and a 10-test spike are specified. Fallbacks: an in-house small queue, or Celery+Redis (needs an ADR and PO approval). No queue is built in Phase 1.

### G. Risks and recommendations (top)
1. Mobile distribution and push (DR-06/DR-07) remain the biggest unresolved product-architecture question; Phase 1 can proceed until P1-I.
2. P1-F is large; it has two sub-gates.
3. P1-K needs a Linux VM from the PO; without it Phase 1 criterion 11 cannot be met.
4. Custom token code is security-critical: dedicated tests and independent review (P1-E, P1-L).
5. Deadlines are not estimated: team size unknown (DR-25).

## Part 3. Resolved documentation issues
| Issue | Files corrected |
|---|---|
| "Core modules" mixed infrastructure and business capabilities; approvals/files/notifications implied hard dependencies | module-architecture.md, architecture-overview.md, ADR-005, ADR-008, business-rules.md (BR-13), glossary.md, feature-catalogue.md, testing-strategy.md, `.kiro/memory/architecture.md` and `glossary.md` (superseding notes appended) |
| `UserAccessGrant` (user-level) conflicted with the least-privilege design | conceptual-data-model.md, security-architecture.md, ADR-007, Phase 1 plan |
| Scope combination for multiple roles unspecified | authorization-model.md (new), security-architecture.md 4.1, ADR-007 |
| Organizational assignment vs access not distinguished; multi-assignment question open | conceptual-data-model.md 3a, authorization-model.md section 8, decision register DR-21 |
| Authentication gaps (reset, CSRF mechanics, server URL, discovery, throttling mechanism) | security-architecture.md 3a, api-standards.md, ADR-007, ADR-010, Phase 1 plan |
| TypeScript/React version statements wrong or open | technology-evaluation.md (2, 2a), ADR-002, ADR-003, ADR-006, AGENTS.md, decision register DR-34 |
| Django/PostgreSQL minimum versions blurred | technology-evaluation.md 2a, ADR-004 |
| Job queue sufficiency asserted without analysis | background-jobs.md (new), architecture-overview.md, ADR-005 |
| Phase 1 order exposed HTTP endpoints before authentication/authorization | Phase 1 plan (3.3) |
| Milestones lacked per-milestone criteria and gates | Phase 1 plan (3.6, 12 cards) |
| Decision register not categorized, no Phase 1 blocker detail | decision-register.md (Parts A to G) |
| Phase 0 report said nothing was committed (now false) | phase-0-report.md addendum (original text kept) |
| AGENTS.md lacked milestone discipline, commit rule, two new constraints | AGENTS.md |
| README status and map outdated | README.md |
| Memory out of date | `.kiro/memory/*` appended (no history deleted) |
Historical text preserved: phase-0-report.md body, earlier memory entries, and original ADR bodies (revision notes only).

## Part 4. Outstanding Product Owner decisions
Reply "approve" or give an answer per ID. Full options, consequences and blocking status: [decision-register.md](decision-register.md).

**4.1 Need your input (facts only you have) and block Phase 1**
| ID | Question |
|---|---|
| DR-12 | Country/countries, base currency, default timezone, UI languages (English only or others, for example Bangla), weekly off days. |
| DR-18 | Login by email or username? Do client organizations have SMTP? Is self-service password reset required (administrator reset is built regardless)? |
| DR-21 | Do employees work in more than one department or branch? Please give real cases. Default if none: primary only. |
| DR-06 | Shared mobile app with server URL entry, or branded build per client? Who owns Apple/Google developer accounts? May the organization name be public on `/system/info`? (Blocks only P1-I.) |

**4.2 Recommendations awaiting your approval; block Phase 1**
| ID | Recommendation |
|---|---|
| DR-01 | Vite React SPA instead of Next.js. |
| DR-02 | Django 6.1 then 6.2 LTS (fallback 5.2 LTS). |
| DR-24 | Python 3.12. |
| DR-34 | TypeScript ~6.0.3 (not 7), React 19.3.0, Vite 8.4.x, Expo SDK 58, Node 24, pnpm 9.15.4. |
| DR-42 | Sequential milestones with G1/G2 gates. |
| DR-40 | Platform service / core capability / optional module taxonomy; `notifications.push` configurable. |
| DR-09 | `403 MODULE_DISABLED` for disabled modules (low risk). |
| DR-20 | Department tree plus one manager per employee. |
| DR-11 | Employee and user separate, optional one-to-one link. |
| DR-05 | Session cookie (web) and opaque rotating tokens (mobile). |
| DR-10 a to e | Union of scopes; implicit department range includes descendants; targets attach to role assignment; organization-scope-only role administration in Phase 1; transitive `reports`. |
| DR-36 | CLI bootstrap for the first administrator. |

**4.3 Not blocking Phase 1** (answer when convenient): approvals of DR-03, 04, 07, 08, 13, 14, 15, 16, 17, 22, 30, 37, 38, 39, 41; inputs for DR-19, 23, 25, 26, 27, 28, 29, 31, 32, 33, 35.

**4.4 Other approvals needed**
- ADR-009: the single-client self-hosted model is your confirmed requirement; please mark the ADR ACCEPTED yourself if you agree. Kiro does not.
- The dependency list in Phase 1 plan section 2.4.
- Whether to select the full Xcode (`sudo xcode-select -s /Applications/Xcode.app`) before P1-A spike S5 (your machine, your call).
- A Linux VM for P1-K (no credentials in chat).

## Part 5. Final Phase 1 implementation plan
Full cards (scope, dependencies, deliverables, tests, security, verification commands, exit criteria, gate) are in [phase-1-implementation-plan.md](phase-1-implementation-plan.md) section 3.6. Summary:

| Milestone | Scope | Depends on | Key exit criteria | Gate |
|---|---|---|---|---|
| P1-A | Repo, tooling, version spikes S1 to S5, commands in AGENTS.md | PO decisions DR-24/02/01/34/42 | Toolchains run; pins listed; fallbacks approved | G1 |
| P1-B | Backend foundation, error model, `/health`, `/system/info`, module framework with four gates, route-declaration meta-test | A | Registry and gates tested with dummy modules; meta-test fails on undeclared route | G1 |
| P1-C | Audit service and DB-level append-only grants | B | UPDATE/DELETE blocked for app role; rollback leaves no entry | G1 |
| P1-D | Organization and people domain layer (no HTTP) | C; DR-12/20/21/11 | Constraints and hierarchy tests pass | G1 |
| P1-E | Accounts and authentication (web session, mobile tokens, throttling, login history, reset service) | D; DR-05/18 | All backend tests of 3a.9 pass; reuse and deactivation demonstrated | G2 |
| P1-F | Roles, scope resolver, escalation rules (F.1); HTTP APIs, bootstrap, authorization matrix (F.2) | E; DR-10/36 | 15 authorization scenarios pass; matrix complete | G2 at F.1 and F.2 |
| P1-G | Module/feature configuration, DB state, consumer gate, `/me` capabilities | F | Disabled-module, isolation, dependency and propagation tests pass | G2 |
| P1-H | Web app and screens | G | Journeys, accessibility, security checks pass | G2 |
| P1-I | Mobile app (Android and iOS) | H; DR-06 | Smoke flows on emulator and simulator; secure storage tests | G2 |
| P1-J | CI consolidation, cross-client tests, performance | I | Fresh-clone green; deliberate breaks caught | G1 |
| P1-K | Install, backup/restore, upgrade/rollback on Ubuntu 24.04 VM | J; PO VM | Docs reproduced; corrections applied | G2 |
| P1-L | Independent review and acceptance matrix | K | 13 acceptance criteria evidenced; no open high findings | G2 |

Rules: strictly sequential; no milestone starts before the previous one passes and the PO approves in writing; failing criteria are fixed or reported, never edited; no commits without permission.

## Part 6. Verification
Commands executed during this review (all read-only except documentation writes):
| Command / check | Result |
|---|---|
| `git status`, `git log --oneline`, `git branch -a` at start | Clean tree; `5a478a9` on `main`; `origin/main` present |
| Tool inspection: `python3.12 --version`, `pnpm --version`, `psql --version` | 3.12.13; 9.15.4; PostgreSQL 18.3 |
| PyPI queries (requires_python, classifiers, requires_dist) | Django 6.1.4 needs Python >= 3.12; DRF 3.18.3 lists Django 6.0 and 6.1; drf-spectacular 0.30.0 lists up to 6.0; Procrastinate 3.12.0 Python >= 3.11 |
| `npm view` for expo, react-native, typescript, vite, typescript-eslint, openapi-typescript, @hey-api/openapi-ts, vitest, jest-expo, expo-router, react-router, pnpm | Findings in Part 2E. `expo` 58.1.2 is `latest`; SDK 58 bundled React 19.3.0, RN 0.88.2; `typescript-eslint` peer `<6.1.0`; `openapi-typescript` peer `^5.x` |
| Expo SDK 58 `bundledNativeModules.json` and template metadata | React 19.3.0, RN 0.88.2; template devDependency `typescript ~6.0.3` |
| nodejs.org index | 22.24.0, 24.24.0, 26.15.0 are LTS lines; installed 24.15.0 |
| Django 6.1 docs, Procrastinate docs, Expo monorepo guide fetches | PostgreSQL 15+ supported; stalled-job retry documented; pnpm monorepos supported |
| Scripted consistency check over 43 Markdown files | No broken relative links after this report was added (re-run result below); every `DR-nn` (42 referenced), `ADR-nnn` and `BR-nn` reference resolves; section references (3a.9, authorization model section 9, background-jobs section 7, module-architecture section 0, technology-evaluation 2a) exist; no stale `UserAccessGrant` references |
| Search for `tenant_id` | Present only in prohibitions and "none exists" checks (ADR-009, charter, architecture overview, data model, database standards, AGENTS.md, plan, decision register, memory, phase-0-report) |
| `git ls-files \| grep -Ei 'docker\|compose'` | Empty |
| `find . -type f ! -name '*.md'` (excluding `.git`) | Only `.gitignore` |

**Outstanding failures:** none in the checks above. **Unverified items (called out in the documents):** drf-spectacular on Django 6.1; Procrastinate on Django 6.1 and its transactional enqueue; Metro with pnpm's isolated layout; the OpenAPI generator under TypeScript 6; Maestro/Detox with SDK 58; the operations commands. Each has a named spike with acceptance tests.

## Part 7. Git status
Recorded at the end of the review (before any commit):
- Branch: `main`. HEAD: `5a478a9` ("Phase 0 is documented and ready"); `origin/main` has the same commit. No commit, push, tag or pull request was made in this review.
- Working tree: 30 tracked files modified (985 insertions, 361 deletions) and 3 new untracked files: `docs/architecture/authorization-model.md`, `docs/architecture/background-jobs.md`, `docs/planning/phase-0-final-review.md`.
- Modified: `.kiro/memory/{architecture,backlog,decisions-log,glossary}.md`, `AGENTS.md`, `README.md`, `docs/adr/ADR-001..010 and README.md`, `docs/architecture/{architecture-overview,conceptual-data-model,module-architecture,security-architecture,technology-evaluation}.md`,
  `docs/planning/{decision-register,phase-0-report,phase-1-implementation-plan}.md`, `docs/product/{business-rules,feature-catalogue,glossary}.md`, `docs/standards/{api-standards,testing-strategy}.md`.
- Non-Markdown files: only `.gitignore` (unchanged).
- Commit status: nothing committed. Awaiting your explicit permission to commit.

---
## Addendum (2026-12-10, after the PO's review of the decision brief; the text above is unchanged)
- Superseded statements: Part 2B described the Administrator as an immutable role holding every permission; Part 5 and Part 2E listed fewer spikes and a shorter dependency list; "fourth enforcement layer" is now called the fourth enforcement **gate** (API, service, job, consumer).
- Current positions: [authorization-model.md section 6a](../architecture/authorization-model.md) (Administrator holds installation-management permissions only; DR-10f), [phase-1-implementation-plan.md](phase-1-implementation-plan.md) sections 2.3, 2.4 and the P1-A card (spikes S1 to S8, Xcode prerequisite, finalized dependencies, lockfile rules), and proposed register entry DR-43. No ADR status changed and no approval was recorded.
