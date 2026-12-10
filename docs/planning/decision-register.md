# Decision Register

Status: all items OPEN unless noted. The PO decides. "Blocks P1" = must be resolved before Phase 1 starts or before
the named step. Where a recommendation is stated it is only a recommendation. Until decided, the **assumption**
column in the Phase 0 report is used for unrelated work.

Index: Blocking Phase 1: DR-01, 02, 05, 06, 10, 11, 12, 18, 20, 21, 24, 36 (DR-09 low risk). Everything else can wait.

Format per item: Question / Why it matters / Options and consequences / Recommendation / Blocks P1.

---
## DR-01 Web framework: Vite React SPA or Next.js
- **Why**: Determines runtime on client servers, where auth is enforced, upgrade cost.
- **Options**: (a) Vite SPA: static files, no Node on server, single auth authority; no SSR. (b) Next.js static export: familiar tooling, same deployment as (a), unused features. (c) Next.js server mode: SSR, but Node process per client, second server-side layer.
- **Recommendation**: (a). **Blocks P1**: Yes.

## DR-02 Django version line
- **Why**: Support windows differ; Phase 1-2 span the 6.2 LTS release (April 2027).
- **Options**: (a) 6.1 now, move to 6.2 LTS: one planned upgrade; (b) 5.2 LTS: no upgrade needed until 2028 (extended support to April 2028) but then a larger jump; (c) wait for 6.2 LTS: delays start.
- **Recommendation**: (a). **Blocks P1**: Yes.

## DR-03 Background job mechanism
- **Why**: Imports, payroll runs, PDFs, push, reminders need it from Phase 2.
- **Options**: (a) PostgreSQL-backed queue (Procrastinate) + systemd timers: no extra service; (b) Celery + Redis: widely known, two extra services; (c) Django tasks + DB backend: pre-1.0 package; (d) timers only: insufficient for user-triggered work.
- **Recommendation**: (a) behind `JobQueue` interface; spike in Phase 2. **Blocks P1**: No (before Phase 2).

## DR-04 Redis in the baseline
- **Why**: Extra service to install, secure, back up on each client server.
- **Options**: (a) none; (b) add for cache/queue/WebSockets.
- **Recommendation**: (a); add only when a requirement (instant chat, heavy caching) justifies it. **Blocks P1**: No.

## DR-05 Authentication scheme
- **Why**: Security, revocation, mobile and web needs.
- **Options**: (a) Session cookie (web) + opaque rotating tokens (mobile); (b) JWT access + refresh for all (stateless access tokens, delayed revocation); (c) OAuth2/OIDC (more infrastructure).
- **Recommendation**: (a) (ADR-007). **Blocks P1**: Yes.

## DR-06 Mobile distribution model
- **Why**: Defines login (server URL), push credentials, store accounts, support effort per client.
- **Options**: (a) One shared OrgFlow app entering the server URL (QR/invite link): one build, one store listing; (b) per-client branded build: best branding, heavy per-client release work; (c) hybrid.
- **Recommendation**: (a), (c) later on demand. Who owns the Apple/Google developer accounts must also be decided. **Blocks P1**: Yes (server-connection design only).

## DR-07 Push notification delivery
- **Why**: Third-party exposure, setup effort, credentials.
- **Options**: (a) Expo Push Service: simple, but Expo sees device tokens and payloads. (b) Direct FCM + APNs: no Expo in the path, more setup. With a shared store app (DR-06a), the FCM/APNs credentials belong to the app publisher, so each client's server would need a relay run by the publisher, which is new infrastructure. With per-client apps (DR-06b), each client holds its own credentials.
- **Recommendation**: (a) with minimal payloads (BR-99) if DR-06(a). **Blocks P1**: No (before Phase 2).

## DR-08 Mobile build pipeline
- **Options**: (a) EAS Build (cloud service, accounts/cost); (b) local builds on a Mac with Xcode/Android Studio (both present); (c) CI mac runner.
- **Recommendation**: (b) initially, (a) when releases become routine. **Blocks P1**: No.

## DR-09 Response for disabled modules
- **Options**: (a) `403 MODULE_DISABLED`: explicit for clients, reveals module existence (harmless to authenticated users); (b) `404`: hides existence, harder to debug.
- **Recommendation**: (a). **Blocks P1**: Low (affects API contract; adopt recommendation if no answer).

## DR-10 Permission and scope model
- **Why**: Core of authorization; hard to change later.
- **Options**: (a) permissions with scope (`own`/`reports`/`department`/`branch`/`organization`) on role grants, plus user access grants; multiple roles per user (union); (b) simple role-has-permission without scope + separate department/branch restriction on users; (c) per-object ACLs.
- **Recommendation**: (a). Validate with real example roles from the PO (HR officer, department head, accountant...). **Blocks P1**: Yes.

## DR-11 Employee vs User
- **Options**: (a) separate; user optionally linked one-to-one to employee (employees without logins allowed); (b) every employee is a user.
- **Recommendation**: (a). **Blocks P1**: Yes.

## DR-12 Locale, currency, timezone, language
- **Why**: Dates, money formatting, number to words on documents, UI translations, RTL, week start, weekend days.
- **Questions**: Which country/countries? Base currency (single)? Display timezone default? UI languages (English only, or others such as Bangla)? Working week/weekends?
- **Recommendation**: Configurable in Organization settings; i18n scaffolding in Phase 1; ship English first unless the PO specifies otherwise. **Blocks P1**: Yes (settings model and i18n set-up).

## DR-13 Server OS
- **Options**: (a) Ubuntu 24.04 LTS; (b) Ubuntu 26.04 LTS (released April 2026; confirm its Python/PostgreSQL packages); (c) Debian/others.
- **Recommendation**: (a) as primary, (b) after validation. **Blocks P1**: No.

## DR-14 Reverse proxy
- **Options**: nginx (recommended: `X-Accel-Redirect`, `limit_req`) or Caddy (automatic HTTPS). **Blocks P1**: No.

## DR-15 File storage and serving
- **Options**: (a) local disk + nginx internal redirect behind `FileStorage`; (b) object storage (MinIO/S3-compatible) per client.
- **Recommendation**: (a). **Blocks P1**: No (before Phase 2).

## DR-16 Messaging real-time transport
- **Options**: (a) push + polling/SSE; (b) WebSockets with Channels (+ Redis).
- **Recommendation**: (a) until instant chat is a stated requirement. **Blocks P1**: No (before Phase 7).

## DR-17 PDF engine
- **Options**: WeasyPrint (HTML/CSS templates; system libraries) or ReportLab (code layout; no system libs).
- **Recommendation**: Spike with the payslip in Phase 2/3. **Blocks P1**: No.

## DR-18 Login identifier, email availability and password reset
- **Why**: Not every client may run SMTP; mobile users may lack email.
- **Options**: (a) email as login, SMTP optional, admin-initiated reset as fallback; (b) username + admin-set passwords only; (c) email required.
- **Recommendation**: (a): username-or-email login identifier decided by PO; admin-initiated reset always available; self-service reset when SMTP configured. **Blocks P1**: Yes.

## DR-19 Legal and compliance
- **Questions**: Applicable labor/data-protection rules, payroll statutory requirements, data retention minimums, invoice legal formats and tax rules (per country).
- **Recommendation**: PO provides requirements per target market before Phase 3 (payroll) and Phase 6 (invoices); the initial release carries no tax/statutory logic beyond configurable amounts. **Blocks P1**: No.

## DR-20 Hierarchy model
- **Options**: (a) department tree + single manager per employee; (b) matrix (multiple managers); (c) flat.
- **Recommendation**: (a). **Blocks P1**: Yes.

## DR-21 Branch vs department
- **Options**: (a) independent dimensions; employee has one primary department and branch; (b) branches contain departments.
- **Recommendation**: (a). Confirm whether an employee can work across several branches. **Blocks P1**: Yes.

## DR-22 Release distribution to clients
- **Options**: (a) tarball delivered per release (download from a private location); (b) private package index/apt repo; (c) git pull on the server.
- **Recommendation**: (a). **Blocks P1**: No (needed for P1-K design).

## DR-23 Repository hosting and CI
- **Question**: Where is the repo hosted (GitHub, GitLab, self-hosted)? CI runners (including a macOS runner for iOS tests)?
- **Recommendation**: Hosted Git with a CI service; local scripts as the source of truth so CI is a thin wrapper. **Blocks P1**: No.

## DR-24 Python version
- **Options**: 3.12 (Ubuntu 24.04 system), 3.13, 3.14 (dev machine default; Ubuntu 26.04 may ship 3.13 or 3.14, verify).
- **Recommendation**: 3.12. **Blocks P1**: Yes (pin).

## DR-25 Team size and skills
- **Why**: Determines sequencing and schedule realism; choice of stack with the least maintenance risk.
- **Assumption**: small team (the "small development team" in the brief). **Blocks P1**: No, but estimates stay relative.

## DR-26 Scale targets
- **Assumption**: up to ~500 employees and ~200 concurrent users per installation. Confirm. **Blocks P1**: No.

## DR-27 Mobile attendance details
- **Questions**: GPS capture and geofencing? Selfie? Offline check-in? Web check-in allowed? Mock-location handling? Privacy rules for location data?
- **Recommendation**: Decide in Phase 2 planning. **Blocks P1**: No.

## DR-28 Backup storage responsibility
- **Question**: Who provides off-server backup storage and key custody (client or vendor)? Recommendation: client-controlled storage, administrator holds keys; vendor documents and verifies. **Blocks P1**: No.

## DR-29 Mobile feature scope
- **Question**: Which features are required on mobile versus web-only (catalogue lists a proposal). **Blocks P1**: No.

## DR-30 Meaning of "basic user access history"
- **Options**: (a) login history only; (b) also key actions (audit covers writes); (c) every page/API view logged (large volume).
- **Recommendation**: (a) + audit. **Blocks P1**: No (a is in scope).

## DR-31 Advances/reimbursements and payroll
- **Question**: Are advances recovered via payroll deductions? **Recommendation**: not in the initial release; Finance tracks them, a Payroll "external deduction" source can be added later through an interface. **Blocks P1**: No.

## DR-32 Unpaid leave and payroll
- **Question**: Does approved unpaid leave reduce salary automatically? **Recommendation**: Payroll consumes leave through an optional interface (soft dependency) only if the PO wants it; default is manual/import inputs only. **Blocks P1**: No (before Phase 3).

## DR-33 Phase order
- **Question**: Confirm the proposed order in the roadmap. **Blocks P1**: No.

## DR-34 JavaScript tool versions
- **Question/risk**: npm `latest` shows TypeScript 7.x and Vite 8.x; verify what Expo SDK 58, React Native 0.88, ESLint plugins and test tools support.
- **Recommendation**: Pin versions validated in the P1-A spike. **Blocks P1**: Resolved inside P1-A (not a PO decision unless a compromise is needed).

## DR-35 Data retention and deletion
- **Questions**: Retention periods; can employees/records be permanently deleted (privacy requests)? 
- **Recommendation**: Deactivate by default; define deletion/anonymization policy before Phase 2 (HR data). **Blocks P1**: No.

## DR-36 First administrator and installation bootstrap
- **Options**: (a) CLI bootstrap command creates organization + first admin on the server; (b) web setup wizard on first visit (risk: unauthenticated setup endpoint exposed until used).
- **Recommendation**: (a). **Blocks P1**: Yes (small).

## DR-37 Payroll source precedence
- **Question**: When two sources conflict for the same employee/day, which wins? **Recommendation**: manual > import > Attendance module, always visible. **Blocks P1**: No (Phase 3).

## DR-38 Over-budget expenses
- **Options**: block, warn, or require extra approval. **Recommendation**: warn and flag. **Blocks P1**: No (Phase 5).

## DR-39 Field-level encryption for bank/ID numbers
- **Options**: (a) rely on disk encryption + masking; (b) application-level encryption with key in env (adds key custody and backup concerns).
- **Recommendation**: (a) initially; revisit before Phase 3. **Blocks P1**: No.

---
## Assumptions recorded (used until decided)
| # | Assumption |
|---|---|
| A-01 | Ubuntu 24.04 LTS, nginx, systemd, PostgreSQL 18 are the target server stack. |
| A-02 | Python 3.12, React SPA, Expo SDK 58 are used in plans; plans change if DR-01/02/24 differ. |
| A-03 | Scope model per DR-10(a) and employee/user separation per DR-11(a) in data-model drafts. |
| A-04 | Disabled modules return `403 MODULE_DISABLED`. |
| A-05 | One base currency, one organization timezone, English UI first. |
| A-06 | Up to about 500 employees per installation. |
| A-07 | Attendance is not required by any other module. |
| A-08 | No Redis, no Celery in the baseline. |
