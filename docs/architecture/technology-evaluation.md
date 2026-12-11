# Technology Evaluation

Status: PROPOSED. Nothing here is approved. Versions were checked on 2026-12-10 (PyPI, npm, vendor sites). Re-check
at scaffolding time (Phase 1, step 1) because the ecosystem moves.

## 1. Development environment inspected (2026-12-10)
| Item | Found | Notes |
|---|---|---|
| OS | macOS 27.2.1, arm64 | Development machine only; production is Linux. |
| Repo | `/Users/shamsul/Developments/OrgFlow`, git initialized, branch `main`, no commits | Empty before Phase 0 docs. |
| Git | 2.54.0 | Identity configured. |
| Python | 3.14.5 default; 3.12.13 and 3.13.13 also installed | Django 6.1 supports 3.12 to 3.15. |
| uv | 0.11.16 | Fast Python/venv/lock tool (candidate; DR-24/ADR-001). |
| Node / npm | v24.15.0 / 11.14.1 | Node 24 LTS satisfies Expo 58, Vite 8 and react-router; 24.24 is the latest patch (not applied). See section 2a. |
| pnpm / yarn | 9.15.4 / 1.22.22 | pnpm 9.15.4 proposed for the workspace (ADR-006); npm `latest` is 12.28.0 but no upgrade is needed. |
| PostgreSQL | 18.3 (Homebrew), running | Matches the proposed production version. |
| Redis | 8.6.3 (Homebrew), running | Installed but NOT in the proposed baseline (section 7). |
| Kiro CLI | 2.30.0 | `kiro` binary not on PATH; `kiro-cli` is. |
| Xcode / Android Studio | Present in /Applications | `xcodebuild` is not active (command line tools selected). Needed only for iOS builds, which are deferred beyond Phase 1; Android Studio is what Phase 1 mobile builds use. |
| nginx | Not installed | Not needed in Phase 0/early dev; Vite dev server and Django dev server suffice locally. |
| Docker | Installed (29.5.2) | Present on the machine; **not used and not to be used by this project**. |
| Java, watchman, adb | Not found | `watchman` helps React Native Metro on macOS; install only if needed. |

Nothing was installed or upgraded.

## 2. Current stable versions found
| Package | Version | Python/Node requirement |
|---|---|---|
| Django | 6.1.4 (6.0.11; 5.2.20 LTS; 6.2 LTS due Apr 2027) | Python >= 3.12 |
| djangorestframework | 3.18.3 | Python >= 3.10 |
| drf-spectacular | 0.30.0 | OpenAPI 3 generation |
| psycopg | 3.3.10 | |
| gunicorn | 27.0.1 | |
| argon2-cffi | 25.1.0 | |
| openpyxl | 3.1.5 | Excel read |
| WeasyPrint | 70.0 | PDF candidate |
| Procrastinate | 3.12.0 | Python >= 3.11, PostgreSQL 15+ (docs say 13+/15+), Django integration |
| import-linter | 2.17 | Boundary enforcement |
| pytest-django | 4.14.0 | |
| Next.js | 16.5.1 | Node >= 20.9 |
| React | 19.3.1 on npm `latest`; **Expo SDK 58 pins 19.3.0** | Use 19.3.0 everywhere (section 2a). |
| Vite | 8.4.2 (npm `latest`) | Node ^20.19 or >=22.12. |
| Expo SDK | 58 (npm `expo` 58.1.x), React Native 0.88, released 2026-10-15, built for iOS 27 | |
| TypeScript | npm `latest` is 7.0.2; **Expo SDK 58 template pins ~6.0.3** | TypeScript 7 is **not** compatible with typescript-eslint (peer `<6.1.0`). Use ~6.0.3 (section 2a). |
| Node LTS | 24.x installed; 26.x also LTS | |

Version caveats: Django version line is a decision (DR-02). Do not take npm `latest` blindly: section 2a records what was verified and what changes
as a result.

## 2a. Compatibility verification (2026-12-10, review)
Method: `npm view` metadata (engines, peerDependencies, dist-tags), Expo SDK 58 `bundledNativeModules.json` and template, PyPI classifiers and `requires_python`,
Django 6.1 documentation, Procrastinate documentation. The installed developer tools were not changed.

| Area | Finding | Consequence |
|---|---|---|
| Python | Django 6.1.4 requires >= 3.12 and lists 3.12 to 3.15. Installed: 3.12.13, 3.13.13, 3.14.5 (system default). | **Pin 3.12** through `.python-version` and uv. The project does not depend on the machine default, and the default is left untouched. |
| Django | 6.1.4 current. Supports PostgreSQL **15+** (docs), psycopg 3.1.12+. | Project minimum PostgreSQL stays 16 (stricter, policy choice). PostgreSQL 18.3 installed is fine. |
| DRF | 3.18.3 classifiers list Django 6.0 and 6.1. | OK. |
| drf-spectacular | 0.30.0 classifiers list Django up to **6.0**, Python 3.14; requires Django >= 2.2. | **Risk**: not officially declared for Django 6.1. P1-A spike must generate the schema on 6.1; fallback is Django 5.2 LTS (DR-02). |
| psycopg / argon2-cffi | 3.3.10 and 25.1.0 support Python 3.12 to 3.14. | OK. |
| Procrastinate | 3.12.0, Python >= 3.11, PostgreSQL 15+ per README, Django integration documented. Django 6.1 compatibility not declared in metadata. | Phase 2 spike (background-jobs.md section 7). |
| Node.js | Expo 58: `^22.13 \|\| ^24.3 \|\| ^26`; React Native 0.88: `^22.13 \|\| ^24.3 \|\| >=26`; Vite 8.4: `^20.19 \|\| >=22.12`; react-router 8.5: `>=22.22`; Next 16: `>=20.9`. LTS lines on nodejs.org: 22.24, 24.24, 26.15. Installed: **24.15.0**. | Node 24 satisfies every tool. Installed 24.15 is behind the 24.24 patch release; updating is a developer choice and is **not** done here. Pin `engines.node ">=24.3 <25"` (revisit when 26 is adopted). |
| pnpm | Installed **9.15.4**; npm `latest` is 12.28.0. Expo documents pnpm monorepo support and automatic Metro configuration (SDK 52+). | Keep the installed 9.15.4; record it in `packageManager`. Spike in P1-A: Metro with pnpm's default isolated layout (fallback `node-linker=hoisted`). Upgrading pnpm is not required. |
| React | Expo SDK 58 pins **react / react-dom 19.3.0**; React Native 0.88 peer `react ^19.3.0`. npm `latest` is 19.3.1. | Pin **19.3.0** in web and mobile so the workspace has one React version (avoids duplicate-React errors and renderer mismatches). |
| React Native / Expo | `expo` 58.1.2 is npm `latest` (SDK 58, RN 0.88.2, released 2026-10-15). SDK 59 exists only as a canary (RN 0.89). | Stay on SDK 58. Do not use canaries. |
| **TypeScript** | npm `latest` is **7.0.2**. Expo SDK 58 template pins `typescript ~6.0.3` (6.0.3 is the newest 6.0). typescript-eslint 8.75 peer `>=4.8.4 <6.1.0`. openapi-typescript 7.13 peer `^5.x`. @hey-api/openapi-ts 0.99 peer `>=5.5.3 \|\| >=6.0.0`. | **TypeScript 7 is excluded.** Pin **~6.0.3** (the version Expo's template and typescript-eslint support). openapi-typescript's peer range stops at 5.x: P1-A spike checks it with 6.0.3; fallback `@hey-api/openapi-ts` (declares 6.x) or `orval`. |
| Vite | 8.4.2; engines Node ^20.19 or >=22.12. `@vitejs/plugin-react` 6.3.1 peers `vite ^8`. Vitest 5.1.2 peers vite `^6.4 \|\| ^7 \|\| ^8`. | Vite 8 with plugin-react 6 and Vitest 5 is a consistent set. |
| ESLint | 10.16.0; typescript-eslint 8.75 supports ESLint `^8.57 \|\| ^9 \|\| ^10`; eslint-plugin-react-hooks accepts ESLint 10. | OK with TypeScript ~6.0.3. |
| Testing libraries | Playwright 1.65.2; React Native Testing Library 14.1.1 (react-native >= 0.78, react >= 19, jest >= 29); jest-expo 58.0.16 (jest 29 or 30). | OK. E2E mobile tool (Maestro/Detox) still needs the spike. |
| Xcode / Android | Xcode.app and Android Studio present; `xcode-select` points to command line tools only. SDK 58 targets iOS 27 and needs a recent Xcode. | Selecting the full Xcode is needed only when iOS is scheduled; it is **not** a Phase 1 prerequisite (iOS deferred, decision register Part H). |

Resulting pins to be confirmed in the P1-A spike (all PROPOSED): Python 3.12; Django 6.1.x; DRF 3.18.x; drf-spectacular 0.30.x (verified in spike); psycopg 3.3.x; Node 24 LTS (installed 24.15.0);
pnpm 9.15.4; React 19.3.0; TypeScript ~6.0.3; Vite 8.4.x; Expo SDK 58 with RN 0.88.2; ESLint 10 and typescript-eslint 8.75.x. None of these versions has been installed. The finalized dependency list with companions and the lockfile rules is in the Phase 1 plan section 2.4; spikes S1 to S8 in the P1-A card test every compatibility claim that metadata alone does not prove.

## 3. How to read each evaluation
Each section lists: suitability, advantages, disadvantages, alternatives, maintenance, deployment, client
compatibility, recommendation.

## 4. Backend: Python + Django + Django REST Framework
- **Suitability**: Mature batteries-included stack: ORM, migrations, auth hooks, admin, forms/validation, security
  middleware. Fits a data-heavy business application and a small team. Django's migration system and ORM are a good match for a
  modular monolith with relational data. The PO proposed it.
- **Advantages**: Long support windows; large ecosystem; strong security defaults (CSRF, XSS escaping, SQL
  parameterization, password hashers); DRF has permissions, throttling, pagination; drf-spectacular generates the
  OpenAPI schema used for typed clients; Excel/CSV/PDF libraries are plentiful in Python.
- **Disadvantages**: Django apps default to cross-app model imports (boundaries need discipline plus tooling).
  Sync-first (fine at the target scale). DRF is in maintenance mode, not rapid innovation.
- **Alternatives**: FastAPI + SQLAlchemy (more assembly, no built-in migrations/admin/auth; more code to own);
  NestJS/TypeScript (one language across stack, but weaker for payroll/Excel/PDF tooling and no equivalent of
  Django's batteries); Spring Boot/Go (heavier or less productive for this scope and team).
- **Maintenance**: Predictable upgrades. Django 6.1 mainstream support ends April 2027, extended Dec 2027; 6.2 LTS
  arrives April 2027 (support to April 2030). 5.2 LTS has extended support to April 2028.
- **Deployment**: gunicorn behind nginx under systemd. No special runtime beyond Python and system libraries.
- **Client compatibility**: Language-agnostic REST + OpenAPI.
- **Recommendation**: **Python 3.12, Django, DRF, drf-spectacular, psycopg 3, Argon2.** Django line: start on 6.1.x,
  plan the upgrade to 6.2 LTS in Q2 2027, OR start on 5.2 LTS. Recommendation: **6.1 then 6.2 LTS**, because starting
  on the line that becomes LTS avoids a downgrade-style path and Phase 1 will end near April 2027. 5.2 LTS is the safe
  alternative if the PO prefers no framework upgrade during Phase 1-2. (DR-02)
- Python 3.12 is recommended as the floor and the pinned version because Ubuntu 24.04 LTS ships it, Django 6.1
  supports it, and the dev machine has it. Python 3.13 is equally viable (DR-24).

## 5. Web frontend: React, TypeScript; Next.js vs Vite SPA
This is the area where the proposal is challenged.

- **What OrgFlow needs**: an authenticated, internal, form-and-table-heavy application. No SEO, no public marketing
  pages, no anonymous high-traffic pages. All data comes from the REST API.
- **Next.js**: Strengths are server rendering, routing and a large ecosystem. For this app, server rendering buys
  little. Costs: a Node.js runtime process to install, patch and supervise on every client's VPS (or a static export,
  which gives up most Next.js features), a second server-side layer where auth/session handling can diverge from
  Django, and frequent major releases (16.x now) with a heavier upgrade cost for a small team. Next.js route handlers
  and server actions create a second place to enforce authorization, which conflicts with "security enforced on the
  backend".
- **Vite + React SPA**: static build files served by nginx. No Node runtime in production. One authorization
  authority (Django). Simple upgrades. Loses SSR/file-based routing conveniences (use React Router or TanStack Router).
- **Alternatives**: Vue/Svelte/Angular (no benefit; React shares skills and types with React Native).
- **Maintenance**: SPA tooling is smaller and easier to keep current. TypeScript across web and mobile gives shared
  generated API types.
- **Deployment**: SPA = copy `dist/` to a directory nginx serves. Next.js = additional systemd unit, Node on server,
  or static export.
- **Client compatibility**: both use the same REST API. Neither shares UI components with React Native; they share
  generated types, validation schemas and API client code.
- **Recommendation**: **React + TypeScript SPA built with Vite, served as static files by nginx** (TanStack Query for
  server state). Fallback if the PO wants Next.js: use it in static-export mode with no server features, documented
  as an explicit constraint. The PO proposed Next.js; this recommendation requires explicit approval (DR-01).

## 6. Mobile: React Native + Expo (TypeScript)
- **Shared codebase for Android and iOS?** Yes. A single React Native codebase handles the screens in the catalogue
  (forms, lists, check-in with location/camera, push, secure storage, file upload, PDF/payslip viewing). Native code
  is needed only for unusual hardware; none is in scope. Roughly 90%+ code sharing across Android/iOS is realistic.
  Limits: platform-specific behavior for push, background location, permissions and store review still needs testing
  on both platforms.
- **Advantages**: One team and language (TypeScript) with web; Expo provides managed build tooling, secure store,
  notifications, camera, location, file system, OTA updates (optional); Expo Router for navigation.
- **Disadvantages**: Expo SDK upgrades arrive about every 4 months (SDK 55, 56, 57, 58 in 2026) and need regular
  maintenance; Apple/Google store accounts, review and signing are unavoidable; native module compatibility must be
  checked per library.
- **Alternatives**: Flutter (different language, no sharing with web, strong UI); native Kotlin + Swift (two codebases,
  highest cost); PWA only (weak iOS push/background/geolocation, conflicts with first-class mobile requirement).
- **Maintenance**: Pin one Expo SDK (58) and upgrade deliberately, not every release. Budget time per SDK upgrade.
- **Deployment**: Build with EAS Build (Expo's cloud service, free/paid tiers) or locally with Xcode and Android Studio
  (both present here). Distribution model affects the architecture significantly: see DR-06 (one shared store app
  where the user enters the server URL vs one branded build per client) and DR-07/DR-08 (push delivery, build service).
- **Client compatibility**: REST API with bearer tokens; tokens in Keychain/Keystore.
- **Recommendation**: **React Native + Expo SDK 58 + TypeScript + Expo Router.** Use the managed workflow with
  config plugins; avoid ejecting. Do not share UI components with web; share generated types/API client.

## 7. Database: PostgreSQL
- **Suitability**: Relational data with constraints, transactions, JSON where needed, strong indexing, partial
  unique indexes, row locking for document numbering, trigram search. Single instance per client is easy to operate.
- **Advantages**: Mature, free, excellent Django support (psycopg 3), good backup tooling (`pg_dump`, `pg_basebackup`,
  WAL archiving), can host the job queue too.
- **Disadvantages**: Must be installed, tuned and backed up by the operator on each VPS.
- **Alternatives**: MySQL/MariaDB (acceptable, fewer advanced features; Django works), SQLite (not for concurrent multi-user
  business data), managed cloud DB (contradicts "own server" unless the client chooses it).
- **Maintenance**: Annual major versions, 5-year support each; minor updates through apt.
- **Deployment**: PGDG apt repository, local socket or localhost.
- **Recommendation**: **PostgreSQL 18** (dev already on 18.3; Ubuntu 26.04 ships 18; PGDG provides it on 24.04).
  Minimum supported 16. Test against the version in production. (ADR-004)

## 8. API: REST
- **Recommendation**: **REST + JSON, `/api/v1`, OpenAPI 3 via drf-spectacular.** Simple, cacheable, debuggable,
  trivial to consume from React and React Native, easy to test. GraphQL adds a schema/authorization surface that is hard to
  secure per-field (payroll) and unnecessary here. gRPC/tRPC unsuitable for browsers + mobile + future public API.
- Details in [api-standards.md](../standards/api-standards.md) and ADR-010.

## 9. Authentication library choices
- Django sessions (web) and custom opaque DB-backed tokens (mobile). Rationale in security-architecture.md.
- SimpleJWT evaluated: widely used but stateless access tokens conflict with immediate revocation and
  freshness of module/permission state; blacklisting reintroduces DB lookups. Not recommended.
- Third-party identity (Keycloak, Auth0) rejected: extra infrastructure/cost per self-hosted install.
- Custom code needed is small (token model, rotation, reuse detection) but security-sensitive. Mitigation: dedicated
  tests and review; alternative is `django-oauth-toolkit` (adds OAuth complexity not needed). (ADR-007, DR-05)

## 10. Background processing: Celery? Redis?
Needs (all later than Phase 1): payroll runs, import processing, PDF generation, push/email delivery, reminders,
scheduled jobs.

| Option | For | Against |
|---|---|---|
| **A. PostgreSQL-backed queue (Procrastinate) + systemd timers** | No extra service; one backup includes jobs; transactional enqueue (job exists only if data committed); Django integration; fits a small VPS. | Smaller community than Celery; PostgreSQL LISTEN/NOTIFY and a long-lived worker connection; throughput lower than Redis (irrelevant at this scale). |
| B. Celery + Redis | Most widely known; rich features. | Two more services per client (broker, beat), more configuration, more failure modes, Redis persistence/backup questions. |
| C. Django's built-in tasks framework (6.x) + `django-tasks` DB backend | Closest to the framework. | Backend package is pre-1.0 (0.13); worker/scheduling story still maturing. |
| D. systemd timers + management commands only | Zero dependencies. | No retries/queueing/visibility; poor for user-triggered work like imports. |

- **Recommendation**: **Option A**, wrapped behind a `JobQueue` interface so it can be swapped for Celery/Redis if
  real needs appear. Not blocking Phase 1 (no background work needed there); decide before Phase 2. (ADR-005, DR-03)
- **Redis**: Not justified by any initial requirement. Possible later triggers: real-time messaging fan-out
  (Channels), heavy caching. Not in baseline. Local Redis on the dev machine should not be depended on. (DR-04, DR-16)

## 11. Real-time messaging transport (later phase)
Messaging is Phase 7. Options: polling with push notifications (simplest, adequate for small organizations), SSE
(one-way, simple, works through nginx), WebSockets via Django Channels (needs ASGI and usually Redis). Recommendation:
start with push + short polling/SSE; decide on WebSockets only if the PO requires instant chat (DR-16).

## 12. Push notifications
Options: Expo Push Service (simple, free, goes through Expo's servers; third-party sees device tokens and message
payloads); direct FCM + APNs (no third party besides Google/Apple, more setup, per-client credentials if per-client
apps). BR-99 limits payloads to type + id so third-party exposure is minimal. Recommendation depends on DR-06; if
a shared store app is used, the Expo Push Service is the practical default. (DR-07)

## 13. Reverse proxy and process manager
- nginx: standard, well documented, supports `X-Accel-Redirect`, `limit_req`, static SPA hosting. Recommended.
- Caddy: automatic HTTPS is attractive; lacks the same `X-Accel-Redirect` semantics (has `X-Sendfile`-like
  options). Reasonable alternative if the operator prefers it (DR-14).
- systemd for process supervision (no Docker). gunicorn as WSGI server (sync workers).

## 14. Import and PDF libraries
- Excel/CSV: `openpyxl` (read-only mode, no macros, no formula evaluation) and Python `csv`. Reject `.xlsm`.
- PDF (quotations, invoices, payslips): WeasyPrint (HTML/CSS templates, needs Pango system libs) vs ReportLab
  (code-driven layout, no system libs). Defer to the Phase 2/3 spike; payslip is the first PDF. (DR-17)

## 15. Repository: monorepo vs separate
Summary: **monorepo**. Rationale and layout in [repository-strategy.md](repository-strategy.md) (ADR-006).

## 16. Application architecture
Summary: **modular monolith**, enforced boundaries. Rationale in [architecture-overview.md](architecture-overview.md)
(ADR-005 is the architecture ADR; the job queue decision is recorded inside it as a sub-decision).

## 17. Recommended stack summary
| Layer | Recommendation | Approval |
|---|---|---|
| Language/runtime | Python 3.12 | DR-24 |
| Backend | Django 6.1 -> 6.2 LTS, DRF 3.18, drf-spectacular, psycopg 3 | DR-02 |
| Web | React + TypeScript SPA via Vite, static files on nginx | DR-01 |
| Mobile | React Native + Expo SDK 58 + Expo Router, TypeScript | ADR-003 |
| Database | PostgreSQL 18 (min 16) | ADR-004 |
| Jobs | PostgreSQL-backed queue (Procrastinate candidate) + systemd timers | DR-03 |
| Redis | Not in baseline | DR-04 |
| API | REST /api/v1 + OpenAPI | ADR-010 |
| Auth | Session cookie (web), opaque rotating tokens (mobile) | DR-05 |
| Repo | Monorepo, pnpm workspaces for JS, uv for Python | ADR-006 |
| Server | Ubuntu 24.04 LTS (26.04 LTS validated later), nginx, systemd, gunicorn | DR-13 |

## 18. Dependency policy
New runtime dependencies need a line in an ADR or the Phase plan: what it does, license, maintenance status, size,
alternative. Dev-only tooling (ruff, pytest, import-linter, ESLint, Vitest) is listed in the Phase 1 plan and approved
with it.
