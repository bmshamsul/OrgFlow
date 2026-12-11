# P1-A Governance Pre-flight: Decision Confirmation Report

Prepared 2026-12-10 by Kiro for the Product Owner (PO). **Nothing in this report is approved, recorded as approved, merged, pushed, tagged or implemented.** It exists so you can confirm exact wording. P1-A approval is preserved as recorded in decision-register.md Part H.

Legend: **[VERIFIED]** checked by a command or by reading the file today; **[PROPOSED]** wording or action for your confirmation; **[AMBIGUOUS]** wording that needs your clarification before it can be recorded.

## 0. Repository state [VERIFIED]
- Branch `feature/orgflow-phase1-p1a`, HEAD `08102afb0e8bdcc539d203cd60683079c737135f`, in sync with `origin/feature/orgflow-phase1-p1a` (0/0). The only uncommitted items are the untracked `docs/planning/p1a-gate-decision-brief.md` and this report.
- `origin/main` is 12 commits behind this branch and has none of P1-A. `docs/p1a-decisions-and-plan-rev2` is an ancestor of this branch, so one PR carries everything.
- GitHub (read-only queries): repository `bmshamsul/OrgFlow` is public, default branch `main`, **`main` is not protected**, merge commits, squash merges and rebase merges are all allowed, no pull request exists yet, and `gh` is installed and logged in as `Shamsulhaq`.

## 1. DR-40: exact wording and ambiguities
**Register text today [VERIFIED]** (decision-register.md, "DR-40 Platform services vs business capabilities"):
- Question: "Approve the taxonomy in module-architecture.md section 0: platform services (modules, audit, files, notifications, approvals, jobs; always running, consumer-gated, no business function), core business capabilities (organization, people, accounts), optional modules, features? Approve `notifications.push` as a configurable feature?"
- Options: "(a) As proposed. (b) Keep the earlier flat "core modules" list. (c) Make files/notifications/approvals optional modules the admin can switch (they would then block dependent modules)."
- Recommended: (a). Blocks: "Yes, P1-B (manifest schema)."

**[AMBIGUOUS] 1.1 It is two questions in one.** The question asks to approve the taxonomy and, separately, to approve `notifications.push` as configurable. Option (a) "As proposed" covers both only implicitly. **Proposal: confirm them as two statements.**

**[PROPOSED] DR-40 option (a), exact wording to confirm:**
> **DR-40a (taxonomy), option (a):** The module architecture has four categories, as defined in module-architecture.md section 0. **Platform services** (`modules`, `audit`, `files`, `notifications`, `approvals`, `jobs`) are always running, have no business function of their own, and are consumer-gated: a call into a platform service is allowed only if the consuming module or feature is enabled. **Core business capabilities** (`organization`, `people`, `accounts`) are always on and permission-gated. **Optional business modules** (`hr`, `attendance`, `leave`, `payroll`, `requisitions`, `tasks`, `projects`, `finance`, `sales`, `announcements`, `messaging`, `documents`, `calendar`, `forms`) are configurable by the Organization Manager subject to dependencies. **Features** (`module.feature`) are switchable where the manifest marks them configurable. Design rules 1 to 4 of section 0 apply (a platform service has no standalone screen or workflow; a business module never forces another business module on through a platform service; "required internally" is not a reason to make a capability non-configurable; core capabilities still require permissions). Enforcement uses four gates: API, service, job, consumer.
>
> **DR-40b (push), option (a):** `notifications.push` is a configurable feature (default on). When an organization turns it off, nothing is sent, device registration returns `FEATURE_DISABLED`, and clients hide push settings. In-app notification delivery is not configurable.

**[AMBIGUOUS] 1.2 Things the wording leaves open (none changes the recommendation):**
- Approving `jobs` as a platform service approves the category, **not** the queue technology. The job mechanism stays under DR-03/DR-04 (see ADR-005 below).
- `jobs` and `notifications.push` have no implementation in Phase 1; P1-B registers manifests as metadata only.
- Module-architecture.md section 0.1 still contains the inline note "(Needs PO confirmation, DR-40.)" and section 0 refers to "(section 5.4)" while section 5 numbers its gates as list item 4. Both are editorial and listed in section 6.

## 2. DR-09: exact proposal and ambiguity
**Register text today [VERIFIED]:** Question "Status for requests to a disabled module/feature." Options "(a) `403` with `MODULE_DISABLED`/`FEATURE_DISABLED`. (b) `404`." Recommended (a). Technical "(a) is easier to debug and drives client messaging; (b) hides existence. Both are one switch." Product "Users see "this feature is not enabled" rather than "not found"." Blocks "Low (P1-B); default (a) if unanswered."

**[AMBIGUOUS] 2.1 Your shorthand "HTTP 403 for MODULE_DISABLED" is narrower than the register's option (a).** The register also covers `FEATURE_DISABLED` (a disabled feature inside an enabled module), and the consumer gate uses both codes. **Proposal: confirm the full option (a).**

**[PROPOSED] exact wording to confirm:**
> **DR-09, option (a):** A request that reaches a disabled module is rejected with HTTP **403** and error code `MODULE_DISABLED`. A request that reaches a disabled feature of an enabled module is rejected with HTTP **403** and error code `FEATURE_DISABLED`. The same codes are used by the consumer gate for platform services. Check order is: authenticate (401 if not authenticated), then the module/feature gate, then the permission, then the scope-limited object lookup (404 for out-of-scope records). Administrators and users holding every permission are blocked identically.

**[AMBIGUOUS] 2.2** The check order in the last sentences comes from api-standards.md and ADR-008, not from the DR-09 entry. Confirm that an unauthenticated request to a disabled module gets 401 (not 403).

## 3. ADR-005 and ADR-008: acceptance implications
Statuses today: both PROPOSED [VERIFIED]. Only you change a status; Kiro will change one only when you instruct it and Part H quotes you.

**ADR-008 (Module and feature management)**
- What accepting it fixes: registry in code with state in the database (`ModuleState`, `FeatureState`); core capabilities and platform services cannot be disabled; consumer gating; `notifications.push` configurable; four gates (API, service, job, consumer); `403` with `MODULE_DISABLED`/`FEATURE_DISABLED` for DR-09; data retained on disable; registry validated at startup; events skipped by the service gate.
- **It restates DR-40 and DR-09, so accepting it without those two approvals would contradict the register.** Order: DR-40 and DR-09 first, then ADR-008.
- Effect on P1-B: the P1-B card becomes an implementation of an ACCEPTED ADR. Later deviation needs a new dated superseding ADR (memory protocol); module-architecture.md is the supporting detail.

**ADR-005 (Application architecture)** **[AMBIGUOUS]**: it bundles three decisions.
1. Modular monolith with enforced boundaries and the three module kinds (ties to DR-40). Safe to accept with DR-40.
2. **Jobs: option A**, a PostgreSQL-backed queue behind a `JobQueue` interface, **Redis not in the baseline**. The register still lists DR-03 and DR-04 as recommended-awaiting-approval, needed before Phase 2, and background-jobs.md makes adoption conditional on a Phase 2 spike.
3. Infrastructure seams `FileStorage`, `JobQueue`, `PushGateway`, `MailSender`, `PdfRenderer`. `PushGateway` and `PdfRenderer` depend on DR-07 and DR-17, also undecided.

Accepting ADR-005 whole would effectively decide DR-03, DR-04, DR-07 and DR-17 before their spikes. Options:
- **(i) Accept ADR-005 as written.** Simplest; decides parts 2 and 3 now (you would also approve DR-03/04). Risk: a Phase 2 spike failure forces a superseding ADR.
- **(ii) Accept ADR-005 for part 1 only.** Because status is per ADR, this needs a documentation amendment first (a "scope of acceptance" statement saying parts 2 and 3 remain recommendations tied to DR-03/04/07/17), or moving parts 2 and 3 into a new ADR. Kiro would draft it for your review; it would not change the status.
- **(iii) Accept ADR-008 now and keep ADR-005 PROPOSED until the Phase 2 job spike.** Least commitment; P1-B does not depend on ADR-005's job decision.

**Recommendation (advice only): (ii), otherwise (iii). Avoid (i) unless you also want to approve DR-03/04 now.** None of these blocks P1-B technically; they only decide what "ACCEPTED" will mean.

## 4. Formal P1-A approval entry (report section 9)
**Status update 2026-12-11 (this report is a point-in-time document; the text below is kept as written).** The PO has since confirmed the approval statement below and Kiro has inserted it in P1-A.md section 9 as a transcription, with a transcription note (decision-register.md Part H, row "P1-A section 9, statement inserted"). The statement is the PO's approval, the insertion is Kiro's transcription, and the signature placeholder is **still unfilled**; Kiro has not supplied a name, signature or signing date. Statements below that the line is empty or that Kiro must not write the statement describe the situation before that confirmation.

The line is reserved for you; Kiro must not write it. **[PROPOSED] text for you to enter or amend** (put your own name in; edit freely):
> P1-A is APPROVED at G1 by the Product Owner on 2026-12-10, with a conditional exit: spike S5-iOS is NOT RUN / DEFERRED (iOS is deferred beyond Phase 1, not removed). The approved dependency deviations (`.npmrc` `auto-install-peers=false`, `@jest/globals`, root pnpm override for `js-yaml`) and the eight accepted moderate advisories are as recorded in decision-register.md Part H ("P1-A G1 decision and related approvals", message "Approve all"). This approval does not authorize P1-B. Signed: [PO name], 2026-12-10.

Ambiguity: the PO's name is not recorded in the documents; git shows author "Shamsul Haq" and the GitHub account is `Shamsulhaq`, but Kiro will not assume the signature form.

## 5. Proposed merge procedure (not executed; every step needs your instruction)
**[AMBIGUOUS] Choices needed:** merge method and who creates the PR. GitHub allows merge commit, squash and rebase. **Recommendation: a merge commit**, so the 12 commits (code, spikes, approvals, reviews) stay individually reviewable and the gate history is preserved. Squash would erase that evidence; rebase would rewrite SHAs already cited in reports (for example `ecd2370`).
1. You authorize committing the pending documentation (the two briefs and any documentation changes from section 6 that you approve) on this branch. Kiro commits and, only if you authorize pushing, pushes (plain push, no force).
2. Open the PR `feature/orgflow-phase1-p1a` into `main` (`gh pr create` by Kiro if you authorize it, or by you in the GitHub UI). Suggested title: "P1-A: repository, tooling and compatibility spikes (G1 approved)". The body links the P1-A report, register Part H and the verification results.
3. Review on GitHub. Before merging, Kiro re-runs on a fresh clone of the PR head: `make setup`, `make test-all`, `make e2e-web`, `make pre-commit`, and reports the output.
4. **You** merge with "Create a merge commit". Kiro does not merge unless you explicitly authorize it.
5. After merging: fetch; confirm `main` equals the expected merge commit; run `make setup && make test-all` on a clean clone of `main`; report.
6. Create `feature/orgflow-phase1-p1b` from `main` only after your separate written P1-B authorization. Keep `feature/orgflow-phase1-p1a` and the docs branch (no deletion without your instruction). No tags or releases.

Note: `main` is unprotected, so nothing technical prevents a direct push to it; the AGENTS.md rule ("no commit, push, tag or PR without permission") is the only guard. **[RECOMMENDATION]** consider enabling branch protection on `main` (require a PR); that is a repository setting only you can change.

## 6. Documentation changes required (not applied)
| # | File | Current text | Proposed change |
|---|---|---|---|
| 1 | decision-register.md Part H | no entry for these decisions | After your confirmation, add rows quoting your answers: DR-40a, DR-40b, DR-09, merge strategy and method, ADR-008 and ADR-005 decisions (with the chosen option), and the P1-A section 9 entry. Update the Part B/E status lines for DR-40 and DR-09 and the "Still open after this record" sentence. |
| 2 | ADR-005, ADR-008 | `Status: PROPOSED` | Only if you instruct: change the status line and add a dated revision note quoting the Part H entry. For ADR-005 option (ii), first add the "scope of acceptance" statement. |
| 3 | docs/adr/README.md | ADR-005 and ADR-008 rows say PROPOSED | Update the two rows when (and only when) you accept them. |
| 4 | module-architecture.md section 0 and 0.1 | "(section 5.4)" and the `notifications` row ends "(Needs PO confirmation, DR-40.)" | Replace "(section 5.4)" with "(section 5, gate 4)"; after DR-40b is approved remove the "Needs PO confirmation" note and cite Part H. |
| 5 | product-roadmap.md Phase 1 row | "Repo/tooling, backend, web and mobile foundations, authentication, ..." | "Repo/tooling, backend, web and **Android** mobile foundations (iOS deferred beyond Phase 1), authentication, ..." |
| 6 | architecture-overview.md line 6, diagram label, line 100 | "Three clients (web, Android, iOS) talk to one REST API ..."; "one React Native (Expo) codebase for Android and iOS." | Keep the long-term architecture and add: "Web and Android are the Phase 1 clients; iOS is a future first-class client, deferred beyond Phase 1." Mark the iOS box in the diagram "(deferred)". |
| 7 | phase-1-implementation-plan.md section 3.5 | "`make test-contract` (`manage.py spectacular --validate --fail-on-warn`, regenerate `packages/api-client`, `git diff --exit-code`)" | "`make test-contract` runs `scripts/check_contract.sh`: it validates the schema with warnings as errors, regenerates the committed schema and client in place, fails if either differs from the copy it started with, and then type-checks the client. On drift the regenerated files stay in the working tree so they can be committed." |
| 8 | P1-A report section 9 | "(written by the PO only)" | You write the entry (section 4). **Update 2026-12-11:** the confirmed statement is inserted as a transcription by Kiro; only the signature placeholder remains for the PO. |
| 9 | README.md planning row | lists the older brief | Optionally add `p1a-gate-decision-brief.md` and this report. |

## 7. Implementation defect found while checking item 7 (reported, not fixed)
`scripts/check_contract.sh` prints its client-drift error with `echo "Generated client drift: run \`make schema\` and commit"`. Inside double quotes the backticks are **command substitution**, so on drift the shell would run `make schema` (regenerating files and printing its output) instead of printing the text. I confirmed the shell behavior with a harmless demonstration (`echo "demo: run \`echo EXECUTED\` here"` printed `demo: run EXECUTED here`). It only occurs on the failure path, so all current checks still pass, but the failure message is wrong and has a side effect. This is a code change, which this task does not allow. *(Update 2026-12-11: the fix was later made in commit `6b49e26` under the PO's authorization of the commit sequence; see Part H. Substantive acceptance remains an open decision.)* **Proposed fix:** quote the text safely (a one-line change plus a test that triggers drift). Suggest handling it as a small tooling fix at the start of P1-B or in a separate PO-authorized task; it does not change any approved scope.

## 8. Remaining P1-B blockers
1. Your confirmation (or alternative) of DR-40a, DR-40b and DR-09 in the wording above.
2. Your decision on ADR-008 and on ADR-005 (option i, ii or iii). Not technical blockers, but required if you want ACCEPTED ADRs as P1-B's basis.
3. Your merge decision: method (recommended merge commit), who creates the PR, and permission to commit and push the pending documentation.
4. P1-A merged to `main` and verified on a clean clone of `main` (recommended base for P1-B).
5. **Separate explicit written authorization of P1-B**, naming the branch (suggested `feature/orgflow-phase1-p1b`).
6. Optional: the signature on your P1-A section 9 entry (the statement itself is inserted, see section 4); a decision on the `check_contract.sh` fix; branch protection. **Update 2026-12-11:** the fix was committed in `6b49e26` under the PO's authorization of the four-commit sequence; the PO's substantive acceptance of it is not evidenced and remains an open decision (Part H, row "`scripts/check_contract.sh` quoting fix").

Not blockers: DR-43, DR-12/21/20/11, DR-05/18, DR-10/36, DR-06 (needed at later milestones).

Kiro stops here and waits for your explicit confirmation.

## 9. Main branch protection: recommendation (nothing changed on GitHub)
**[VERIFIED]** `main` has no protection today (GitHub API returned "Branch not protected"); merge commits, squash and rebase are all enabled; the repository is public. No GitHub setting was changed.
**[RECOMMENDATION] for your decision:**
| Setting | Recommended | Reason |
|---|---|---|
| Require a pull request before merging | Yes | Matches the approved strategy (PR with a merge commit) and DR-42 gates. |
| Required approving reviews | 0 for now (you are the sole owner and GitHub does not let an author approve their own PR); raise to 1 when a second reviewer exists | A required review would block the only maintainer. |
| Required status checks | None yet | No CI exists (DR-23). Add `make test-all` as a required check when CI is chosen. |
| Block force pushes and branch deletion | Yes | Prevents history rewrites on `main`. |
| Require linear history | **No** | It would forbid merge commits, which you approved. |
| Allowed merge methods | Merge commit only (disable squash and rebase) | Enforces the approved strategy. |
| Apply to administrators | Yes after a trial period, or leave off initially | Without it the owner can still push directly. |
How it would be applied (not run): repository settings, branch protection rule or ruleset for `main`; or `gh api` against `repos/bmshamsul/OrgFlow/branches/main/protection`. Kiro will run it only after your explicit authorization and will report the resulting settings.

## 10. Outcome of the decision recording (2026-12-10)
Your answers were recorded in decision-register.md Part H. Status: DR-40b APPROVED; DR-09 APPROVED with order authentication, module gate, feature gate, permission; DR-40a NOT approved and open; ADR-008 conditional and still PROPOSED (condition not met); ADR-005 scope amended and still PROPOSED pending your explicit status confirmation; merge strategy (PR with a merge commit) approved as a strategy only. Sections 1 to 8 above are the pre-decision proposals and remain as written.

## 11. Outcome of the final governance recording (2026-12-10)
DR-40a is APPROVED (with two wording clarifications) and recorded in decision-register.md Part H, together with DR-40b and DR-09. ADR-008 is ACCEPTED with its scope limited to those three decisions; ADR-005 stays PROPOSED with its amended scope. Sections 1 to 10 above are the earlier proposals and are kept as written.
