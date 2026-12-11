# Product Owner Decision Brief

Prepared: 2026-12-10 by Kiro (implementation agent). Audience: the Product Owner (PO).
Status: **briefing only. No decision in this document is made or approved.** Every "recommended" option is Kiro's recommendation, not an approval.
Nothing was installed, built, committed or deployed to prepare this brief. All ADRs are still PROPOSED. Authoritative definitions live in
[decision-register.md](decision-register.md); this brief explains them and does not replace them. Where this brief and the register differ, the register wins and the difference is listed in section E.2.

## PO responses recorded (2026-12-10)
The PO approved DR-24, DR-02 (Django 5.2 LTS fallback if S1 fails), DR-01, DR-34, DR-42 and the plan section 2.4 dependency list, and will select the full Xcode before P1-A. These are logged in [decision-register.md Part H](decision-register.md). The P1-A gate is **not yet authorized**. The rest of this brief is unchanged and still lists those items as originally asked.

## Revision 2 (2026-12-10, after the PO's review): what changed and what to read
The PO asked for six documentation changes before Phase 1 approval. All are made; none is an approval. Items that need your decision are marked **(PO)**.
1. **Administrator permissions (DR-10f, PO):** redesigned. The Administrator no longer holds all permissions; it holds a fixed installation-management baseline. Sensitive and business-data permissions need explicitly assigned roles; new permissions are never granted automatically; no self-assignment; union model and no-deny rule unchanged. Read [authorization-model.md section 6a](../architecture/authorization-model.md) and the new sub-item 10f in [decision-register.md](decision-register.md). Your decisions: f1 (baseline list), f2 (who may grant sensitive permissions), f3 (one-person installations).
2. **Compatibility testing:** P1-A now has spikes S1 to S8; S1 explicitly tests pytest-django with the selected Django. A list of claims no spike can cover in P1-A, each with an owner milestone, is in the plan's P1-A card.
3. **Xcode (PO):** Xcode 27.2 is installed but not selected. The plan (section 2.3) lists exactly which tests are BLOCKED without it. Kiro ran no `sudo` and changed nothing.
4. **Dependency list:** finalized in [plan section 2.4](phase-1-implementation-plan.md), superseding section C below (section C is kept as the analysis it was). Expo peers, the React Native test renderer and the web DOM test environment are now listed; lockfile rules are explicit; the removals are retained (zod, factory_boy, pyright, TanStack Router, extra axe wrapper, expo-camera/QR) plus freezegun (replaced by an injectable clock function).
5. **DR-43:** a proposed register entry on responsibility for installation, upgrades, maintenance and support. No recommendation on the business model. Non-blocking for P1-A. **(PO)** accept or reject adding it.
6. **Consistency:** README index, ADR index and enforcement-gate wording fixed (the four gates are API, service, job, consumer).

## 0. How to use this brief
1. **Minimum to unlock P1-A** (first milestone): DR-24, DR-02, DR-01, DR-34, DR-42, plus approval of the finalized dependency list (plan section 2.4) and, for the iOS part of spike S5, the Xcode choice (plan section 2.3).
2. **Later gates need later answers.** You do not have to answer everything at once. Each decision is needed by a named milestone (plan section 2.1):

| Needed before | Decisions |
|---|---|
| P1-A | DR-24, DR-02, DR-01, DR-34, DR-42, dependency list (plan 2.4), Xcode choice |
| P1-B | DR-40, DR-09 |
| P1-D | DR-12, DR-21, DR-20, DR-11 |
| P1-E | DR-05, DR-18 |
| P1-F | DR-10 (a to f), DR-36 |
| P1-I | DR-06 |
| P1-K | A Linux VM, DR-28 (backup storage), DR-22 (release delivery), DR-43 (if accepted), ADR-009 sign-off |

3. **How to answer:** reply with the ID and one of `APPROVE`, `APPROVE WITH CHANGE: ...`, `REJECT: ...`, or your factual answer (for section A). A copy-ready answer sheet is in section G.
4. Kiro will record your answers in the decision register only when you instruct it to, quoting you and the date. Kiro will not change an ADR status.

## A. Decisions requiring business input
These cannot be settled by engineering. Without your answer Kiro will not start the dependent milestone. The "planning default" is only a placeholder used to keep documents consistent; it is not a decision.

### A1. DR-12: Country, currency, timezone, UI languages, working week
**Why it matters.** These settings shape the Organization settings screen, how dates and money are shown, which languages the apps must support, and later payroll and invoice rules.

**Questions for you**
1. Which country or countries will the first clients be in?
2. What currency does each organization use? (Proposed: **one** base currency per installation, no multi-currency.)
3. What default timezone? (All times are stored in UTC; this is only for display and for "what day is it" logic such as check-in.)
4. Which UI languages are required at launch: English only, or others (for example Bangla)? Is a right-to-left language ever needed?
5. Which days are the weekly off days, and does this vary by organization? (Affects leave day counting and attendance later.)

| Option | What it means in plain language | Consequences |
|---|---|---|
| English only first, other languages later | Fastest. All text is still stored in translation files from day one so adding a language later is a content job. | Low cost now. If a client needs another language at launch, that is added as a task (translation plus font and layout checks). |
| English plus one more language at launch | Every screen is translated and tested in two languages. | Roughly adds testing and translation effort to every milestone from P1-H on. |
| Right-to-left language | Layouts must mirror. | Costly if discovered late; tell us now if any client needs it. |

**Planning default (not a decision):** English first, one base currency and one timezone per installation, all configurable in Organization settings.
**Changing later:** timezone, currency and working-week values are just settings. Adding a language is cheap if text was externalized from the start (we do that regardless). Switching a live installation to a different currency after payroll or invoices exist is hard and normally not allowed, so please be sure about currency.
**Can be deferred?** No, needed before P1-D.

### A2. DR-18: Login identifier, SMTP availability, password reset
**Why it matters.** The account table, the login screen and the "forgot password" experience depend on these answers. The administrator-initiated reset (administrator generates a temporary password, user must change it at first login) is built in **every** option.

**Questions for you**
1. Should people log in with their **email address** or a **username**?
2. Will client organizations have an email (SMTP) server or service we can send from? Many small clients do not.
3. Is **self-service** "forgot my password" required, or is asking an administrator acceptable?
4. Do all employees have email addresses? (Field staff may not.)

| Option | Plain language | Pros | Cons |
|---|---|---|---|
| (a) Email login; email service optional; admin reset always works; self-service reset only where email is configured | The most flexible. | Works with and without email; familiar login | Needs both flows built and tested |
| (b) Username login; administrator-set passwords only | No email needed anywhere. | Simplest; no email infrastructure; works for staff without email | Every forgotten password needs an administrator; no email notifications possible by email |
| (c) Email mandatory | Every user has email, self-service reset always. | Best user experience | Fails for clients without SMTP or for staff without email; adds a hard infrastructure dependency |

**Kiro's recommendation:** (a) or (b), depending on your answer to question 2. If most clients lack email, choose (b) now and add self-service later.
**Changing later:** changing the login identifier after users exist is a data migration plus a login-screen and mobile change (moderate). Adding self-service reset later is additive (low).
**Can be deferred?** No, needed before P1-E (the user table is created there).

### A3. DR-21: Can an employee work in more than one department or branch?
**Why it matters.** It decides whether the employee record has one home department/branch, or also a list of additional ones.

**Plain-language distinction.** *Where an employee works* (assignment) is a fact about the organization. *What an employee or manager may see* (access) comes only from roles. Working in a branch **never** gives access to it. For example, a regional HR officer who must see three branches is handled by giving that person's HR role three branches as access targets, not by assigning them to three branches.

**Questions for you**
1. Do you have real cases of an employee working in two or more departments or branches at the same time (shared staff, rotating technicians)? Please give an example.
2. Are branches independent of departments (a department exists across branches), or does each branch contain its own departments?
3. If staff do rotate, should a visiting employee appear on the other branch's roster/headcount?

| Option | Plain language | Consequences |
|---|---|---|
| (a) One primary department and branch per employee; no additional assignments in Phase 1 (design keeps room to add them) | Simple and predictable. | Visiting staff appear only in their home department/branch. Adding assignments later is an additive table, no rewrite. |
| (b) (a) plus additional assignments in Phase 1 | Rosters and headcount can include visiting staff. | One more table and screen; no change to who can see what. |
| (c) Branches contain departments | Each branch has its own departments. | Couples two dimensions; makes scope rules and reports more complex. Not recommended. |

**Kiro's recommendation:** (a) unless you give real cases; then (b). In every option assignments never grant access.
**Changing later:** (a) to (b) is low cost. (a) to (c) or (c) to (a) is a data-model rewrite (high).
**Can be deferred?** No, needed before P1-D. If you answer only "no additional assignments, branches independent", Kiro proceeds with (a).

### A4. DR-06: Mobile app model, server connection, developer accounts
**Why it matters.** Each client runs its own server, but app-store apps are published by someone. This choice drives login, push notifications, release effort and cost per client.

| Option | Plain language | Pros | Cons |
|---|---|---|---|
| (a) One shared OrgFlow app | One app in the Apple and Google stores. At first launch the user enters the company's server address (typed, via an invite link or, if approved, a QR code). | One build, one store listing, one release train, one set of push settings; least work per client | App shows OrgFlow branding, not the client's; users must enter a server address; a user could type a wrong or malicious address (mitigated by a confirmation screen showing the organization name) |
| (b) Branded app per client | A separate build for each client with their name, icon and server baked in. | Client branding; no address entry | Per-client store accounts or distribution, signing keys, store review, and push credentials; much higher cost and release effort with a small team |
| (c) Shared app by default, branded builds on request | (a) first, (b) only for clients who pay for it. | Keeps cost low and leaves the door open | You still need the process for (b) when it happens |

**Further questions for you**
1. **Who owns the Apple Developer and Google Play accounts?** Typical choices: OrgFlow's company (for a shared app), each client (for branded apps). The owner controls publishing, signing and push credentials. Please decide the owner and who pays the fees (Apple charges an annual fee, Google a one-time fee; check current prices).
2. Should the organization's name be shown (publicly, before login) on the confirmation screen? It helps users confirm they reached the right server, but reveals the name to anyone who knows the address. Kiro's safe default is **not** to expose it until you decide.
3. Is a QR code for the server address wanted in Phase 1? It needs an extra camera package and a camera permission (see section C). Typed address plus invite link needs none of that.
4. Are private or unlisted store distribution options (for example for enterprise clients) of interest? Kiro has not researched them; say so if you want that investigated.

**Kiro's recommendation:** (a), with (c) as the later option. **Server connection design:** HTTPS only, certificate must be valid, user confirms the organization before login, nothing sensitive in the invite link (security-architecture.md 3a.6).
**Changing later:** (a) to (b) later means a new build pipeline and re-login for users (moderate to high). The server API does not change.
**Can be deferred?** Only until P1-I. P1-A to P1-H do not depend on it, except the default for the organization name (see E.2 item 4).

## B. Technical recommendations requiring approval
Each entry gives: (1) the exact decision as written in the register; (2) options; (3) recommendation; (4) why; (5) pros and cons; (6) cost of changing later; (7) deferral. Where the register already defines an item, the wording is reproduced exactly, and for DR-34, DR-40 and DR-42 the definitions are quoted verbatim.

### B1. DR-01 Web framework
1. **Decision (register):** "Which web framework and delivery model?"
2. **Options:** (a) React + Vite SPA, static files via nginx. (b) Next.js static export. (c) Next.js server mode.
3. **Recommended:** (a).
4. **Why:** the web app is an authenticated internal tool with no public pages or search-engine need, so server-side rendering gives little. (a) means no Node.js process to install and patch on every client server, and Django stays the only place where authorization is decided.
5. **Pros/cons:** (a) simplest deployment and upgrades; no SSR, so first load is client-rendered (acceptable here). (b) familiar Next tooling, same deployment as (a), but most of Next's features unused and heavier toolchain. (c) SSR and server features, but a Node service per client and a second server-side layer that could diverge from Django's security.
6. **Changing later:** API and mobile are unaffected. Before P1-H the cost is small (only a skeleton exists). After P1-H the web client is rebuilt on another framework (large for (a) to (c), moderate for (a) to (b) since React components carry over).
7. **Deferral:** needed by P1-A because the monorepo skeleton and spike S2 include a web app. It could be deferred to P1-H only if Kiro is told to leave the web package out of P1-A (changes the plan).

### B2. DR-02 Django version
1. **Decision:** "Which Django line?"
2. **Options:** (a) 6.1 now, move to 6.2 LTS (April 2027). (b) 5.2 LTS (extended support to April 2028). (c) Wait for 6.2 LTS.
3. **Recommended:** (a), with (b) as fallback if spike S1 shows drf-spectacular does not work on 6.1.
4. **Why:** Phase 1 and 2 span the 6.2 LTS release; starting on 6.1 means one small planned upgrade onto the long-support line. Django 6.1 supports Python 3.12 and PostgreSQL 15+.
5. **Pros/cons:** (a) newest features, single minor upgrade soon; drf-spectacular lists Django only up to 6.0 (unverified on 6.1). (b) no upgrade pressure for about 17 months, but older and a larger jump later. (c) delays everything.
6. **Changing later:** 6.1 to 6.2 is routine (days). 5.2 to 6.x is a larger jump (a week or more of fixes, depending on code size). Swapping between lines early (before P1-B) is cheap.
7. **Deferral:** no, needed by P1-A.

### B3. DR-05 Authentication
1. **Decision:** "Session cookie for web plus opaque rotating tokens for mobile (ADR-007) vs JWT everywhere vs OAuth2/OIDC."
2. **Options:** (a) as ADR-007 and security-architecture.md 3a. (b) JWT access plus refresh for all clients. (c) OAuth2/OIDC provider.
3. **Recommended:** (a). No OAuth or external service is proposed.
4. **Why:** a deactivated employee must lose access immediately on web and mobile; with server-stored sessions and tokens this needs no extra mechanism. No signing-key management.
5. **Pros/cons:** (a) immediate revocation, simple to reason about; two client paths to build and test, and security-critical code we write ourselves (mitigated by the mandatory test list in 3a.9). (b) one scheme for clients, but revocation is delayed unless we add a database lookup anyway. (c) powerful federation but an extra service per client.
6. **Changing later:** high. Tokens, clients, tests and the security review all depend on it. Cheap before P1-E, expensive after P1-I.
7. **Deferral:** can wait until P1-E starts; cannot wait beyond.

### B4. DR-09 Disabled-module response
1. **Decision:** "Status for requests to a disabled module/feature."
2. **Options:** (a) `403` with `MODULE_DISABLED`/`FEATURE_DISABLED`. (b) `404`.
3. **Recommended:** (a).
4. **Why:** clients can show "this feature is not enabled" instead of "not found", and developers can tell the cases apart.
5. **Pros/cons:** (a) clear and debuggable; reveals to a logged-in user that the module exists (harmless). (b) hides existence; harder to debug and to message.
6. **Changing later:** low (one switch on the server plus message mapping in two clients), but clients must be updated.
7. **Deferral:** can wait until P1-B; Kiro will use (a) if unanswered (the register marks this "low risk").

### B5. DR-10 Permission and scope model (all sub-items)
Decision text: "Permission and scope model" with sub-items 10a to 10e (register Part E). Full specification, 10 examples and 15 tests: [authorization-model.md](../architecture/authorization-model.md).

| Sub-item | Exact question | Options | Recommended | Why | Advantages | Disadvantages |
|---|---|---|---|---|---|---|
| **10a** | How are scopes of multiple roles combined? | Union; intersection; deny rules | **Union**, no deny rules | Result does not depend on role order; easy to explain; simple to test | Predictable; assigning another role can only add access | Cannot express "everything except X"; removing access means removing the role |
| **10b** | Does an implicit department range include sub-departments? | Yes; no | **Yes** | A department head naturally covers sub-teams | Matches how organizations think; can be switched off per target | A user in a department with many sub-departments sees more by default |
| **10c** | Where do additional department/branch ranges attach? | To the role assignment; to the user | **Role assignment** | A range given for one role must not silently widen the user's other roles | Least privilege; no access bleed between roles | More clicks: a range is picked per assigned role |
| **10d** | Who administers roles in Phase 1? | Organization scope only; delegated by department | **Organization scope only** | Avoids needing "can this admin grant that?" comparison logic in the first release | Much simpler escalation rules and tests | Department heads cannot manage roles for their own team yet |
| **10e** | Is `reports` transitive? | Direct only; transitive | **Transitive** | A manager normally covers the whole reporting subtree | Natural; one recursive query | Large trees need the cycle protection and performance check we plan |

**Revision 2:** the earlier proposal that the Administrator holds every permission is withdrawn. New sub-item **10f** (register Part E; [authorization-model.md 6a](../architecture/authorization-model.md)): the Administrator holds only a fixed installation-management baseline; business-data and sensitive permissions (payroll, private HR) require an explicitly assigned role; newly registered permissions are never auto-granted; users cannot assign roles to themselves. Sub-decisions: **f1** approve the baseline list including basic directory management (recommended: approve); **f2** who may grant sensitive permissions: Administrator baseline (recommended for Phase 1) or a separate Security Officer role; **f3** one-person installations: second user account (recommended), explicit `--grant-initial-roles` at bootstrap, or self-assignment with confirmation. Honest limit: an administrator can still create another account and grant it payroll access; this is explicit, audited at security severity and reportable, but true two-person control is future scope.
- **Changing later:** high. It decides the permission tables and every endpoint's data filtering. Sub-items 10b, 10d and 10e are cheaper to change later (10d is additive); 10a and 10c are structural.
- **Deferral:** must be answered before P1-F; Kiro asks for a G2 review with your real example roles before the role screens are built.

### B6. DR-11 Employee/User relationship
1. **Decision:** "Is every employee a user?"
2. **Options:** (a) Separate records, optional one-to-one link. (b) Every employee is a user.
3. **Recommended:** (a).
4. **Why:** payroll and HR must include staff who never log in, and the installation administrator may have no employee record.
5. **Pros/cons:** (a) flexible; HR can create employees before granting access; two records to keep linked. (b) simpler data; blocks staff without accounts and mixes HR data with login accounts.
6. **Changing later:** high. Merging or splitting tables is a data migration touching every module.
7. **Deferral:** needed by P1-D.

### B7. DR-20 Organization hierarchy
1. **Decision:** "Department tree plus one manager per employee, or matrix reporting?"
2. **Options:** (a) Tree plus single manager. (b) Matrix (several managers). (c) Flat.
3. **Recommended:** (a).
4. **Why:** approvals ("manager approves") and the `reports` scope need an unambiguous answer.
5. **Pros/cons:** (a) simple and clear; cannot model dotted-line reporting. (b) models real matrix organizations; ambiguous approvals and visibility. (c) simplest; no departments hierarchy at all.
6. **Changing later:** (a) to (b) is high (approvals, scope and queries change). Adding "secondary manager" later as an extra, non-authoritative field is low.
7. **Deferral:** needed by P1-D.

### B8. DR-24 Python version
1. **Decision:** "Which Python?"
2. **Options:** 3.12, 3.13, 3.14.
3. **Recommended:** 3.12.
4. **Why:** it is Ubuntu 24.04's system Python and Django 6.1's minimum; `uv` pins it per project without touching the machine's default Python 3.14.
5. **Pros/cons:** 3.12 widest server support, slightly older. 3.13/3.14 newer, but production packages and Ubuntu 24.04 packages are for 3.12.
6. **Changing later:** low early; moderate after servers are installed (runtime change plus a new release artifact per client).
7. **Deferral:** no, needed by P1-A.

### B9. DR-34 JavaScript tool pins (exact definition from the register)
| | |
|---|---|
| Question | Approve the verified pins? |
| Findings | npm `latest` TypeScript is 7.0.2, but typescript-eslint 8.75 requires `<6.1.0`, openapi-typescript 7.13 requires `^5`, and Expo SDK 58 pins `~6.0.3`; Expo SDK 58 pins React 19.3.0 (npm `latest` 19.3.1). |
| Options | (a) TypeScript ~6.0.3, React 19.3.0, Vite 8.4.x, Expo SDK 58, Node 24 (installed 24.15.0, no change), pnpm 9.15.4 (installed). (b) TypeScript 7 (rejected: breaks the lint toolchain). |
| Recommended | (a) |
| Technical | One TypeScript and one React version across web and mobile; generator choice (openapi-typescript vs @hey-api/openapi-ts vs orval) settled in spike S3. |
| Product | None. |
| Blocks | Yes, P1-A. |

Kiro's additions (not in the register):
- **Why (a):** the newest TypeScript is not supported by the lint tool and the type generator, and Expo itself pins 6.0. Using one TypeScript and one React everywhere avoids "duplicate React" errors that are painful to diagnose.
- **Pros:** consistent, matches Expo's tested set. **Cons:** TypeScript 7 features and speed are skipped for now.
- **Changing later:** moving to TypeScript 7 later is a tooling upgrade once the ecosystem catches up (low to moderate).
- **Deferral:** no, needed by P1-A. Note this approval is partly conditional: spikes S2 to S4 confirm the pins and any change comes back to you.

### B10. DR-40 Platform services vs business capabilities (exact definition from the register)
| | |
|---|---|
| Question | Approve the taxonomy in module-architecture.md section 0: platform services (modules, audit, files, notifications, approvals, jobs; always running, consumer-gated, no business function), core business capabilities (organization, people, accounts), optional modules, features? Approve `notifications.push` as a configurable feature? |
| Options | (a) As proposed. (b) Keep the earlier flat "core modules" list. (c) Make files/notifications/approvals optional modules the admin can switch (they would then block dependent modules). |
| Recommended | (a) |
| Technical | Enabling Leave never forces Requisitions or Finance; no upload without an enabled consuming module; a consumer gate (the fourth enforcement gate, after API, service and job) to build and test. (b) lets infrastructure force capabilities into sight. (c) breaks "disabling one module must not break others". |
| Product | Organizations see approvals/files/notification screens only when some module they enabled uses them. Push can be turned off per organization (privacy/third-party gateway). |
| Blocks | Yes, P1-B (manifest schema). |

Kiro's additions:
- **In plain words:** organization, people and accounts are always there (nobody can run an installation without them). Files, notifications, approvals and audit are behind-the-scenes machinery with no screens of their own. They work only on behalf of a module you enabled, so an organization using only Payroll never sees an "approvals" menu.
- **Pros:** your requirement "disable one module without breaking others" holds even for shared machinery. **Cons:** one more check to build and test.
- **Changing later:** high once business modules exist (manifest format and every module's declarations change). Cheap now.
- **Deferral:** needed by P1-B.

### B11. DR-42 Milestone approval gates (exact definition from the register)
| | |
|---|---|
| Question | Adopt strictly sequential milestones P1-A..P1-L with a G1 (written) or G2 (hands-on) PO gate each? |
| Options | (a) As in the plan. (b) Fewer gates (group milestones). (c) Allow parallel web/mobile after G. |
| Recommended | (a); the PO may waive G2 to G1 for specific milestones. |
| Technical | Predictable integration; slower wall-clock. |
| Product | More PO reviews, lower risk of rework. |
| Blocks | Yes, P1-A. |

Kiro's additions: **Why:** the previous plan allowed overlapping steps; you asked that Kiro never jump ahead. **Pros:** you see and approve each piece. **Cons:** twelve gates (G1 means reading a report and answering; G2 also means trying the result). **Changing later:** zero technical cost; you can regroup gates at any time. **Deferral:** needed by P1-A, because it defines how P1-A ends.

### B12. DR-36 First-administrator bootstrap
1. **Decision:** "How is the first organization and administrator created?"
2. **Options:** (a) CLI command run on the server. (b) Web setup wizard on first visit.
3. **Recommended:** (a).
4. **Why:** a first-visit wizard is an unauthenticated endpoint that can be hijacked by whoever reaches the site first.
5. **Pros/cons:** (a) secure and simple; requires command-line access, which the administrator has. (b) friendlier; riskier.
6. **Changing later:** low; a wizard can be added later on top of (a).
7. **Deferral:** can wait until P1-F.

## C. Dependency approval
> **Superseded for approval purposes by the finalized list in [phase-1-implementation-plan.md section 2.4](phase-1-implementation-plan.md) (revision 2).** This section is kept as the original analysis. Differences: type stubs, pre-commit, Expo required peers (expo-linking, expo-constants, react-native-screens, safe-area-context, @expo/metro-runtime, @expo/log-box), `@react-native/jest-preset`, `test-renderer`, jsdom, `@testing-library/dom`, `@eslint/js` and `eslint-plugin-react-hooks` are now listed; zod, factory_boy, freezegun, pyright, TanStack Router, a second axe wrapper and expo-camera are removed; i18n uses no library.
Source: Phase 1 plan section 2.4, reproduced completely below. "Proposed version" shows what the registries listed on 2026-12-10 and the constraint Kiro would use; final pins come from the P1-A spike. **Compatibility status:** *verified* = confirmed from package metadata or vendor docs for the proposed combination; *spike* = needs a hands-on test; *unverified* = metadata does not declare it and has not been tested. Nothing has been installed.

### C1. Backend runtime
| Package | Proposed version | Purpose | Type | Why necessary | Status |
|---|---|---|---|---|---|
| Django | 6.1.x (6.1.4 found) | Web framework, ORM, migrations, security middleware | Runtime | The chosen backend (DR-02) | Verified: needs Python >= 3.12, PostgreSQL 15+; DR-02 pending |
| djangorestframework | 3.18.x (3.18.3) | REST API layer | Runtime | API views, permissions, pagination | Verified: declares Django 5.2, 6.0, 6.1 |
| drf-spectacular | 0.30.x (0.30.0) | OpenAPI schema generation | Runtime | Contract for generated clients and contract test | **Spike S1**: declares Django only up to 6.0 |
| psycopg (3) | 3.3.x (3.3.10) | PostgreSQL driver | Runtime | Django's supported driver | Verified for Python 3.12. Open choice: `binary` (easy install) vs `c` (psycopg's documentation recommends source-built for production; needs a compiler and libpq headers); decide in P1-A/P1-K |
| argon2-cffi | 25.1.x | Argon2id password hashing | Runtime | Chosen password hasher | Verified for Python 3.12 |
| gunicorn | 27.0.x (27.0.1) | Production WSGI server | Runtime | Serves Django behind nginx | Verified: Python >= 3.10; no Django-specific constraint |

### C2. Backend development and tooling
| Package | Proposed version | Purpose | Type | Why necessary | Status |
|---|---|---|---|---|---|
| pytest | 9.2.x | Test runner | Dev | Standard runner | Verified for Python 3.12 |
| pytest-django | 4.14.x | Django integration for pytest | Dev | Database fixtures | Declares Django up to 6.0; works for 6.1 is **unverified** (spike S1) |
| factory_boy | 3.3.x (3.3.3) | Test data factories | Dev | Convenient fixtures | Declares Django up to 5.1; **unverified on 6.1**. **Suggest removing** (see C6) |
| freezegun | 1.5.x | Freeze time in tests | Dev | Time-dependent tests (sessions, throttling, expiry) | Verified for Python; no Django coupling. Optional (see C6) |
| ruff | 0.17.x | Lint and format | Dev | One fast tool for both | Verified (Python-only) |
| mypy | 2.4.x | Type checking | Dev | Catch type errors | Verified; needs the stubs below to be useful |
| pyright | 1.1.x | Alternative type checker | Dev | "mypy or pyright" in the plan | **Suggest choosing one**: mypy (see C6) |
| django-stubs *(not in the plan list)* | 6.1.x (6.1.3) | Type information for Django | Dev | Without it mypy cannot check Django code | Verified: declares Django 5.2, 6.0, 6.1 |
| djangorestframework-stubs *(not in the plan list)* | 3.18.x (3.18.2) | Type information for DRF | Dev | Same | Verified for Python 3.12; Django not declared |
| import-linter | 2.17 | Enforces module boundaries | Dev | Core to the modular-monolith rule | Verified (Python >= 3.11) |
| bandit | 1.9.x | Python security static analysis | Dev | Part of security testing strategy | Verified |
| pip-audit | 2.10.x | Known-vulnerability check of Python deps | Dev | Release gate | Verified |
| pre-commit *(implied by the plan's "pre-commit")* | 4.7.x | Runs checks before commits | Dev | Secret scan and lint hooks | Verified (Python >= 3.11) |

### C3. Web
| Package | Proposed version | Purpose | Type | Why necessary | Status |
|---|---|---|---|---|---|
| react, react-dom | **19.3.0** exact | UI library | Runtime | The web app | Verified: pinned by Expo SDK 58 so web and mobile match |
| TypeScript | ~6.0.3 | Language | Dev | Type safety | Verified (7.x excluded) |
| Vite | 8.4.x | Dev server and build | Dev | Builds static assets | Verified: Node ^20.19 or >=22.12 |
| @vitejs/plugin-react | 6.3.x | React support in Vite | Dev | Required to build React | Verified: peer `vite ^8` |
| Router: React Router or TanStack Router | React Router 8.5.x | Page navigation | Runtime | Needed by any multi-page SPA | Verified for React Router (needs Node >= 22.22, React >= 19.2.7). TanStack Router not checked. **Suggest picking React Router now** to remove a choice |
| @tanstack/react-query | 5.108.x | Server-state fetching and caching | Runtime | Standard data layer for API-driven screens | Verified: React 18 or 19 |
| react-hook-form | 7.93.x | Form handling | Runtime | Many admin forms | Verified: React up to 19 |
| zod | 4.6.x | Schema validation | Runtime | Client-side validation | Verified, but **suggest removing for Phase 1** (see C6) |
| Vitest | 5.1.x | Unit/component test runner | Dev | Test runner for Vite | Verified: supports Vite 8 |
| @testing-library/react | 16.3.x | Component testing | Dev | Standard | Verified: React 18 or 19 |
| msw | 3.0.x | Mock API in tests | Dev | Contract-based component tests | Verified: TypeScript >= 5.9 |
| @playwright/test | 1.65.x | Browser end-to-end tests | Dev | Critical journeys | Verified; downloads browser binaries (large) |
| axe ("axe" in the plan) | `@axe-core/playwright` 4.14.x | Accessibility checks | Dev | Accessibility baseline | Verified. Plan says only "axe"; this brief proposes the Playwright variant only |
| ESLint | 10.16.x | Lint | Dev | Code quality | Verified with typescript-eslint 8.75 |
| typescript-eslint | 8.75.x | TypeScript lint rules | Dev | Needed for typed lint | Verified: TypeScript `<6.1.0`, ESLint 8.57 to 10 |
| Prettier | 3.10.x | Formatting | Dev | Consistent style | Verified |
| Not on the plan list but needed: `@types/react` (~19.3), a DOM test environment for Vitest (jsdom or happy-dom), an i18n library if not hand-rolled (for example i18next 27.x) | | | Dev/Runtime | The plan promises i18n scaffolding | **Unlisted.** Decide in P1-H; any addition will be requested separately |

### C4. Mobile
| Package | Proposed version | Purpose | Type | Why necessary | Status |
|---|---|---|---|---|---|
| expo | ~58.1.x (58.1.2) | Mobile framework (SDK 58) | Runtime | Chosen stack (ADR-003) | Verified: Node ^22.13 / ^24.3 / ^26 |
| react-native | 0.88.2 | Native UI runtime | Runtime | Part of SDK 58 | Verified: needs React ^19.3.0 |
| expo-router | ~58.0.35 | Navigation | Runtime | File-based screens | Verified. It declares many peer packages (see below) |
| expo-secure-store | ~58.0.4 | Keychain/Keystore token storage | Runtime | Security requirement for tokens | Verified (SDK 58 bundled set) |
| react-native-safe-area-context | ~5.11.1 | Safe-area layout | Runtime | Peer of expo-router; layout on notched phones | Verified (SDK 58 bundled set) |
| jest-expo | ~58.0.16 | Jest preset for Expo | Dev | Mobile unit tests | Verified: Jest 29 or 30 |
| @testing-library/react-native | 14.1.x | Component tests | Dev | Standard | Verified; also declares a `test-renderer` peer (unlisted companion) |
| E2E tool: Maestro **or** Detox | decided in P1-I | Emulator/simulator smoke flows | Dev | Required E2E on both platforms | **Spike.** Maestro is a command-line tool (not an npm package); Kiro believes it needs a Java runtime, and none is on PATH (Android Studio bundles one). To verify |
| Not on the plan list but pulled in by expo-router's declared peers | react-native-screens, react-native-reanimated, react-native-worklets, react-native-gesture-handler, @react-native-masked-view/masked-view, expo-linking, expo-constants and others (installed with `expo install`) | | Runtime | Needed for navigation to work | **Unlisted companions.** They arrive with the approved packages; the P1-A spike will produce the exact installed list for your review |
| expo-camera | 58.0.x | QR scanning | Runtime | Only if QR server entry is approved | **Suggest not including in Phase 1** (A4 question 3) |
| expo-linking | 58.0.x | Opens the app from an invite link | Runtime | Only if invite links are approved | Verified; likely already a peer of expo-router |

### C5. Shared and tooling
| Tool | Proposed version | Purpose | Type | Why necessary | Status |
|---|---|---|---|---|---|
| OpenAPI to TypeScript generator | chosen in spike S3: openapi-typescript 7.13 (declares TypeScript `^5.x` only), @hey-api/openapi-ts 0.99 (declares >=5.5.3 or >=6.0.0; Node >= 22.18), or orval 8.52 | Generates API types/client from the OpenAPI schema | Dev (generated code is committed) | Prevents web/mobile/server contract drift | **Spike S3.** Kiro suggests trying @hey-api/openapi-ts first because its declared range includes TypeScript 6 |
| pnpm | 9.15.4 (installed) | Workspace package manager | Dev tool | Monorepo | Verified: Expo supports pnpm monorepos; Metro with the isolated layout is **spike S2** |
| uv | installed | Python environments and lockfile | Dev tool | Pins Python 3.12 without changing the machine default | Installed; verified |
| Secret scanner (gitleaks or equivalent) | to be chosen | Blocks committed secrets | Dev tool | Security rule "never commit secrets" | Not a PyPI/npm package (a standalone program); to be installed with your approval |

### C6. Unnecessary or optional dependencies: suggested removals
| Item | Suggestion | Reason | Cost of removing |
|---|---|---|---|
| zod | Remove for Phase 1 | The server is the authority on validation; react-hook-form's built-in rules cover required/length/format. Add later only if shared schemas prove useful. | Slightly less client-side checking |
| Choosing "mypy or pyright" | Pick **mypy** (with django-stubs) | One checker, one set of stubs; django-stubs declares Django 6.1 | None |
| factory_boy | Remove; use small helper functions in tests | Declares Django only to 5.1; extra learning surface; the seed command already needs its own generator | A bit more test setup code |
| freezegun | Optional | Handy for expiry/throttling tests but easy to replace with Django/`unittest.mock` time patches | More manual time patching |
| "Router: React Router or TanStack Router" | Pick **React Router** | Fewer choices; verified metadata | None |
| "axe" | Use `@axe-core/playwright` only | Avoid two axe wrappers | None |
| expo-camera / QR code | Leave out of Phase 1 | New dependency plus a camera permission and store-review question for a convenience feature | Users type the address or use an invite link |
| psycopg binary vs c | Decide once | See C1 | None |
| Playwright browser downloads | Keep, but note | Large downloads; needed for E2E | n/a |

## D. ADR-009: Deployment decision (explained in practical terms)
Status: **PROPOSED.** The single-client, self-hosted, no-Docker, no-microservices model is your confirmed requirement; the operating details below are Kiro's recommendation. Kiro does not mark the ADR ACCEPTED. Sources: [ADR-009](../adr/ADR-009-deployment-model.md), [deployment-architecture.md](../architecture/deployment-architecture.md), operations guides (all unverified until P1-K).

**What gets installed on a client's server (Ubuntu 24.04 LTS)**
- nginx (web server and HTTPS), the OrgFlow web app (plain static files), the OrgFlow backend (Python 3.12 environment, started by systemd), a background-worker process (Phase 2 onward), PostgreSQL 18, certbot for free HTTPS certificates, and directories for uploaded files and backups.
- Not installed: Docker, Redis, Celery, Node.js, Kubernetes. Mobile apps live on phones and come from the app stores.
- The client needs a server, a domain name pointing to it, and ports 80/443 open. Secrets (database passwords, secret key) are created by the client's administrator on the server and are never sent to us.

**How updates are delivered.** Each release is a single compressed file plus a checksum (proposed, DR-22). The administrator (or we, if agreed) copies it to the server, verifies the checksum, and runs the upgrade script. Each release is unpacked in its own folder; a `current` link points to the active one. Release notes state supported PostgreSQL version, new settings, database changes and the minimum mobile app version.

**How database migrations work.** The upgrade script takes a backup first, then applies the new release's schema changes using a separate, more privileged database user that is used only for upgrades. Changes follow a "two-step" rule so the previous release can still run against the new schema: add first, remove old things only in a later release. This is what makes rollback safe.

**How backups and restoration work.** Nightly database dump plus a copy of uploaded files, encrypted and copied **off** the server (a backup on the same machine does not count). Proposed retention: 14 daily, 8 weekly, 6 monthly. Restoration: prepare a server, restore the dump and files, restore the settings file, start the services and run the verification script. A restore drill is done at install time and quarterly. Who provides off-site storage and keeps the encryption keys is open (DR-28).

**How rollback works.** If the upgrade fails: stop, switch the `current` link back to the previous release and restart. If the new release already changed the database in a non-compatible way, restore the pre-upgrade backup (data entered after the upgrade started is lost). Rollback is rehearsed in P1-K.

**What maintenance the client needs.** Daily and weekly: confirm backups and off-site copies ran, glance at disk space and failed services. Monthly: install operating-system security updates and reboot if required; check certificate renewal. Quarterly: do a restore drill, review user accounts. Yearly: plan PostgreSQL or OS upgrades. Day to day: deactivate leavers promptly (this cuts their access immediately).

**What stays with us (the product team), as proposed**
- Building and publishing releases, release notes, and migration compatibility.
- Keeping the install, upgrade, backup and restore guides correct and rehearsed.
- Security fixes for the application and its dependencies, and telling clients when to upgrade.
- Publishing and updating the mobile apps (if the shared-app model is chosen) and keeping them compatible with supported server versions.
- Support, **if** you decide to offer it: who actually runs installs and upgrades on client servers (our staff with temporary access, or the client's administrator following our guide) is a business and liability decision not currently in the register. See E.2 item 5.

**Recommendation:** proceed with this model; P1-K proves it on a clean Ubuntu 24.04 server before you rely on it. **Alternatives considered:** shared SaaS (excluded by you), Docker (excluded by you), vendor-managed hosting (not requested).
**Cost of changing later:** the install structure itself (systemd, nginx, release folders) is easy to adjust; the deployment *model* is your confirmed requirement.

## E. Architecture and future migration risks

### E.1 Risks and practical recommendations
| Area | Risk | Recommendation |
|---|---|---|
| **Unnecessary complexity** | The module framework (kinds, four gates, route-declaration checks) is built before any business module exists, so it could grow beyond what is needed. | Build it only against the three dummy modules in P1-B and keep manifests metadata-only for unbuilt modules (already in the plan). Review the framework at the P1-G gate and cut anything unused. |
| | Two authentication paths plus custom token code. | Keep them behind one `SessionService`; follow the mandatory tests (3a.9); independent review in P1-L. Do not add features (device lists, MFA) in Phase 1. |
| | P1-F is the largest milestone. | Two sub-gates are already planned. If F.1 slips, ask the PO to descope the effective-access preview first, not the tests. |
| **Security** | The `Administrator` role is described as having all permissions, including future sensitive ones (payroll, private HR data). | See E.2 item 1: decide whether administrators should see payroll by default. |
| | Public `/system/info` and deep-link invites could help phishing or reveal organization names. | Minimal fields; confirmation screen; default not to expose the organization name until you decide (A4). |
| | A temporary password shown to an administrator is a weak point. | One-time display, forced change at first login, audit entry; email link only when SMTP exists. |
| | Third-party push gateways see device tokens. | Minimal payloads; `notifications.push` can be turned off per organization (DR-40). |
| | Install-time secrets handled by administrators. | Never in chat or repo; env file permissions checked by the verify script. |
| **Difficult database migrations** | Custom user model, employee/user link, login identifier and the singleton organization are hard to change after data exists. | They are all decided before the milestone that creates them (A2, B6, B5). Do not start P1-D/E until answered. |
| | Scope model (DR-10) shapes every module's queries. | Settle with real example roles before P1-F; resolver is one code path used everywhere. |
| | Django 6.1 to 6.2 LTS upgrade lands during early phases; Procrastinate tables are created in the application database. | Expand/contract rule; upgrade 6.2 at a phase boundary; run the Phase 2 queue spike before adopting. |
| | Audit and login tables grow indefinitely. | Indexes planned; time partitioning is an option later (DR-35 retention policy needed before Phase 2). |
| **Tight coupling between optional modules** | Optional modules may reference `people.Employee` by foreign key (allowed exception). A change to Employee affects all. | Treat the Employee model as a frozen core contract; change it only through an ADR. |
| | The Reports hub and "Department reports" (RPT-10) could pull data from many modules. | Keep reports inside each owning module; the department report must call module interfaces, never read other modules' tables. |
| | Shared scope resolver is a central dependency. | Intentional; heavily tested; no module reimplements scope logic. |
| **Difficult maintenance for a small team** | Expo SDKs arrive about every four months; Django feature releases about every eight months; two languages (Python, TypeScript); iOS and Android store rules. | Pin versions; upgrade at phase boundaries; do not take canary builds; budget time per SDK upgrade. |
| | Every client server is a separate installation. | One release artifact, one verified script set, a checklist script; fewer variations (single OS target). |
| | Documentation volume (about 44 files) can drift from reality. | Update docs in the same change as code; milestone reports must list doc updates. |
| **Unnecessary external services** | Expo Push Service, EAS Build (optional), Apple and Google, SMTP, Let's Encrypt, PyPI/npm/apt repositories during builds, source hosting and CI (DR-23). | Keep push optional; build locally first (DR-08); ship the release with its dependencies bundled so client servers need not reach PyPI; no error-tracking or analytics service in the baseline. |

### E.2 Inconsistencies and open concerns found while preparing this brief
These are issues in the current documents or plan. **None was changed**; they are listed for your decision. None contradicts a confirmed requirement.
1. **(Resolved in revision 2, awaiting your approval as DR-10f.)** Original concern: authorization-model.md section 6 and example 6 say the `Administrator` system role holds *every* permission, including those of modules added later, and that the sensitive-organization-scope permission is held by default only by Administrators. Combined, an installation administrator would automatically gain payroll and private HR data. Your constraint says sensitive administrative operations must be auditable and security must not be sacrificed; separation of duties may be wanted. **Question for you:** should payroll and private-HR permissions be excluded from the Administrator by default and granted explicitly through a separate role? Kiro recommends yes, but this changes DR-10's text, so it needs your decision (it can be added as a new sub-item).
2. **(Resolved in revision 2.)** Original concern, dependency list gaps. The plan's list (section 2.4) omits packages the work will need: type stubs for mypy, `pre-commit`, an i18n library, a DOM test environment, expo-router's peer packages, `test-renderer` for the React Native testing library. Section C lists them. The plan says "Anything not listed requires a separate request", so these need your approval or removal of the features that require them.
3. **Compatibility is not fully proven.** drf-spectacular and pytest-django do not declare Django 6.1; factory_boy declares up to 5.1; Metro with pnpm and the OpenAPI generator under TypeScript 6 are untested. All are covered by P1-A spikes, but approving DR-02 and DR-34 is therefore *conditional* on the spikes.
4. **DR-06 versus P1-B.** The plan builds `/system/info` in P1-B but the decision that controls whether the organization name is public (part of DR-06) is only needed by P1-I. Kiro's default is "not public" until you answer.
5. **(Proposed as DR-43 in revision 2.)** Original concern, missing decision: who operates client servers. The register does not say whether we or the client's administrator runs installs and upgrades, which affects access arrangements, support and liability. Suggested as a new register item (for example DR-43) if you agree. Kiro has not added it.
6. **Minor consistency notes.** Register Part B lists DR-41 (refresh grace window) among items awaiting approval; it is not a Phase 1 blocker, and its default is "no grace window". The ADR index "open decision" column does not yet list DR-40 to DR-42. Both are cosmetic.
7. **(Resolved in revision 2.)** Original concern, plan wording. The plan said "four gates" (API, service, job, consumer) while ADR-008 calls the consumer gate "an additional enforcement gate". Same thing, different wording.

### E.3 Is the Phase 1 plan ready for approval?
**Structurally yes**: twelve sequential milestones, each with scope, dependencies, deliverables, tests, security items, commands, exit criteria and a gate. **It cannot be approved as-is without your answers** to the section A questions and the P1-A decisions in section 0. Kiro recommends you approve the plan after deciding: (i) the P1-A decisions (DR-24, 02, 01, 34, 42), (ii) the dependency list with the removals in C6 or your changes, and (iii) the Administrator question in E.2 item 1. Later decisions can be answered at the gate that needs them. Kiro will not start P1-A until you say so in writing.

## F. Confirmed requirements, assumptions, open questions
### F.1 Confirmed by you (register Part A; not to be reopened without a genuine contradiction or technical problem)
| ID | Requirement |
|---|---|
| C-01 | One independent, single-client, self-hosted installation per client (own application, PostgreSQL database, configuration, users, files, backups). |
| C-02 | No multi-tenancy, no `tenant_id`, no tenant switching/provisioning, no SaaS subscriptions in the initial product. |
| C-03 | No Docker. No microservices. Ubuntu VPS/server, nginx, systemd, PostgreSQL, manual administration. |
| C-04 | Modular monolith with clear module boundaries and defined interfaces. |
| C-05 | Organizations control which business modules and configurable features are available. |
| C-06 | Module activation and user permissions are separate checks; both must pass. |
| C-07 | Disabled modules/features are inaccessible by API, direct URL and background jobs; disabling one module must not break unrelated ones. |
| C-08 | Payroll works independently of Attendance and supports Attendance-module input, Excel import, CSV import and manual entry. |
| C-09 | Department and branch access and all security are enforced by the backend. |
| C-10 | Sensitive administrative operations are auditable. |
| C-11 | Web, Android and iOS are first-class clients over one REST API. |
| C-12 | No invented requirements; avoid unnecessary features and infrastructure; security and isolation are not traded for speed. |
| C-13 | Multiple roles per user; scopes own, reports, department, branch, organization. |
| C-14 | Documentation only until you approve; no commit or push without permission. |
Technologies in your original prompt (Next.js, Celery, Redis, etc.) were **candidates**, not confirmed requirements, so recommending alternatives does not reopen anything confirmed.

### F.2 Interpretations Kiro made of your requirements (confirm or correct)
- Core business capabilities (organization, people, accounts) and platform services are not switchable by the Organization Manager, while optional modules and configurable features are (DR-40). Your brief speaks of enabling modules "and individual features where applicable"; this is how Kiro read it.
- "Organization Manager" is a role with permissions, not a special code path.
- "Basic user access history" means login history plus the audit log (DR-30).
- Mobile is first-class in every phase, but Phase 1 mobile is login plus a read-only directory (DR-29).

### F.3 Working assumptions (register Part G; replace when you decide)
A-01 Ubuntu 24.04, nginx, systemd, PostgreSQL 18. A-02 Python 3.12, React SPA, TypeScript ~6.0.3, React 19.3.0, Expo SDK 58. A-03 Scope model per DR-10 and employee/user separation. A-04 `403 MODULE_DISABLED`. A-05 One currency, one timezone, English first. A-06 About 500 employees per installation. A-07 No other module requires Attendance. A-08 No Redis, no Celery. A-09 No additional work assignments in Phase 1. A-10 Taxonomy per DR-40.

### F.4 Open questions not blocking Phase 1
DR-19 legal/compliance, DR-23 repository hosting and CI, DR-25 team size, DR-26 scale, DR-27 attendance details, DR-28 backup storage owner, DR-29 mobile feature scope, DR-31 advances and payroll, DR-32 unpaid leave and payroll, DR-33 phase order, DR-35 data retention. Items awaiting plain approval but not blocking: DR-03, 04, 07, 08, 13, 14, 15, 16, 17, 22, 30, 37, 38, 39, 41.

## G. Answer sheet (copy, fill in, send back)
| ID | Answer (APPROVE / APPROVE WITH CHANGE / REJECT / your facts) | Notes |
|---|---|---|
| DR-24 Python 3.12 | | |
| DR-02 Django 6.1 then 6.2 LTS (fallback 5.2 LTS) | | |
| DR-01 Vite React SPA | | |
| DR-34 pins (TypeScript ~6.0.3, React 19.3.0, ...) | | |
| DR-42 milestone gates | | |
| DR-40 taxonomy and `notifications.push` | | |
| DR-09 `403 MODULE_DISABLED` | | |
| DR-12 country, currency, timezone, languages, working week | | |
| DR-20 hierarchy | | |
| DR-21 additional assignments / branch semantics | | |
| DR-11 employee and user | | |
| DR-05 authentication scheme | | |
| DR-18 login identifier, SMTP, reset | | |
| DR-10a union | | |
| DR-10b descendants by default | | |
| DR-10c targets on role assignment | | |
| DR-10d organization-scope-only administration | | |
| DR-10e transitive reports | | |
| DR-10f f1 Administrator baseline (authorization-model 6a.2) | | |
| DR-10f f2 who may grant sensitive permissions | | |
| DR-10f f3 one-person installations | | |
| Xcode: select full Xcode before P1-A, or conditional P1-A exit with hard stop before P1-I | | |
| Plan section 2.4 finalized dependency list | | |
| DR-36 CLI bootstrap | | |
| DR-06 mobile model, account ownership, QR, org name public? | | |
| ADR-009 (you set the status) | | |
| DR-43 (proposed entry): add it to the register? (no recommendation on the business model) | | |
