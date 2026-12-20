# Decision Register

Last reviewed: 2026-12-10 (Phase 0 final review; revision 2 after the PO's review of the decision brief: DR-10f added, DR-43 proposed). **Product Owner (PO) approvals are recorded only in Part H** (first recorded 2026-12-10). Every item not listed in Part H is still open, and recommendations are not decisions.
Only the PO moves an item to APPROVED/DECIDED, and only the PO moves an ADR to ACCEPTED. When the PO answers, record the answer, date and source here.

Document layout:
- Part A: confirmed requirements (not decisions; they only change by PO instruction).
- Part B: recommended decisions awaiting PO approval.
- Part C: decisions that need additional PO input (facts or choices only the PO can supply).
- Part D: decisions that can safely be deferred, with the milestone or phase by which they are needed.
- Part E: full entries for every unresolved **Phase 1 blocker**.
- Part F: entries for the remaining items.
- Part G: working assumptions.

## Part A. Confirmed requirements (PO master prompt, 2026-12-10, and review prompt)
| ID | Requirement |
|---|---|
| C-01 | Each client organization has an independent single-client, self-hosted installation (own application, PostgreSQL database, configuration, users, files, backups). |
| C-02 | No multi-tenancy, no `tenant_id`, no tenant switching/provisioning, no SaaS subscriptions in the initial product. SaaS is documentation-only. |
| C-03 | No Docker. No microservices. Deployment: Ubuntu VPS/server, nginx, systemd, PostgreSQL, manual administration. |
| C-04 | Modular monolith with clear module boundaries and well-defined interfaces. |
| C-05 | Organizations control which business modules and individual configurable features are available. |
| C-06 | Module activation and user permissions are separate; both must pass. |
| C-07 | Disabled modules/features are inaccessible through APIs, direct URLs and background jobs; disabling one module must not break unrelated modules. |
| C-08 | Payroll functions independently of Attendance and supports Attendance-module input, Excel import, CSV import and manual entry. |
| C-09 | Department and branch access are enforced by the backend. Security is enforced on the backend. |
| C-10 | Sensitive administrative operations are auditable. |
| C-11 | Web, Android and iOS are first-class clients over one REST API (long-term product direction). **Phase 1 delivery: web and Android only; iOS is deferred beyond Phase 1, not removed** (Part H, 2026-12-10 P1-A G1 entry). |
| C-12 | Do not invent business requirements; avoid unnecessary features and infrastructure. Security and data isolation are not traded for speed. |
| C-13 | Multiple roles per user; scopes include own, reports, department, branch, organization (from the review prompt). |
| C-14 | Phase 0 and the review are documentation only; Phase 1 starts only on PO approval; no commit or push without PO permission. |

## Part B. Recommended decisions awaiting PO approval
(The PO can approve these as a batch by replying "approve Part B except ..." or item by item.)
| ID | Topic | Recommendation | Blocks Phase 1? (milestone) |
|---|---|---|---|
| DR-01 | **APPROVED (PO, 2026-12-10)** Web framework | React + TypeScript SPA with Vite, static files on nginx (Next.js static export is the fallback) | Yes (P1-A) |
| DR-02 | **APPROVED (PO, 2026-12-10)** Django line | Django 6.1 then 6.2 LTS; fallback 5.2 LTS if drf-spectacular fails on 6.1 | Yes (P1-A) |
| DR-24 | **APPROVED (PO, 2026-12-10)** Python version | 3.12 (pinned via uv; machine default 3.14 untouched) | Yes (P1-A) |
| DR-34 | **APPROVED (PO, 2026-12-10)** JavaScript pins | TypeScript ~6.0.3 (**not 7**), React 19.3.0, Vite 8.4.x, Expo SDK 58, Node 24, pnpm 9.15.4 | Yes (P1-A) |
| DR-42 | **APPROVED (PO, 2026-12-10)** Milestone approval gates | Strictly sequential milestones with G1/G2 gates (Phase 1 plan section 3) | Yes (P1-A) |
| DR-40 | Module taxonomy. **DR-40a (taxonomy) and DR-40b (`notifications.push`) both APPROVED 2026-12-10** | Platform services (consumer-gated) vs core business capabilities vs optional modules; `notifications.push` configurable | Decided |
| DR-09 | **APPROVED (PO, 2026-12-10)** Disabled-module response | `403 MODULE_DISABLED` / `FEATURE_DISABLED` | Decided |
| DR-20 | **APPROVED (PO, 2026-12-12, recommendation)** Hierarchy model | Department tree plus one reporting manager per employee | Yes (P1-D) |
| DR-11 | **APPROVED (PO, 2026-12-12, recommendation)** Employee vs user | Separate records; user optionally linked one-to-one | Yes (P1-D) |
| DR-05 | **APPROVED (PO, 2026-12-12, recommendation)** Authentication scheme | Session cookie (web), opaque rotating tokens (mobile) | Yes (P1-E) |
| DR-10 | **APPROVED (PO, 2026-12-12, recommendation)** Permission and scope model | Sub-items a to f (Part E); f = revised Administrator design | Yes (P1-F) |
| DR-36 | **APPROVED (PO, 2026-12-12, recommendation)** First-administrator bootstrap | CLI command on the server | Yes (P1-F) |
| DR-03 | Background jobs | PostgreSQL-backed queue behind `JobQueue`, after a spike | No (before Phase 2) |
| DR-04 | Redis | Not in baseline | No |
| DR-07 | Push delivery | Expo Push Service with minimal payloads, if DR-06 is a shared app | No (before Phase 2) |
| DR-08 | Mobile build pipeline | Local builds first, EAS later | No |
| DR-13 | Server OS | Ubuntu 24.04 LTS primary; 26.04 after validation | No (P1-K assumes 24.04) |
| DR-14 | Reverse proxy | nginx | No |
| DR-15 | File storage | Local disk behind `FileStorage`, nginx internal redirect | No (before Phase 2) |
| DR-16 | Messaging transport | Push plus polling/SSE | No (before Phase 7) |
| DR-17 | PDF engine | Spike with payslip | No (before Phase 3) |
| DR-22 | Release distribution | Tarball per release | No (needed in P1-K design) |
| DR-30 | "Basic user access history" | Login history plus audit | No |
| DR-37 | Payroll source precedence | manual > import > Attendance module, always visible | No (Phase 3) |
| DR-38 | Over-budget expenses | Warn and flag | No (Phase 5) |
| DR-39 | Field-level encryption | Disk encryption and masking first | No |
| DR-41 | Refresh-token grace window | None (strict reuse detection) | No (revisit with field data) |

## Part C. Decisions requiring additional PO input
| ID | Question for the PO | Blocks Phase 1? (milestone) |
|---|---|---|
| DR-12 | **APPROVED (PO, 2026-12-12, recommendation)** Country/countries, base currency, default timezone, UI languages (English only or others such as Bangla), working week | Yes (P1-D) |
| DR-18 | **APPROVED (PO, 2026-12-12, recommendation)** Login identifier (email or username), whether clients have SMTP, whether self-service reset is wanted | Yes (P1-E) |
| DR-21 | **APPROVED (PO, 2026-12-12, recommendation)** Do employees work in more than one department or branch? Real cases? | Yes (P1-D) |
| DR-06 | **APPROVED (PO, 2026-12-12, recommendation)** Mobile distribution (shared store app with server URL vs per-client branded apps), who owns Apple/Google developer accounts, whether the organization display name may be public on `/system/info` (Apple developer account ownership is deferred with iOS) | Yes (P1-I, Android; the server-connection design) |
| DR-19 | Applicable labor, payroll, tax, data-protection and invoicing rules per market | No (before Phase 3/6) |
| DR-23 | Where the repository is hosted, CI runners (a macOS runner is needed only when iOS is scheduled, not in Phase 1) | No (P1-J) |
| DR-25 | Team size and skills | No |
| DR-26 | Scale targets (assumed 500 employees, 200 concurrent users) | No |
| DR-27 | Attendance details: GPS, selfie, geofence, offline, web check-in | No (Phase 2) |
| DR-28 | Who provides off-server backup storage and key custody | No (P1-K) |
| DR-43 | **Proposed entry:** responsibility for client-server installation, upgrades, maintenance and support (Part F) | No (not for P1-A; needed before P1-K documentation is final and before any client go-live) |
| DR-29 | Which features must exist on mobile | No |
| DR-31 | Are advances recovered through payroll? | No |
| DR-32 | Does unpaid leave reduce salary automatically? | No (Phase 3) |
| DR-33 | Confirm phase order | No |
| DR-35 | Data retention and deletion/anonymization policy | No (before Phase 2) |

## Part D. Deferrable decisions and when they are needed
| Needed by | Items |
|---|---|
| P1-J / P1-K | DR-23, DR-28, DR-22, DR-13/14 confirmation, DR-43 |
| Before Phase 2 starts | DR-03, DR-04, DR-07, DR-08, DR-15, DR-27, DR-35 |
| Before Phase 3 | DR-17, DR-19, DR-32, DR-37, DR-39 |
| Later phases | DR-16 (Phase 7), DR-38 (Phase 5), DR-31, DR-29, DR-30 (cosmetic), DR-33 |

## Part E. Phase 1 blockers: full entries
Format: question, options, recommended option, technical consequences, product consequences, blocks implementation.

### DR-01 Web framework
**Status: APPROVED by the PO on 2026-12-10 (see Part H).**

| | |
|---|---|
| Question | Which web framework and delivery model? |
| Options | (a) React + Vite SPA, static files via nginx. (b) Next.js static export. (c) Next.js server mode. |
| Recommended | (a) |
| Technical | (a): no Node process on client servers; one authorization authority (Django); simplest upgrades; no SSR. (b): same deployment, unused Next features, heavier toolchain. (c): Node service per client, second server-side layer where authorization could diverge. |
| Product | No user-visible difference for an authenticated internal app. Internal pages are not indexed anyway. |
| Blocks | Yes, P1-A (web scaffold). |

### DR-02 Django version line
**Status: APPROVED by the PO on 2026-12-10 (see Part H).**

| | |
|---|---|
| Question | Which Django line? |
| Options | (a) 6.1 now, move to 6.2 LTS (April 2027). (b) 5.2 LTS (extended support to April 2028). (c) Wait for 6.2 LTS. |
| Recommended | (a), with (b) as the fallback if spike S1 shows drf-spectacular unsupported on 6.1 |
| Technical | (a): one planned minor upgrade in Phase 1-2; Python >= 3.12; PostgreSQL >= 15. (b): no upgrade soon, but a larger jump later and older features. (c): delays start. |
| Product | None directly; affects maintenance cost and security-support dates. |
| Blocks | Yes, P1-A. |

### DR-24 Python version
**Status: APPROVED by the PO on 2026-12-10 (see Part H).**

| | |
|---|---|
| Question | Which Python? |
| Options | 3.12, 3.13, 3.14 |
| Recommended | 3.12 |
| Technical | Matches Ubuntu 24.04 system Python and Django 6.1 minimum; uv manages it without changing the machine default (3.14). |
| Product | None. |
| Blocks | Yes, P1-A (pin). |

### DR-34 JavaScript tool pins
**Status: APPROVED by the PO on 2026-12-10 (see Part H).**

| | |
|---|---|
| Question | Approve the verified pins? |
| Findings | npm `latest` TypeScript is 7.0.2, but typescript-eslint 8.75 requires `<6.1.0`, openapi-typescript 7.13 requires `^5`, and Expo SDK 58 pins `~6.0.3`; Expo SDK 58 pins React 19.3.0 (npm `latest` 19.3.1). |
| Options | (a) TypeScript ~6.0.3, React 19.3.0, Vite 8.4.x, Expo SDK 58, Node 24 (installed 24.15.0, no change), pnpm 9.15.4 (installed). (b) TypeScript 7 (rejected: breaks the lint toolchain). |
| Recommended | (a) |
| Technical | One TypeScript and one React version across web and mobile; generator choice (openapi-typescript vs @hey-api/openapi-ts vs orval) settled in spike S3. |
| Product | None. |
| Blocks | Yes, P1-A. |

### DR-42 Milestone approval gates
**Status: APPROVED by the PO on 2026-12-10 (see Part H).**

| | |
|---|---|
| Question | Adopt strictly sequential milestones P1-A..P1-L with a G1 (written) or G2 (hands-on) PO gate each? |
| Options | (a) As in the plan. (b) Fewer gates (group milestones). (c) Allow parallel web/mobile after G. |
| Recommended | (a); the PO may waive G2 to G1 for specific milestones. |
| Technical | Predictable integration; slower wall-clock. |
| Product | More PO reviews, lower risk of rework. |
| Blocks | Yes, P1-A. |

### DR-40 Platform services vs business capabilities
**Status (2026-12-10): APPROVED by the PO, recorded as two parts. DR-40a (the four-category taxonomy, the four design rules and the four enforcement gates: API, service, job, consumer) with two wording clarifications: platform services are always available as infrastructure, their execution and processing depend on enabled consumers, and they provide no independent business workflows; `notifications.push` is a feature whose configuration policy is governed separately by DR-40b. DR-40b (`notifications.push` configurable, default on) is unchanged. See Part H.**

| | |
|---|---|
| Question | Approve the taxonomy in module-architecture.md section 0: platform services (modules, audit, files, notifications, approvals, jobs; always running, consumer-gated, no business function), core business capabilities (organization, people, accounts), optional modules, features? Approve `notifications.push` as a configurable feature? |
| Options | (a) As proposed. (b) Keep the earlier flat "core modules" list. (c) Make files/notifications/approvals optional modules the admin can switch (they would then block dependent modules). |
| Recommended | (a) |
| Technical | Enabling Leave never forces Requisitions or Finance; no upload without an enabled consuming module; a consumer gate (the fourth enforcement gate, after API, service and job) to build and test. (b) lets infrastructure force capabilities into sight. (c) breaks "disabling one module must not break others". |
| Product | Organizations see approvals/files/notification screens only when some module they enabled uses them. Push can be turned off per organization (privacy/third-party gateway). |
| Blocks | Yes, P1-B (manifest schema). |

### DR-09 Disabled-module response
**Status: APPROVED by the PO on 2026-12-10, option (a), with this check order: authentication first, then the module gate, then the feature gate, then the permission check (Part H).**

| | |
|---|---|
| Question | Status for requests to a disabled module/feature. |
| Options | (a) `403` with `MODULE_DISABLED`/`FEATURE_DISABLED`. (b) `404`. |
| Recommended | (a) |
| Technical | (a) is easier to debug and drives client messaging; (b) hides existence. Both are one switch. |
| Product | Users see "this feature is not enabled" rather than "not found". |
| Blocks | Low (P1-B); default (a) if unanswered. |

### DR-12 Locale, currency, timezone, language
| | |
|---|---|
| Question | Which country/countries; base currency; default timezone; UI languages; weekly off days? |
| Options | English only first, or additional languages (for example Bangla) from the start; one base currency per organization. |
| Recommended | Configurable organization settings; i18n scaffolding in Phase 1; English first unless the PO states otherwise. |
| Technical | Affects `OrganizationSettings`, string externalization, number/date formatting, fonts. Adding a language later is cheap if strings are externalized now; right-to-left would be costly. |
| Product | Determines what clients can read and what documents look like. |
| Blocks | Yes, P1-D. |

### DR-20 Hierarchy model
| | |
|---|---|
| Question | Department tree plus one manager per employee, or matrix reporting? |
| Options | (a) Tree + single manager. (b) Matrix (several managers). (c) Flat. |
| Recommended | (a) |
| Technical | (a) gives a simple transitive `reports` scope and unambiguous manager approver rule. (b) makes scope and approvals ambiguous. |
| Product | Organizations with dotted-line reporting cannot model it initially. |
| Blocks | Yes, P1-D. |

### DR-21 Branch/department semantics and additional work assignments
| | |
|---|---|
| Question | Do employees need to work in several departments or branches? Are branches independent of departments? |
| Options | (a) Branch and department independent; one primary each; no additional assignments in Phase 1 (design allows adding `EmployeeAssignment` later). (b) (a) plus `EmployeeAssignment` in Phase 1. (c) Branches contain departments. |
| Recommended | (a) unless the PO confirms real cases; (b) if shared/rotating staff exist. In every option, assignments never grant access (access comes from roles and access targets). |
| Technical | (b) adds one table, directory roster and headcount logic; no change to authorization. (c) couples two dimensions and complicates scope. |
| Product | Under (a), a visiting employee appears only under the primary department/branch. Regional managers needing several branches are handled by access targets, not assignments. |
| Blocks | Yes, P1-D (model shape). Data-model analysis: conceptual-data-model.md section 3a. |

### DR-11 Employee vs user
| | |
|---|---|
| Question | Is every employee a user? |
| Options | (a) Separate records, optional one-to-one link. (b) Every employee is a user. |
| Recommended | (a) |
| Technical | Payroll and HR can include people without logins (field workers); installation administrator may have no employee record. Scopes `own`/`reports` need the link. |
| Product | HR can create employees before granting system access. |
| Blocks | Yes, P1-D. |

### DR-05 Authentication scheme
| | |
|---|---|
| Question | Session cookie for web plus opaque rotating tokens for mobile (ADR-007) vs JWT everywhere vs OAuth2/OIDC. |
| Options | (a) as ADR-007 and security-architecture.md 3a. (b) JWT access + refresh. (c) OAuth2/OIDC provider. |
| Recommended | (a). No OAuth or external service is proposed. |
| Technical | (a) immediate revocation, no key management; two client paths sharing one `SessionService`. (b) delayed revocation unless a lookup is added anyway. (c) extra infrastructure per client. |
| Product | Deactivated users lose access at once on web and mobile; no federated login (future). |
| Blocks | Yes, P1-E. |

### DR-18 Login identifier, email availability, password reset
| | |
|---|---|
| Question | Email or username as login? Do clients have SMTP? Is self-service reset required? |
| Options | (a) Email as login, SMTP optional, administrator reset always available, self-service when SMTP exists. (b) Username, administrator reset only. (c) Email mandatory. |
| Recommended | (a) or (b) depending on the PO's answer about client email. Administrator-initiated reset is built in any case (3a.5). |
| Technical | Self-service needs SMTP configuration, token store, throttling and an email template; administrator reset needs none. |
| Product | Without self-service, forgotten passwords need an administrator. |
| Blocks | Yes, P1-E. |

### DR-10 Permission and scope model (sub-items)
Details and examples: [authorization-model.md](../architecture/authorization-model.md).
| Sub-item | Question | Options | Recommended | Technical consequence | Product consequence |
|---|---|---|---|---|---|
| 10a | How are scopes of multiple roles combined? | Union; intersection; deny rules | **Union**, no deny rules | Order-independent, simple resolver; cannot express "everything except X" | Giving a user another role can only add access; revoking requires removing the role |
| 10b | Does an implicit department range include sub-departments? | Yes; no | **Yes** | One recursive department query; can be turned off per target | Department heads see sub-teams by default |
| 10c | Where do additional department/branch ranges attach? | To the role assignment; to the user | **Role assignment** | Extra table `RoleAssignmentTarget`; no access bleed between roles | Admin picks a target per assigned role (more precise, slightly more clicks) |
| 10d | Who administers roles in Phase 1? | Organization scope only; delegated by department | **Organization scope only** | No coverage comparison logic needed; simple escalation rules | Only administrators manage roles and assignments initially |
| 10e | Is `reports` transitive? | Direct only; transitive | **Transitive** | Recursive manager query with cycle protection | Managers cover their whole subtree |
| 10f | **Revised design (revision 2).** Does the built-in Administrator hold only installation-management permissions, with business-data and sensitive permissions (payroll, private HR) only through explicitly assigned roles, and new permissions never auto-granted? Full specification: authorization-model.md section 6a | (A) As proposed (explicit baseline allowlist). (B) Administrator holds all permissions (the earlier text, withdrawn). (C) Administrator holds no directory permissions either | **(A)** | Permissions get `category` and `sensitive` attributes; Administrator seeded from a versioned allowlist; upgrade never changes grants; sensitive grants audited at security severity; no self-assignment; extra tests 12 and 16 to 23 | A one-person installation cannot give its administrator business access without a second account or an explicit bootstrap choice (f3); installation staff do not see payroll or private HR data by default |
Sub-decisions inside 10f (authorization-model.md 6a.5): **f1** approve the baseline list including basic directory management (recommended: approve); **f2** who may grant sensitive permissions: Administrator baseline (recommended for Phase 1) or a separate Security Officer role; **f3** one-person installations: second user account (recommended), explicit `--grant-initial-roles` at bootstrap, or self-assignment with confirmation.
The union model is unchanged and no deny rules are introduced. Other proposals that go with DR-10: sensitive permissions flagged in manifests; the Administrator baseline is not editable in the UI.
Blocks: Yes, P1-F (G2 review with real example roles from the PO).

### DR-36 First-administrator bootstrap
| | |
|---|---|
| Question | How is the first organization and administrator created? |
| Options | (a) CLI command run on the server. (b) Web setup wizard on first visit. |
| Recommended | (a) |
| Technical | (b) exposes an unauthenticated setup endpoint until used. (a) needs shell access, which the administrator has. |
| Product | Installer does not get a wizard; acceptable for manually administered installs. |
| Blocks | Yes, P1-F. |

### DR-06 Mobile distribution and server connection
| | |
|---|---|
| Question | Shared OrgFlow app (user enters the server URL or opens an invite/QR link through the operating system; no in-app QR scanning in Phase 1) or a branded build per client? Who owns store accounts? Is the organization display name public on `/system/info`? |
| Options | (a) Shared app. (b) Branded build per client. (c) Shared by default, branded on request. |
| Recommended | (a) with (c) later |
| Technical | (a) needs server-URL validation and confirmation UX (3a.6), one push credential set, one release train. (b) per-client signing, review, accounts and push credentials. |
| Product | (a) users type or scan an address; one store listing; OrgFlow-branded login. (b) client branding, much higher release effort and cost. |
| Blocks | Yes for the server-connection design in P1-I; Phase 1 can proceed through P1-H without it. |

## Part F. Remaining entries (not blocking Phase 1)
### DR-03 Background job mechanism
Options: (a) PostgreSQL-backed queue (Procrastinate candidate) plus systemd timers; (b) Celery + Redis; (c) Django tasks + DB backend (pre-1.0); (d) timers only. Recommended: (a) behind `JobQueue`, adopted only if the Phase 2 spike passes ([background-jobs.md](../architecture/background-jobs.md) section 7). Consequences: (a) no extra service; (b) two services and Redis persistence questions per client. Needed before Phase 2.

### DR-04 Redis in baseline
Options: none, or add. Recommended: none until a requirement (instant chat, caching) appears. No Redis dependency in Phase 1.

### DR-07 Push delivery
(a) Expo Push Service: simple, Expo sees device tokens and payloads. (b) Direct FCM/APNs: with a shared store app the credentials belong to the publisher, so each client server would need a relay (new infrastructure); with per-client apps each client holds its own. Recommended (a) with minimal payloads (BR-99) if DR-06(a). Push can be switched off per organization (`notifications.push`). Needed before Phase 2.

### DR-08 Mobile build pipeline
(a) EAS Build; (b) local builds on a Mac (Xcode and Android Studio present); (c) CI Mac runner. Recommended (b) first, (a) when releases become routine.

### DR-13 / DR-14 Server OS and proxy
Ubuntu 24.04 LTS primary (26.04 after validation; sources disagree on its default Python); nginx (Caddy alternative). Assumed by P1-K.

### DR-15 File storage
(a) Local disk behind `FileStorage` with nginx internal redirect; (b) object storage per client. Recommended (a). Needed before Phase 2.

### DR-16 Messaging real-time transport
(a) push plus polling/SSE; (b) WebSockets (Channels, usually Redis). Recommended (a). Needed before Phase 7.

### DR-17 PDF engine
WeasyPrint or ReportLab; decide by spike with the payslip. Needed before Phase 3.

### DR-19 Legal and compliance
Which labor, payroll, tax, data-protection and invoice rules apply per market? No tax/statutory logic is planned beyond configurable amounts. Needed before Phase 3 and 6.

### DR-22 Release distribution
(a) tarball per release; (b) private package index/apt repo; (c) git pull on server. Recommended (a).

### DR-23 Repository hosting and CI
Where is the repo hosted; which CI and runners (including macOS)? Local scripts remain the source of truth. Needed by P1-J.

### DR-25 / DR-26 Team and scale
Assumption: small team; up to ~500 employees and ~200 concurrent users per installation. Confirm.

### DR-27 Mobile attendance details
GPS capture and geofencing, selfie, offline check-in, web check-in, mock location handling, location privacy. Phase 2 planning.

### DR-28 Backup storage responsibility
Recommended: client-controlled off-server storage; administrator holds encryption keys; vendor documents and verifies.

### DR-29 Mobile feature scope
Confirm which features are mobile (catalogue lists a proposal).

### DR-30 "Basic user access history"
(a) login history; (b) plus key actions via audit; (c) every page view. Recommended (a)+(b).

### DR-31 / DR-32 Advances and unpaid leave versus payroll
Recommended: neither feeds payroll automatically in the initial release; optional interfaces later. Needs PO business rules before Phase 3.

### DR-33 Phase order
Confirm the roadmap order.

### DR-35 Data retention and deletion
Retention periods; deletion/anonymization on request. Recommended: deactivate by default; define policy before Phase 2 (HR data).

### DR-37 Payroll source precedence
Recommended manual > import > Attendance module, visible per run.

### DR-38 Over-budget expenses
Recommended warn and flag (block and extra-approval are options).

### DR-39 Field-level encryption for bank/ID numbers
(a) disk encryption and masking; (b) application-level encryption with env key (key custody and backup burden). Recommended (a) first; revisit before Phase 3.

### DR-43 Responsibility for client-server installation, upgrades, maintenance and support (PROPOSED ENTRY, awaiting the PO's acceptance of the item itself)
| | |
|---|---|
| Question | Who performs and is accountable for: (1) installing OrgFlow on a client's server, (2) applying upgrades and migrations, (3) routine maintenance (OS patches, backup verification, certificate renewal, disk checks), (4) support and incident response, (5) producing and holding off-server backups and encryption keys (overlaps DR-28)? |
| Options | (a) Vendor staff do all five under a support agreement (needs vendor access to client servers). (b) The client's administrator does installation and maintenance following the guides; vendor supplies releases, guides and remote advice on request, with no standing access. (c) A third-party partner or hosting provider does (1) to (4). (d) Hybrid by service tier (for example client-run by default, vendor-run for clients who buy it). |
| Recommended | **None.** This is a business and liability model decision and Kiro does not recommend one. |
| Engineering consequences by option | Whatever the choice, the guides and scripts are written so that a competent administrator can run them without vendor access (this is the default engineering design). (a) and (d) add requirements: a remote-access method, access logging and revocation, a customer authorization procedure, and clear handling of personal data seen during support; possibly a read-only diagnostics bundle. (b) needs excellent runbooks, safe default upgrades and a support-bundle command that redacts secrets. (c) needs a partner-facing version of the guides. |
| Product and business consequences | Who is responsible for outages, data loss, security patching delays and backup failures; pricing and support terms; training and documentation tone; contracts and data-protection obligations (DR-19). |
| Blocks | **Does not block P1-A** (or Phase 1 implementation). Needed before the P1-K operations documents are finalized and before any client go-live. Until decided, the guides assume option (b)-style self-sufficiency, which is compatible with every option. |
| What Kiro will not do | Choose the model, define support levels, or set access arrangements. |

### DR-41 Refresh-token grace window
Strict (no grace) is proposed; a lost refresh response forces re-login. Add a ~10 s replay window only if field data shows it matters.

## Part H. Product Owner decisions recorded
Recorded by Kiro from the PO's written messages of 2026-12-10 and 2026-12-11. Quotations are the PO's words. This part is the only place approvals are logged. ADR statuses are **not** changed by these approvals (the PO has not instructed any ADR to be marked ACCEPTED; only the PO does that).
| Date | ID | PO decision (quoted) | Effect |
|---|---|---|---|
| 2026-12-10 | DR-24 | "APPROVE — Python 3.12." | Python 3.12 pinned for the project (plan P1-A). |
| 2026-12-10 | DR-02 | "APPROVE — Django 6.1, with Django 5.2 LTS fallback if compatibility spike S1 fails." | Django 6.1 is the line. If spike S1 fails, Django 5.2 LTS is the **PO-approved fallback**; Kiro must still report the failure and the switch in the P1-A report. |
| 2026-12-10 | DR-01 | "APPROVE — React + TypeScript + Vite SPA." | Web client is a Vite SPA (static files on nginx). |
| 2026-12-10 | DR-34 | "APPROVE — the proposed JavaScript and mobile toolchain pins." | TypeScript ~6.0.3 (not 7), React 19.3.0, Vite 8.4.x, Expo SDK 58 (React Native 0.88.2), Node 24, pnpm 9.15.4 as listed in the register entry and plan section 2.4. Spike results may only confirm them; any change returns to the PO. |
| 2026-12-10 | DR-42 | "APPROVE — strictly sequential milestones with written or hands-on Product Owner approval gates." | Plan section 3 governs Phase 1: G1 (written) and G2 (hands-on) gates as defined in the plan. |
| 2026-12-10 | Phase 1 dependency list | "APPROVE — section 2.4, revision 2." | Plan section 2.4 (revision 2) is the approved dependency list. Anything outside it, or any spike-driven change, needs a separate PO request. |
| 2026-12-10 | Xcode (not a register item) | "I will select the full Xcode developer directory before P1-A. Do not change machine configuration on my behalf." | The PO will select Xcode. Kiro changes no machine configuration and runs no `sudo`. Before the iOS part of spike S5 Kiro checks read-only with `xcode-select -p`; if it still shows `/Library/Developer/CommandLineTools` the iOS checks are reported BLOCKED. **SUPERSEDED by the 2026-12-10 P1-A G1 decision ("Approve all") recorded in the last row of this table; kept as historical evidence, not as current status.** Current position: iOS is deferred beyond Phase 1 and Xcode selection is not required for any Phase 1 milestone. |
| 2026-12-10 | Gate status | "Do not start implementation until these decisions are recorded and the P1-A gate is explicitly authorized." | These decisions are recorded here. **The P1-A gate has NOT been authorized.** No implementation has started. P1-A starts only after the PO explicitly authorizes it in writing. **SUPERSEDED by the 2026-12-10 P1-A G1 decision ("Approve all") recorded in the last row of this table; kept as historical evidence, not as current status.** Current position: P1-A was authorized, executed and approved at G1. The P1-B gate is a separate gate and has not been authorized. |
| 2026-12-10 (later message) | **P1-A gate** | "Execute Phase 1, Work Package P1-A ... Proceed with P1-A according to the exact scope and acceptance criteria in the Phase 1 documentation." | Kiro treats this as the PO's written authorization to execute **P1-A only**, as specified in the plan (section 3.6, card P1-A). It is not an authorization of P1-B or later, and the P1-A gate approval (G1) is still to be given by the PO after the report. **SUPERSEDED by the 2026-12-10 P1-A G1 decision ("Approve all") recorded in the last row of this table; kept as historical evidence, not as current status.** Current position: the G1 approval was given by the PO ("Approve all"); it does not authorize P1-B. |
| 2026-12-10 (later message) | **Scope instruction (priority and iOS)** | "OrgFlow must deliver both web and Android applications in Phase 1. Priority order: 1. Android mobile application, highest implementation priority. 2. Web application, developed alongside Android ... Do not introduce iOS development into the current delivery scope." | Recorded **as an instruction, not as a change to confirmed requirement C-11** (web, Android and iOS are all first-class). Kiro follows it for P1-A: no iOS work is done, and spike S5-iOS is reported NOT RUN (per instruction), not as passed. The PO should confirm whether this is a deferral of iOS (sequencing) or a removal, because C-11 and the plan still list iOS. Android-first versus the plan's order (web milestone P1-H before mobile milestone P1-I) is also **not applied**: the milestone order is unchanged until the PO approves a plan change at a gate. **SUPERSEDED by the 2026-12-10 P1-A G1 decision ("Approve all") recorded in the last row of this table; kept as historical evidence, not as current status.** Resolution: iOS is **deferred beyond Phase 1, not removed** (C-11 stays the long-term direction); **Android has the higher implementation priority** and **both Android and web remain mandatory in Phase 1**; the Android-first reordering **is now approved and applied**; the approved milestone order is P1-A through P1-G, then P1-I (Android), P1-H (Web), P1-J, P1-K and P1-L. The statements above that the PO should confirm deferral versus removal and that the milestone order is unchanged are no longer current. |
| 2026-12-10 (later message) | **Out-of-scope items requested for P1-A** | Verification list includes "API authorization tests", "Organization isolation tests", authentication and organization context, backend migrations beyond the skeleton. | **Not implemented in P1-A.** Authentication is P1-E, authorization is P1-F, organization/people domain is P1-D. "Organization data isolation" has no meaning in a single-client installation (confirmed requirement C-02: no multi-tenancy, no `tenant_id`); the equivalent documented controls are department/branch scope enforcement (P1-F). The message was also cut off after "Web application builds successfully". Kiro requests the PO's confirmation in the P1-A report. **SUPERSEDED by the 2026-12-10 P1-A G1 decision ("Approve all") recorded in the last row of this table; kept as historical evidence, not as current status.** Resolution: the PO's G1 entry keeps the scope boundaries (C-02; authentication P1-E; authorization P1-F; organization and people P1-D); the request for PO confirmation is resolved. |
| 2026-12-10 (message after the P1-A report) | **P1-A G1 decision and related approvals** | "Approve all" | Recorded by Kiro together with the decisions the PO stated in the written instruction of the same date (the PO's instruction is the source of the details below; no other quotation is claimed). **(1) P1-A is APPROVED at G1**, with the documented conditional exit for the unexecuted iOS checks: S5-iOS is recorded as **NOT RUN / DEFERRED**, not as passed. The PO accepts the reported evidence for the backend foundation and compatibility spikes, the web foundation, build and accessibility checks, the Android Expo application (emulator build, installation and backend connectivity), the API schema and generated client checks, and the automated tests, security checks, dependency baselines and clean-clone verification. **(2) iOS is deferred, not removed:** iOS stays a future first-class OrgFlow client in the long-term direction (C-11); iOS implementation and native testing are removed from Phase 1 deliverables and acceptance gates; Phase 1 mobile means Android; Xcode selection is not required for Phase 1 completion. **(3) Delivery priority:** web and Android are both mandatory in Phase 1; Android has the higher implementation priority; this is a priority decision and does not permit omitting or reducing the web application's approved scope. **(4) P1-A dependency deviations approved:** `.npmrc` `auto-install-peers=false`; direct development dependency `@jest/globals`; the root pnpm override for the affected `js-yaml` versions; the existing implementation and lockfile state is preserved and no further dependency changes are authorized. **(5) Moderate advisories accepted:** the eight moderate findings reported by `pnpm audit --prod` (five distinct advisories in `minimatch` and `glob`, reached through Expo CLI and Jest tooling: GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4, GHSA-3g3m-2fjr-6pw4, GHSA-qxr8-q827-836c, GHSA-c6wh-w8c3-cv3g) are accepted for P1-A; they must stay visible in the dependency and security documentation and be revisited when compatible fixes exist, especially during Expo SDK upgrades. **(6) Scope boundaries unchanged:** C-02 stands (one client per installation; no multi-tenancy, no `tenant_id`, no tenant switching, provisioning or cross-tenant authorization; organization isolation is not implemented as a multi-tenant feature); authentication remains P1-E; authorization remains P1-F; organization and people domain work remains P1-D; no later-milestone work may be pulled into P1-A. This entry resolves the confirmations requested in the "Scope instruction" and "Out-of-scope items" rows above. **(7) Consequence for the plan:** the PO's instruction also requires the milestone order to reflect Android-first priority; the plan now runs P1-I (Android) before P1-H (Web), with P1-J requiring both (plan section 3.3). **P1-B is the next milestone and has not started**; it starts only after this governance update is reviewed and committed and the PO authorizes it. No ADR status was changed. |
| 2026-12-10 (PO instruction for the documentation reconciliation; paraphrased, not a quotation) | **Scope clarification: invite and QR links** | (PO instruction text not quoted) | Android must support opening a valid OrgFlow invite/server-connection link. QR codes may encode the same supported link, and the phone's built-in camera or operating-system link handling may open it. **OrgFlow implements no in-app QR scanning in Phase 1, and no `expo-camera` or other camera-scanning dependency is added.** Server URL validation and explicit user confirmation remain required. This clarifies the P1-I scope text and DR-06 wording; it is not permission to implement it now, and no approved requirement was found that mandates in-app scanning. |
| 2026-12-10 (PO decision recording after the P1-B pre-flight report) | **DR-40b: `notifications.push`** | "Approve configurable notifications.push, default ON." | **APPROVED.** `notifications.push` is a configurable feature, default on (module-architecture.md section 0.1 describes the behavior when it is off). In-app notification delivery stays non-configurable. |
| 2026-12-10 (PO decision recording after the P1-B pre-flight report) | **DR-40a: module taxonomy** | "Do not record approval until the exact taxonomy wording is confirmed." | **NOT approved; not recorded as approved.** The exact wording proposed in p1b-preflight-decision-confirmation.md section 1 awaits the PO's confirmation. DR-40a remains open and still blocks P1-B (manifest schema). **SUPERSEDED by the final governance approval recording below: DR-40a was later APPROVED (with two wording clarifications).** |
| 2026-12-10 (PO decision recording after the P1-B pre-flight report) | **DR-09: disabled-module response** | "Approve option (a), with authentication first, followed by module gate, feature gate and permission checks." | **APPROVED.** Option (a): a disabled module returns HTTP 403 with `MODULE_DISABLED`; a disabled feature of an enabled module returns HTTP 403 with `FEATURE_DISABLED`. Check order: authentication first, then the module gate, then the feature gate, then the permission check. The PO's statement does not mention the scope-limited object lookup that api-standards.md places after the permission check; that rule is unchanged and is not part of this decision. |
| 2026-12-10 (PO decision recording after the P1-B pre-flight report) | **ADR-008** | "Approve only after DR-40a, DR-40b and DR-09 are properly recorded." | **Conditional; condition not met.** DR-40b and DR-09 are recorded; DR-40a is not. ADR-008 therefore **remains PROPOSED**. The PO's instruction is conditional, so Kiro will change the status only after the PO confirms DR-40a and tells Kiro to apply the ADR-008 acceptance. **SUPERSEDED: the condition is now met and ADR-008 is ACCEPTED (scope limited), see the final governance approval recording below.** |
| 2026-12-10 (PO decision recording after the P1-B pre-flight report) | **ADR-005 scope** | "Amend its scope to accept only the modular-monolith decision. Keep the job queue and infrastructure decisions open." | **Scope amendment applied to the ADR text** (new "Scope of acceptance" section in ADR-005): acceptance, when given, covers Decision 1 (modular monolith) only, **excluding the module-kind sentence, which depends on DR-40a**; Decision 2 (jobs, DR-03/DR-04) and Decision 3 (infrastructure seams, DR-07/DR-17 and others) stay open. **ADR-005 remains PROPOSED**: the instruction amends the scope and does not state that the status changes now; Kiro asks the PO to confirm that status change explicitly. **Update:** the exclusion of the module-kinds sentence no longer depends on DR-40a (now approved); that sentence is governed by DR-40a and ADR-008. The amended scope and PROPOSED status are unchanged (see the later ADR-005 row). |
| 2026-12-10 (PO decision recording after the P1-B pre-flight report) | **Merge strategy** | "PR with a merge commit." | **APPROVED as a strategy:** merge `feature/orgflow-phase1-p1a` into `main` through a pull request using a merge commit. This does not authorize pushing, opening the PR or merging; each needs the PO's instruction. |
| 2026-12-10 (PO decision recording after the P1-B pre-flight report) | **Main branch protection** | "Prepare a recommendation; do not change GitHub settings without authorization." | **No decision, no setting changed.** The recommendation is in p1b-preflight-decision-confirmation.md section 9. |
| 2026-12-10 (PO final governance approval recording) | **DR-40a: module taxonomy** | The PO approved DR-40a with two explicit wording clarifications (PO instruction, paraphrased as to the approval; clarification text quoted): "Platform services are always available as infrastructure. Their execution and processing depend on enabled consumers. They do not provide independent business workflows." and "notifications.push is recognized as a feature, but its configuration policy is governed separately by DR-40b." | **APPROVED.** Four categories: platform services (`modules`, `audit`, `files`, `notifications`, `approvals`, `jobs`), core business capabilities (`organization`, `people`, `accounts`), optional business modules (`hr`, `attendance`, `leave`, `payroll`, `requisitions`, `tasks`, `projects`, `finance`, `sales`, `announcements`, `messaging`, `documents`, `calendar`, `forms`) and features (`module.feature`). **Four enforcement gates approved:** API, service, job, consumer. **The four design rules of module-architecture.md section 0 are approved.** Clarification A applies to platform services (module-architecture.md section 0 now reads "always available as infrastructure; execution and processing depend on enabled consumers; no independent business workflows"). Clarification B: `notifications.push` is a feature whose policy (configurable, default on) is governed only by DR-40b, which is unchanged. The `jobs` category entry approves the category, not the queue technology (DR-03/DR-04 stay open). |
| 2026-12-10 (PO final governance approval recording) | **ADR-008** | "Set ADR-008 to ACCEPTED." and "Verify that its accepted scope covers only the approved DR-40a, DR-40b and DR-09 decisions. Do not introduce additional decisions." | **ACCEPTED.** The condition in the earlier ADR-008 row (DR-40a, DR-40b and DR-09 recorded) is now met. A "Scope of acceptance" section in ADR-008 limits acceptance to DR-40a, DR-40b and DR-09; the parts of the ADR text that go beyond those decisions are listed there as outside the acceptance (see the ADR and the report). |
| 2026-12-10 (PO final governance approval recording) | **ADR-005** | "Keep ADR-005 PROPOSED. Preserve its amended scope limiting potential acceptance to the modular-monolith decision. DR-03, DR-04, DR-07 and DR-17 remain open." | **ADR-005 remains PROPOSED.** Its amended scope is preserved (potential acceptance limited to Decision 1, the modular monolith). Only the reason given for excluding the module-kinds sentence was updated (DR-40a is now approved, and that sentence is governed by DR-40a and ADR-008, not decided again by ADR-005). DR-03, DR-04, DR-07 and DR-17 stay open. |
| 2026-12-10 (PO final governance approval recording) | **P1-A section 9** | "Do not invent a Product Owner signature or identity. Prepare the approval statement for section 9 and show it to me for confirmation before inserting it." | **Original recording (accurate when written, superseded by the next row):** the statement was not yet inserted; it was shown to the PO for confirmation and section 9 was unchanged at that time. |
| 2026-12-10 (after the confirmation requested in the row above; recorded 2026-12-11) | **P1-A section 9, statement inserted** | The PO confirmed the exact section 9 approval statement (confirmation stated by the PO in the 2026-12-11 instruction for the review-finding corrections; the PO's wording of the confirmation is not quoted here) and instructed Kiro to insert it (the instruction is also stated in the transcription note in P1-A.md section 9; the original 2026-12-10 messages are not stored in the repository and could not be re-read when this row was written). | **Statement inserted by Kiro as a transcription** (commit `6ed4463`, "docs: record approved OrgFlow governance decisions"). Three things are distinct: (1) **the PO's approval** of P1-A at G1 (row "P1-A G1 decision and related approvals") and the PO's confirmation of the statement wording; (2) **Kiro's transcription** of that wording into P1-A.md section 9, explained by the transcription note there; (3) **the signature placeholder** ("Signed: [name and form of signature to be supplied by the PO], [date]"), which is **unfilled**: no name, signature or signing date has been supplied by the PO or invented by Kiro. The statement does not authorize P1-B. The previous row, and P1-A.md section 10, said section 9 was empty or unchanged; that was corrected on 2026-12-11. |
| 2026-12-10 (commit `6b49e26` 16:11 UTC; recorded 2026-12-11) | **`scripts/check_contract.sh` quoting fix (review finding F-05)** | The PO explicitly authorized the commit sequence that contains it (`6b49e26` the fix and its two regression tests, then `6ed4463`, `4e47635`, `6afe79e`, all created 2026-12-10 after the G1 decision; authorization stated by the PO in the 2026-12-11 instruction; wording not quoted here; the repository itself holds only the commit messages, so the original authorization message is not independently verifiable from it). | **Authorization to create and commit the change: recorded.** The change is in PR #1. It stops the client-drift message from executing `make schema` (backticks inside double quotes) and adds two regression tests; the validation logic is unchanged. **Substantive PO acceptance of the change: NOT evidenced, so it stays an open decision, not ACCEPTED and not closed.** Authorizing a commit is not a separate acceptance of the script's behavior. The P1-B preflight report (section 8 item 6) listed "a decision on the `check_contract.sh` fix" as open and no Part H row answers it. The independent review of PR #1 also raised the unrelated findings F-02 (`\|\| true` on the generator step can mask a generator crash) and F-03 (in-place regeneration, limited test coverage); they are not addressed here and the same open decision should cover them. |
| 2026-12-11 (PO message, recorded 2026-12-11) | **D-1 / F-05: `check_contract.sh` change (commit `6b49e26`)** | PO decision (paraphrased from the written message; the message's headings and decisions are followed exactly, not quoted in full): Accept commit `6b49e26` as the P1-A baseline with conditions. The acceptance covers the existing quoting correction and its regression tests. F-02 and F-03 stay separate open findings until their corrections are implemented, verified and reviewed. | **ACCEPTED WITH CONDITIONS.** This is the substantive PO acceptance that was missing (the earlier row 'scripts/check_contract.sh quoting fix' recorded only authorization to commit; that row is kept as history). The acceptance does not cover any other behavior of the script. F-02 and F-03 remain **open**. |
| 2026-12-11 (PO message, recorded 2026-12-11) | **D-2 / F-02 and F-03** | PO decision (paraphrased from the written message; the message's headings and decisions are followed exactly, not quoted in full): Correct both together in a separate, independently reviewable maintenance PR, before further OpenAPI schema work expands. | **AUTHORIZED.** Branch `fix/orgflow-contract-generation-safety`. Status of the findings is tracked in `docs/planning/finding-register.md`; they are not closed until implemented, verified and reviewed. |
| 2026-12-11 (PO message, recorded 2026-12-11) | **D-3 / F-12: three `cross-spawn` advisories (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f)** | PO decision (paraphrased from the written message; the message's headings and decisions are followed exactly, not quoted in full): Option B: remediate using the safest compatible solution; a pnpm override is preferred, subject to compatibility verification. Until remediation is complete, record Option A as the interim risk position with an owner and review date. | **APPROVED (Option B).** Branch `fix/orgflow-cross-spawn-security`. **Interim position (Option A), recorded in security-architecture.md section 11a:** owner Product Owner (acceptance authority), reporting by Kiro; review-by 2026-12-18 (a date proposed by Kiro because the PO message gave none; the PO may change it). The remediation PR must stop and ask if the override is incompatible. No dependency was changed by this record. **Post-merge update 2026-12-12 (status fact recorded by Kiro, not a new PO decision):** the Option B remediation was merged in PR #4, merge commit `f562b2d`, 2026-12-11 after you approved the merge. The interim Option A position above is historical; see security-architecture.md section 11a, "Post-merge status". Closing finding F-12 still needs your acceptance. |
| 2026-12-11 (PO message, recorded 2026-12-11) | **D-4: security audit policy** | PO decision (paraphrased from the written message; the message's headings and decisions are followed exactly, not quoted in full): Report production and development audits separately; detect high and critical advisories in both scopes; require explicit documented waivers (advisory ID, package, dependency path, rationale, owner, review-by date); fail when a waiver expires; prevent new advisories from being hidden by an existing waiver; report and track moderate findings; never describe development-only advisories as production vulnerabilities. | **APPROVED.** Policy text is in security-architecture.md section 11b. Implementation is part of the F-12 PR; until it is merged the old gate (`pnpm audit --prod --audit-level=high`) is still what `make check-security` runs. **Post-merge update 2026-12-12 (status fact, not a new PO decision):** the policy is implemented and merged (PR #4, merge commit `f562b2d`, 2026-12-11); `make check-security` now runs `scripts/audit_policy.py` (security-architecture.md section 11b). |
| 2026-12-11 (PO message, recorded 2026-12-11) | **D-5: P1-B scope clarification** | PO decision (paraphrased from the written message; the message's headings and decisions are followed exactly, not quoted in full): P1-B covers: module manifest; registry validation; `ModuleStateProvider` interface; in-memory/test provider; the four module/feature gates; route-declaration enforcement. P1-B excludes: database `ModuleState` and `FeatureState` tables; a database-backed module-state provider; enable/disable services and dependency rules; organization-level module configuration; a module-toggle administration API. These remain in P1-G. ADR-008 remains ACCEPTED with its existing limited scope. | **APPROVED.** The P1-B plan card authorizes the P1-B work listed here (see the card's added clarification row, implementation plan section 3.6). ADR-008's scope of acceptance is not broadened (dated note in the ADR's revision history). **This does not authorize starting P1-B.** |
| 2026-12-11 (PO message, recorded 2026-12-11) | **D-6: UUIDv7 helper** | PO decision (paraphrased from the written message; the message's headings and decisions are followed exactly, not quoted in full): A small standard-library UUIDv7 helper: no new dependency; no strict monotonic ordering within the same millisecond; injectable clock and random sources for testing; RFC 9562 layout; the application-generated UUID architecture (database-standards.md, ADR-004) is preserved; the helper is independently tested before broader use. | **APPROVED as a design for the future P1-B scope.** Not implemented by the maintenance PRs. Design and test requirements are recorded in the P1-B card clarification (implementation plan section 3.6). |
| 2026-12-11 (PO message, recorded 2026-12-11) | **D-7: P1-A post-merge addendum** | PO decision (paraphrased from the written message; the message's headings and decisions are followed exactly, not quoted in full): Approve the proposed dated addendum; append it without rewriting historical sections; keep newly executed, previously recorded and missing evidence distinct; do not invent Android screenshots, logs, APK hashes or clean-clone results. | **APPROVED.** Appended as section 11 of P1-A.md. |
| 2026-12-11 (PO message, recorded 2026-12-11) | **G-1: Section 9 approval record** | PO decision (paraphrased from the written message; the message's headings and decisions are followed exactly, not quoted in full): Record Part H as the Product Owner approval record instead of requiring a separate signature placeholder. Update Section 9 consistently and preserve the approval history. | **APPROVED.** Part H is the approval of record for P1-A. The original Section 9 statement, the transcription note and the unfilled placeholder text are preserved as history; a dated update beneath them states that the placeholder is superseded. No signature, name or signing date was created. |
| 2026-12-11 (PO message, recorded 2026-12-11) | **G-2: F-08 advisory follow-up ownership** | PO decision (paraphrased from the written message; the message's headings and decisions are followed exactly, not quoted in full): Kiro reports dependency advisory status at every milestone gate; formal security review at P1-K and at each Expo SDK upgrade; the PO retains acceptance and deferral authority. | **APPROVED.** Recorded in security-architecture.md section 11a and in the finding register. |
| 2026-12-11 (PO message, recorded 2026-12-11) | **G-3: merged branches** | PO decision (paraphrased from the written message; the message's headings and decisions are followed exactly, not quoted in full): Keep both merged branches; do not delete local or remote branches. | **APPROVED.** `docs/p1a-decisions-and-plan-rev2` and `feature/orgflow-phase1-p1a` are retained. |
| 2026-12-11 (PO message, recorded 2026-12-11) | **G-4: protect `main`** | PO decision (paraphrased from the written message; the message's headings and decisions are followed exactly, not quoted in full): Require pull requests before merging and disallow force pushes. Do not invent required status checks because CI is not configured. Do not change other permissions or rules. | **APPLIED 2026-12-11 via the GitHub API** (verified by reading the setting back): pull request required with 0 required approving reviews (a sole PO can merge their own PR; the PO did not ask for a review count), force pushes disallowed, deletion of `main` disallowed, no required status checks, administrators not enforced (not requested; an administrator can still bypass the rule). No other repository setting was changed. |
| 2026-12-11 (PO message, recorded 2026-12-11) | **G-5: other open decisions** | PO decision (paraphrased from the written message; the message's headings and decisions are followed exactly, not quoted in full): Keep all unrelated open decisions in Part H open. | **CONFIRMED.** Nothing else was decided by this record. |
| 2026-12-11 (PO message, recorded 2026-12-11) | **G-6: `AGENTS.md` P1-B wording** | PO decision (paraphrased from the written message; the message's headings and decisions are followed exactly, not quoted in full): P1-B authorization wording stays accurate: P1-B is unstarted and unauthorized. | **CONFIRMED.** AGENTS.md was updated only to state that PR #1 is merged and that P1-B is not authorized; the maintenance PRs do not authorize P1-B. |
| 2026-12-11 (PO message "Product Owner Authorization: P1-B and Complete Phase 1"; recorded 2026-12-12) | **Phase 1 implementation authorization** | "The Product Owner explicitly authorizes you to: 1. Start P1-B. 2. Continue implementation through the remaining Phase 1 milestones. 3. Work toward completing the entire approved Phase 1 product." "After P1-B, continue through the remaining approved Phase 1 milestones without waiting for another general authorization." "The Product Owner will conduct a comprehensive review after Phase 1 implementation is complete." "do not merge implementation PRs into `main` without explicit PO approval." "This authorization does not authorize: Production deployment. DNS changes. Production database migrations. Production secrets or credential changes. Purchasing infrastructure or incurring external costs. Creating production signing or distribution credentials." | **P1-B is AUTHORIZED and started** (branch `feature/orgflow-phase1-p1b`). **How Kiro applies the message (Kiro's reading; the PO may correct it):** (1) Plan rule 3.1.1 (DR-42) requires each gate to be approved before the next milestone starts; this message is treated as the PO's written permission to start each next milestone once the previous one meets its exit criteria, with the gate reviews taking place in the comprehensive Phase 1 review. Every milestone still gets its report with real output; the approval lines stay empty for the PO; nothing is merged into `main` without the PO's approval, so later milestones are built on stacked branches. (2) **Scope:** the message lists, among the requirements to preserve, capabilities that the approved roadmap places in Phases 2 to 7 (requisitions, attendance options, payroll, employee enrollment documents, notifications and approval updates, messaging, finance, customer billing). The same message says "Use the approved ADRs and requirements for exact scope" and not to introduce deferred features "unless already approved for Phase 1". Kiro therefore implements the approved Phase 1 scope (plan section 1) and does **not** add those capabilities; **a PO decision is needed** if they are meant to be part of Phase 1. (3) The open decisions the plan reserves for the PO still gate their milestones: DR-12, DR-20, DR-21, DR-11 (P1-D), DR-05, DR-18 (P1-E), DR-10 a to f, DR-36 (P1-F), DR-06 (P1-I), DR-43 (P1-K). No decision in this register is changed by this row. |
| 2026-12-12 (PO reply to Kiro's P1-B/P1-C report and decision table; recorded 2026-12-12) | **Batch approval of the recommended options (DR-12, DR-20, DR-21, DR-11, DR-05, DR-18, DR-10 a to f, DR-36, DR-06, Phase 1 scope)** | "i will go with recommendation" | **APPROVED as recommended.** The reply answers the table Kiro presented on 2026-12-12, which listed the register recommendation per item. Effect per item: **DR-12**: organization-level configurable settings (country, base currency, default timezone, languages, working week); i18n scaffolding; English first. No country, currency or timezone values were given, so none is hard-coded; they are entered as organization settings at setup. **DR-20**: option (a), department tree plus one reporting manager per employee. **DR-21**: option (a), branch and department independent, one primary of each, no `EmployeeAssignment` in Phase 1. **DR-11**: option (a), employee and user are separate records with an optional one-to-one link. **DR-05**: option (a), session cookie for web and opaque rotating tokens for mobile (ADR-007, security-architecture.md 3a). **DR-18**: option (a), email as login, SMTP optional, administrator-initiated reset always available, self-service reset only when SMTP is configured. **DR-10**: 10a union; 10b sub-departments included; 10c targets attach to the role assignment; 10d organization-scope role administration only; 10e transitive `reports`; 10f option (A) with f1 approve the baseline list, f2 `accounts.role.grant_sensitive` in the Administrator baseline, f3 a second user account for one-person installations. **DR-36**: option (a), CLI bootstrap command. **DR-06**: option (a), shared OrgFlow app with server URL entry (branded builds later on request). The sub-question whether the organization display name may be public on `/system/info` had no recommendation; until the PO answers, it is not exposed and the connection confirmation shows the host name. **Phase 1 scope**: the approved Phase 1 scope is kept; capabilities the roadmap places in Phases 2 to 7 are not added. **Not decided by this reply:** DR-43 (no recommendation was offered; P1-K guides assume client self-sufficiency, compatible with every option) and the Ubuntu 24.04 machine for P1-K. ADR statuses are unchanged (ADR-007 stays PROPOSED until the PO marks it ACCEPTED). |
| 2026-12-12 (PO reply to Kiro's P1-I report and its five-item decision list; recorded 2026-12-12) | **Batch approval: default roles, optional-module availability, P1-F scope choices (items with a recommendation)** | "i will go with recommendation" | **APPROVED as recommended, for the three items that had a recommendation:** (2) **default roles** created at bootstrap as proposed in P1-F.md section 6: *Employee* (`people.employee.view: own`), *Line Manager* (`people.employee.view: reports`), *Department Head* (`people.employee.view: department`), *HR Officer* (`people.employee.view`, `people.employee.create`, `people.employee.update`, `people.employee.transfer` at organization scope); ordinary editable roles, no sensitive permission, not assigned to anyone; (3) the 14 optional business modules stay **unavailable** (listed, not enableable) until each is built; (5) the five P1-F scope choices are confirmed (department and branch structure visible to signed-in users, inactive ones to managers only; settings fields need `organization.settings.manage`; narrower creators link new accounts to an employee in range; linked `user_id` only for organization-scope `accounts.user.view` holders; audit and login history organization-scope only). **Not decided by this reply (no recommendation had been given; current state kept):** (1) the Expo SDK 58 patch updates reported by `expo-doctor` (`expo` 58.1.3, `expo-router` ~58.1.0): not applied, approved pins kept; (4) whether the organization display name may be public on `/system/info`: not exposed. No ADR status changed. |
| 2026-12-13 (PO message after testing the redesigned web and Android apps; recorded 2026-12-13) | **Deployment deferred; mobile and Phase 1 security accepted for now; further Phase 1 work approved** | "first of all you have to keep the Ubuntu things at the end not now okay you don't have to remind me that until finish the initial phases" · "overall fine, you are approved to go next for the mobile" · "Security I feel fine for first phase." · "I will suggest to you post everything which is related to deployment hosting ... We'll test in our local machine with the application and our phone. So, the deployment testing we will do later, not now." · "Same way we can do the like department also" · "whenever have option to enter the phone number, they should have option to choose the country code" · "first we should choose branch, then department, and based on these two, who should be the manager" · "So if you feel this okay, you are approved for further first phase" | **(1)** Ubuntu/VM installation, deployment, hosting and their tests are **postponed until the initial phases are finished**; Kiro does not raise them again before then. Testing happens on the local machine and the PO's phone. **(2)** Mobile is accepted for now; the PO will give detailed device feedback later. The PO noted that staff and administrators will all use the mobile app and that administrative functions are not on mobile yet (to be tested later; scope to be confirmed). **(3)** The PO considers Phase 1 security acceptable; the human-reviewer item (I-9) is not pursued now. **(4)** Approved for Phase 1: a step-by-step "add department" flow like "add employee"; phone fields with a country-code choice; employee placement order Branch, then Department, then a Manager suggested from those two. Phase 1 is not signed off by this record. |
| 2026-12-14 (PO message after testing the automatic employee code and job titles; recorded 2026-12-14) | **Onboarding contact, add-new on organization lists, hierarchical and dotted-line reporting, Android admin parity** | "first phase is personal. So, why are you showing work email and work phone? ... It's his own number and own email. So, personal email and personal phone" · "whatever places we have choice field, and if there is scope to added ... That place we should have an option to add, and same way how we are adding job title" · "the manager assigned that algorithm should be a hierarchy-wise ... I'm a Chittagong branch sales manager. So I will report to my branch head and I will report to head office sales manager. ... I will suggest you to do this in hierarchy ... So what will be the best?" · "Inform the mobile apps, admins should have the same feature ... But some of feature will be in mobile, but not in the web because we have some device dependency" · "after these changes just give me test, I will test and after that, you can merge the code" | **Requested by the PO; implemented for PO testing (not merged).** (1) Onboarding step 1 takes the personal email and phone; work email and phone move to step 2. Personal contact is private: visible to the employee and to holders of the new sensitive permission `people.employee.view_personal`, audited masked. (2) Organization-maintained lists (job title, department, branch, parent department) offer "Add ... as new"; fixed reference lists (countries, calling codes, currencies, time zones, languages, weekdays) do not. Access levels are not created inline (full editor). (3) **DR-20 extension, Kiro's proposal answering "what will be the best":** one line manager stays authoritative for approvals and the `reports` scope (DR-20 option a unchanged); an optional, non-authoritative dotted-line manager is added (the low-cost extension named in the DR-20 brief). Branch head added. Suggestions follow the hierarchy: team manager, department head in the same branch, branch head, department head elsewhere, parent department heads; when the line manager is outside the department, the department head is suggested as dotted line. Needs PO confirmation after testing. (4) Android gets the web's administration features; differences only where the device requires. Merge into `main` only after the PO has tested and approves. |
| 2026-12-14 01:43 (PO reply "approve"; recorded 2026-12-14) | **Merge of the Phase 1 work into `main`** | "approve" (reply to Kiro's report, which ended: "When you tell me your testing is fine, I'll merge everything into `main`: this branch plus the open pull requests #6 to #18 it builds on.") | **APPROVED: merge.** Kiro merged PRs #6 to #18 in milestone order (each retargeted to `main`, merge commits, no force-push, no branch deleted) and PR #19 (`feature/orgflow-phase1-p1o-design`); `main` is `4153952`, tree identical to the tested branch. **Not decided by this reply:** the milestone report approval fields (PO only), ADR statuses, Part I proposals, and whether Phase 1 is complete and Phase 2 may start. |
| 2026-12-14 06:14 (PO message; recorded 2026-12-14) | **Phase 1 complete; Phase 2 starts** | "phaase 1 complete, no neeed i know start working insted" (reply to Kiro's question whether Phase 1 is complete and the offer of a written Phase 2 list) | **APPROVED: Phase 1 is complete and Phase 2 work starts now; the written Phase 2 list is not needed before starting.** Kiro keeps a working plan in `phase-2-implementation-plan.md` (milestones P2-A to P2-F, scope from the roadmap and catalogue). Working mode as in Phase 1: stacked branches, a report and the PO's test per milestone, no merge into `main` without the PO's approval, no new dependency without approval. **Not decided by this reply:** DR-07, DR-15, DR-27 and the new DR-44 to DR-47 listed in that plan; the milestone report approval fields; ADR statuses. |
| 2026-12-14 13:57 (PO message after testing the demo company; recorded 2026-12-14) | **Approval escalation, superiors may approve, top management only notifies** | "if line manager has no sign-in account, then request should go to the line manager hiring authority ... that should be Mr. X superior" · "If Mr. X is not approving, Mr. X Superior can approve Mr. X requested ... I am the owner of the company, so I can approve any request ... I should have option to see under someone have any request and I can approve it" · "MD ... will notify his leave. That will be like MD tech leaves, not MD request. MD don't have to take leave from anyone. MD chairman, they don't have to take no" | **DECIDED by the PO.** (1) When the resolved approver has no active account, the request goes to the next superior up the requester's reporting line who has one. (2) Anyone above the requester in the reporting line may see and decide that person's pending requests, at any time, as a superior; the decision is recorded as made by the superior. (3) Top management (the Chairman and the Managing Director, and anyone with no line manager) does not ask for leave: their leave is recorded as a notice, approved at once, and the people concerned are informed. This amends BR-64 ("never auto-approve") for top management and BR-61/BR-66 (escalation up the reporting line). |
| 2026-12-14 16:46 (PO message; recorded 2026-12-14) | **P2-A approved; merge into `main`** | "approve and merge both phase to master" (reply to Kiro's report on escalation, superiors and leave notices; the repository has no `master`, its default branch is `main`) | **APPROVED: P2-A (files, notifications, approvals with escalation, superiors and notices, Leave, the demo company seed) and its merge into `main`.** Phase 1 was already merged (PR #6 to #20). **Not decided by this reply:** the open question whether escalation for department-head and branch-head rules follows the head's line (implemented) or the requester's line; DR-15, DR-44 working assumptions, DR-47 (`expo-document-picker`); ADR statuses. |
| 2026-12-14 17:42 (PO message; recorded 2026-12-14) | **Chain of command for approvals; attachments on Android; HR fields configurable by the admin** | "You should have an option to set a rule. So if he is not available, then he should be able to do" · "chairman, company MD, company CEO, they should have a power to approve any of requests ... that will be not their ... normal task ... if they want to do, they can do" · "Mr. A is responsible for all of his department leaves approval. If Mr. A is on leave or he is not in this portal, then Mr. B ... the higher authority of Mr. A ... B also not there, then C ... D ... E" · "Yeah, you can use the export document picker. Is there any better alternative? You can use. I don't mind." · "personal, whatever you have addressed, those fine employment, employment type, provision, and confirmation date that is fine" · "we should have option to configure from admin side in onboarding whatever field they want ... dynamic ... field types ... mandatory, not mandatory, everything should be configurable from the admin" | **DECIDED by the PO.** (1) Each approval level gets a configurable availability rule: when the approver is unavailable (no active account, or on approved leave that day) the request passes up the chain of command, one superior at a time, until someone available is found. (2) Top management may approve any request below them; it is not their normal task (they are not notified, they act if they want). This confirms the 13:57 superiors rule. (3) New Android dependencies for attachments are approved (`expo-document-picker`, or a better alternative; Kiro uses `expo-document-picker` with `expo-file-system` and `expo-sharing` to open downloaded attachments). (4) DR-45: the proposed personal and employment fields are approved, and HR fields must be configurable by the administrator: field types, required or optional, shown on onboarding or not, visibility, without code changes. |
| 2026-12-15 07:04 (PO message; recorded 2026-12-15) | **Keep building until every flow is complete; test at the end** | "some of the floor breaking because we haven't touched those tasks. So after completing those tasks, I think all will be done ... until complete all flow you can work on this so every flow is completed then we will check each and every flow. To complete all follow, I think you have to work on the finish phase 6" | **DIRECTION from the PO:** Kiro continues milestone after milestone on stacked branches without waiting for a test per milestone; the PO tests every flow at the end. Kiro reads "finish phase 6" as "carry on through Phase 6" (Payroll, Requisitions/Tasks/Projects/Forms, Finance, Sales) and asked the PO to confirm; Phase 2 is completed first. Working assumptions are used for open decisions (DR-27 Kiro proposal for attendance; no new dependencies, so GPS (expo-location) and push (expo-notifications, Firebase) wait for approval). No merge into `main` without the PO's approval. |
| 2026-12-15 11:35 (PO message; recorded 2026-12-15) | **Push and GPS libraries approved; Firebase credentials to come from the PO** | "Okay use the expo notification and expo location and keep a slot so I will update the Firebase data okay I'll give you the Firebase data what required you can give me and guide me where I can collect" | **APPROVED:** `expo-notifications` and `expo-location` (DR-47). **DR-07:** push through the Expo push service (recommendation; no new backend dependency), with minimal payloads (BR-99). Credentials are a configuration slot filled later by the PO (Firebase `google-services.json` for the app build, FCM service account key uploaded to the Expo project, Expo project ID, optional Expo access token on the server); without them push stays off and everything else works. The "Okay" is read as agreement to continue through Phase 6 with the Payroll assumptions Kiro listed; Kiro will flag them again in the Phase 3 report. |
| 2026-12-15 16:24 (PO message; recorded 2026-12-15) | **DR-07: push directly through Firebase Cloud Messaging; `google-auth` approved** | "can't we sent push without expo?" then "yeah fine." (reply to Kiro's options: 1 FCM direct with one shared key, recommended because the PO runs the client servers; 2 FCM per client build; 3 keep Expo; and the request to approve `google-auth`) | **DECIDED: option 1.** The server sends push through the FCM HTTP v1 API with the Firebase service-account key held on the server (secret, outside the repository); the app registers its native FCM token (no Expo account). New backend dependency `google-auth` approved. Known risk accepted: every installation holds the same key while all clients share one app build (DR-06); per-client builds (option 2) remain the later mitigation. The Expo path stays available as a configuration option. |
| 2026-12-15 (review of the FCM change; Kiro note, NOT a PO decision) | **DR-07: the 16:24 acceptance rested on an understated description of the shared key; reconfirmation requested** | Review finding S4 | The first version of the push guide and security-architecture.md section 2a (commit d7adeec) said the key "can send messages as the app and nothing else" and that the worst case is a spoofed "You have a new notification"; Kiro's option message to the PO before the 16:24 reply described the risk as "anyone who gets that key from one installation can send push to any phone running the app, if they also know a phone's token". Accurate: a holder of the key can send any title and text, under OrgFlow's name, to any device token they hold (for example phishing text on a lock screen); it cannot read organization data; reaching another client's phones needs their device tokens (no topics are used). The Firebase default key (`firebase-adminsdk`) also administers every Firebase product, so the guide now has the key created for a dedicated service account with only `roles/firebasecloudmessaging.admin`. **PO: please confirm that option 1 (one shared key) is still accepted with this wording, or choose per-client builds.** Until then the code and docs follow option 1. |
| 2026-12-15 20:58 (PO message; recorded 2026-12-15) | **P2-B, P2-D, P2-E approved; merge into `main`** | "approve" (reply to Kiro's report that the Firebase key works and the push app is installed on the phone) | **APPROVED: P2-B HR records and chain of command, P2-D Attendance with GPS, P2-E background jobs, reminders and FCM push, and their merge into `main`.** Read as merge approval, as with the PO's earlier "approve" replies. **Not done yet:** a real push to the PO's phone (no device had registered at 20:58). **Still open:** the PO's reconfirmation of the shared Firebase key risk (Kiro note above) and replacing the admin SDK key with a push-only key for real servers; DR-15; DR-44 leave rules; the css-what moderate advisories. |
| 2026-12-16 06:30 (PO message; recorded 2026-12-16) | **Merge the leave calendar and push-ask change; start Phase 3; a task list of all phases** | "Merge changes and start working on the phase 3 In between, I want to see the wall of SS task. Can't you write a file in a docs the all phases task is so I will see" | **APPROVED:** merge `feature/orgflow-leave-calendar-push-ask` into `main`; start Phase 3 (Payroll) with the assumptions agreed 2026-12-15 (no tax, unpaid leave reduces salary, source precedence manual > import > Attendance module, monthly earnings and deductions). Kiro writes `docs/planning/all-phases-tasks.md` listing every phase's tasks with status. |
| 2026-12-16 12:49 (PO message; recorded 2026-12-16) | **Test cases with every hand-over; continue after Phase 3; test together** | "Whenever you are giving something to test to me, you have to give me the test case and the detail, like each are head can do this ... For now, I will suggest you to finish the rest of the thing from the third phrase. I will test both together. And make sure whenever my turn will come ... You have to give me the test cases" | **DIRECTION from the PO:** (1) every hand-over for testing comes with written test cases per role/account (who signs in, what they can and cannot do, steps, expected result), kept in `docs/testing/`; (2) Kiro continues with the next work (read as Phase 4: requisitions, tasks, projects, forms) and the PO tests Phase 3 and the next phase together; Phase 3 stays unmerged until then. |
| 2026-12-16 23:27 (PO message; recorded 2026-12-16) | **Test later; build Phase 5 and Phase 6** | "have some issue will update later start working phase 5 and 6" | **DIRECTION:** the PO will report test results on Phases 3 and 4 later; Kiro builds Phase 5 (Finance) and Phase 6 (Sales and business records) on stacked branches in the meantime, with test cases per role in `docs/testing/` for each. Nothing is merged into `main` until the PO tests and approves. Working assumptions: DR-31 advances are tracked inside Finance and repaid by recording a repayment (no automatic payroll deduction; Payroll never depends on Finance); DR-38 over-budget expenses are flagged, not blocked; DR-17 PDFs use the existing in-house writer (moved to a shared helper). |
| 2026-12-18 00:25 (PO message; recorded 2026-12-18) | **Build Phases 7 and 8, then polish; PO tests in parallel** | "Working on the first seven and eight, and I faced some issue in UI and permission that that will I think that will be in Polish phase. So complete full festival and complete report also. Then do whatever you plan to polish. After that, I will verify ... I'm approve you for the next phases" | **APPROVED:** Phase 7 (announcements, messaging, documents, calendar) and Phase 8 (reports hub, department reports, hardening), then a polish round for UI and permission issues; the PO keeps testing Phases 3 to 6 and sends findings later. Read "complete full festival" as "complete the full features". Working assumption DR-16: messaging uses in-app polling plus push (no websocket server, no new dependency). Nothing is merged into `main` until the PO verifies. |
| 2026-12-19 13:54 (PO message; recorded 2026-12-19) | **Owner access level; BambooHR-style UI; menus by need** | "1. owner level 2. BambooHR's 3. agree with ur suggestion" (answers to Kiro's three questions of 2026-12-19 13:18) | **DECIDED:** (1) a separate built-in **Owner** access level holding every permission at organization scope, including payroll and private HR; the Administrator stays installation-only (AGENTS rule 11 and BR-29 unchanged for the Administrator); (2) the web and Android look and navigation follow BambooHR patterns, within DESIGN.md (left-aligned, thin rules, small radius, no gradients or emoji); (3) ordinary staff get a short menu; Departments, Branches, the Org chart and settings show only to managers and admins (menu hiding only; the server stays the authority); top-bar shortcuts for Messages and Announcements; the notification bell also carries announcements. Kiro presents a plan before building. |
| 2026-12-19 14:07-14:09 (PO messages; recorded 2026-12-19) | **Fixed test address, built-in server address, clean demo database for ZOJE, Owner is Shamsul** | "relaxed-gelding-ideally.ngrok-free.app . add this in app server also. so no need to enter server addres app" · "yeah clerate a clean database with seed data now our product is ready so we can test all" · "give Shamsul as an owner. Chairman will be different" · "we are going to demo to another different company, so that's name Zoje ... head office is China. The head office have a small team ... another office in Dhaka, another office in Chittagong ... Dhaka have the whole functional office, Chittagong have only sales office ... English selling the sewing machineries" | **DECIDED:** (1) the test server uses the fixed ngrok domain `relaxed-gelding-ideally.ngrok-free.app`; test builds of the Android app carry it as the built-in server address (a build setting; the address can still be changed); (2) one clean test database with demo data replaces the old ones (the old demo database is backed up first; the unused scratch databases are removed); (3) the demo company is ZOJE (sewing machinery sales, English): small head office in China, full office in Dhaka, sales-only office in Chittagong; the Meghna demo company is retired; (4) `shamsul` holds the new Owner level; the Chairman is a separate person. Working assumptions (Kiro): base currency BDT, time zone Asia/Dhaka, weekly off Friday and Saturday (one setting for the whole organization), China staff are not on the Bangladesh payroll, demo emails use the reserved domain `zoje.test`, all people and customers are fictional. |
| 2026-12-20 06:36 (PO messages; recorded 2026-12-20) | **ZOJE real company accepted; build the approved UI plan; do not stop the test servers** | "yeah it's real company" (answer to Kiro's question about the real ZOJE name and phone formats) · "yeah please" (start the approved plan: menus by need, top-bar shortcuts, announcements in the bell, BambooHR-style redesign) · "don't close servers i will test you will implement ok" | **DECIDED:** the demo may use the real company name ZOJE; the PO tests on the running servers while Kiro builds in a separate working copy with its own ports and databases. Kiro puts the result on the test server only with the PO's go-ahead (a short restart). |
| 2026-12-20 12:55 (PO message; recorded 2026-12-20) | **Follow the BambooHR reference more closely; collapsible short sidebar; app-like phone web; proper tablet and large-screen layouts; infographic reports for managers** | "I have given you reference for the design. Have you following that reference? That HR system." (the BambooHR screenshot of 2026-12-19, kept as docs/design-reference-bamboohr-hiring.png) · "Sidebar should be closable. Standard sidebar always collapsable." · "each and every user should see what is required to them, nothing else" · "the sidebar is too long ... make it short ... user-friendly" · "whenever someone using in mobile, it should feel like an app ... Same should be in web in mobile" · "bigger monitor ... appropriate view ... tab or mobile ... appropriate view" · "branch manager, chairman, MD, or department head, they should have reports ... infographics ... analytics you can ignore for later" | **DECIDED:** (1) the BambooHR reference patterns apply to every page: page title with icon, tabs under it, toolbar with count and filter on the right, grey table header, name as a link with a second line; (2) the sidebar collapses to an icon rail and the choice is remembered; (3) the sidebar is short: one entry per area the person needs, the sub-pages of an area become tabs on its page; (4) on phones the web works like the app (bottom tab bar, app-style header, lists as cards); tablets and large screens get their own layout; (5) managers (Chairman, MD, branch manager, department head) get reports as charts. Analytics: later. **Kiro interpretation, to confirm:** "Only for she, that's not required" read as "nothing shown only for show". |
| 2026-12-20 14:05 (PO message; recorded 2026-12-20) | **Deliver each finished piece to the test server, then ask; no large parallel tasks** | "keep deliver in the test server so I can test myself ... don't work multiple like huge tasks ... wrap up ... deliver those first then ask me and then do something else" · "You don't have to give me infographics reference" | **DECIDED:** Kiro works in small steps: finish one piece, put it on the test server (web, API, Android build), report and ask before starting the next. Chart reports wait until the PO asks for them. |

**Open decision (recorded 2026-12-11):** the PO's substantive acceptance (or change request) for the `scripts/check_contract.sh` fix and the open review findings F-02 and F-03. Not decided. **Update 2026-12-11 (later the same day):** answered by D-1 and D-2 above (acceptance with conditions; F-02 and F-03 authorized for a separate PR and still open). The text above is kept as the historical record.

*(Update 2026-12-12: DR-12, DR-21, DR-20, DR-11, DR-05, DR-18, DR-10 a to f, DR-36 and DR-06 were approved as recommended; see the 2026-12-12 row. DR-43 stays open.)* Still open after this record (DR-40a, DR-40b and DR-09 are now all decided, so none of them blocks P1-B): DR-12, DR-21, DR-20, DR-11 (P1-D), DR-05 and DR-18 (P1-E), DR-10 a to f and DR-36 (P1-F), DR-06 (P1-I), DR-43 (proposed entry), and all of Parts C and D. None of these blocks P1-A.

## Part G. Working assumptions (used until decided)
| # | Assumption |
|---|---|
| A-01 | Ubuntu 24.04 LTS, nginx, systemd, PostgreSQL 18 are the target server stack. |
| A-02 | Python 3.12, React SPA, TypeScript ~6.0.3, React 19.3.0, Expo SDK 58 are used in plans; plans change if DR-01/02/24/34 differ. |
| A-03 | Scope model per DR-10 (a to f) and employee/user separation per DR-11(a) in drafts. |
| A-04 | Disabled modules return `403 MODULE_DISABLED`. |
| A-05 | One base currency, one organization timezone, English UI first. |
| A-06 | Up to about 500 employees per installation. |
| A-07 | Attendance is not required by any other module. |
| A-08 | No Redis, no Celery in the baseline. |
| A-09 | No additional work assignments in Phase 1 (DR-21 option a). |
| A-10 | Taxonomy per DR-40: platform services are consumer-gated and not configurable; `notifications.push` is configurable. |

## Part I. Questions raised by the P1-H to P1-L work (PROPOSED by Kiro; none is a decision)

These need a PO answer. Recommendations are not decisions until recorded in Part H.

| Ref | Question | Recommendation | Needed by |
|---|---|---|---|
| I-1 | Z-02: may a role manager grant a permission they do not hold? | No: require the granter to hold every permission they add (grant ceiling). | Before Phase 2 |
| I-2 | Z-05: is a department-scoped actor allowed to place an employee in a branch outside their scope? | Check each reference against its own dimension (scenario 10). | Before Phase 2 |
| I-3 | Z-10: which audit-severity rule governs (authorization-model sections 6 and 7)? | Section 7 (security level for sensitive and Administrator changes). | Before Phase 2 |
| I-4 | A-08: should temporary passwords expire? | Yes, after 7 days. | Before go-live |
| I-5 | O-04: require release notes to declare additive-only migrations? | Yes; upgrade.sh then refuses the automatic switch-back otherwise. | P1-K on the VM |
| I-6 | O-14 / DR-22: sign release tarballs? | Yes (minisign or age signature), key held by the publisher. | Before go-live |
| I-7 | Backup encryption tool: `age` (apt package on Ubuntu 24.04). | Approve `age`. | P1-K on the VM |
| I-8 | Add `pytest-cov` (new dependency) to measure the 85% coverage target? | Yes, as a development dependency. | P1-J follow-up |
| I-9 | Who is the human reviewer for the independent review? | PO to name. | P1-L |
