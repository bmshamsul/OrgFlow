# Open decisions for the Product Owner

Prepared 2026-12-23 by Kiro from `decision-register.md` (Parts B to I), `AGENTS.md` and `.kiro/memory/decisions-log.md`.
Nothing here is a decision. Only the PO decides; an answer is recorded in `decision-register.md` Part H, and only the PO marks an ADR ACCEPTED.

Two kinds of item:
- **Built on assumption:** work exists that follows a Kiro assumption the PO never explicitly confirmed. A "yes" records the assumption as decided; a "no" means rework.
- **Open:** nothing depends on it yet, or no recommendation exists.

Items the PO already settled (DR-07, DR-29, DR-33, DR-45, DR-47) are marked in the register and are not repeated here, except the one reconfirmation noted under DR-07.

## A. Built on assumption

| ID | Question | Kiro's recommended answer | What it blocks |
|---|---|---|---|
| DR-03 / DR-04 / DR-46 | Is the in-house PostgreSQL job queue (no Redis, no Procrastinate library) the approved background-job design? | Yes. It runs reminders, push and periodic tasks today; no extra service. | ADR-005 Decisions 2 (jobs); nothing else. |
| DR-07 (reconfirm only) | Do you still accept one shared Firebase key for all installations, now that its risk is described accurately (a key holder can send any text to any device token they hold)? | Accept, and use a push-only service-account key; per-client builds stay the later fix. | Nothing built; ADR-003. The 2026-12-15 16:24 decision stands, the reconfirmation was requested in Part H (Kiro note). |
| DR-08 | Are local builds on the PO's machine the mobile build pipeline for now (EAS later)? | Yes. | Release process; ADR-003. |
| DR-13 / DR-14 | Is Ubuntu 24.04 LTS with nginx the production server stack? | Yes. | The VM install rehearsal and go-live (postponed by the PO 2026-12-13); ADR-009. |
| DR-15 | Are uploaded files stored on the server's local disk behind the `FileStorage` interface? | Yes. Object storage can be added later behind the same interface. | Nothing now; backups and disk sizing in the deployment guide. |
| DR-16 | Is messaging polling plus push (no websocket server)? | Yes. Revisit only if chat feels slow in real use. | ADR-005 (seams). |
| DR-17 | Is the in-house PDF writer (no WeasyPrint or ReportLab) the PDF engine? | Yes. It now draws logos, fonts and layouts for every printed document (ADR-012). | ADR-012; non-Latin characters in PDFs still print as `?`. |
| DR-22 | Is a tarball per release the way releases are delivered? | Yes. | Release signing (I-6), go-live. |
| DR-23 | Where is CI hosted? The repository is on GitHub, but CI runs only as local scripts (`scripts/ci.sh`). | Keep local scripts as the source of truth; add GitHub Actions later if wanted. | Automatic checks on pull requests. |
| DR-25 / DR-26 | Is the target about 500 employees and 200 concurrent users per installation? | Yes. Performance tests already run at this size. | Capacity advice to clients. |
| DR-27 | Are the attendance details as built (optional GPS and geofence that only flags, no selfie, no offline check-in)? | Yes. | Attendance changes; PO approved only the GPS library (DR-47). |
| DR-30 | Is "basic user access history" login history plus the audit log, visible to organization-scope holders only? | Yes. | Nothing. |
| DR-31 | Are advances repaid by recording a repayment in Finance, with no automatic payroll deduction? | Yes. Keeps Payroll independent of Finance. | Payroll and Finance integration. |
| DR-32 | Does unpaid leave reduce salary automatically? | Yes, as built. Recorded with the 2026-12-15 payroll assumptions; never answered in words. | Payroll accuracy for clients. |
| DR-37 | Is payroll source precedence manual, then import, then Attendance? | Yes, shown per run. | Payroll rules. |
| DR-38 | Are over-budget expenses flagged, not blocked? | Yes. | Finance rules. |
| DR-39 | Are bank and national ID numbers protected by disk encryption and masking, without field-level encryption in the application? | Yes for now; revisit before real client payroll data. | A security review item. |
| DR-41 | Is the refresh-token grace window none (strict reuse detection)? | Yes. | Mobile sign-in behaviour after a lost network reply. |
| DR-44 | Are the leave rules as built (calendar leave year, half days, carry-forward cap, no negative balance unless allowed, weekly offs and holidays excluded)? | Yes. Listed in `phase-2-implementation-plan.md`. | Leave behaviour for clients. |

(DR-44 to DR-46 live in `phase-2-implementation-plan.md`, not in the register tables.)

Also built on assumptions the PO has not yet confirmed (see Part H rows marked "to confirm"):
the Documents rules of 2026-12-21 05:45 (superiors get View only, confidential folders included, 10 MB limit),
the onboarding rules of 2026-12-21 08:12 and 08:52 (completion notes, "not needed" closing),
the responsible-person rule for notifications of 2026-12-21 21:09 (narrowest scope level; two holders at the same level are both told),
the installable web app proposal of 2026-12-22 23:28 (postponed),
the two-step "or kitchen" wording of 2026-12-23 09:15 (possibly "passkey"),
and the dotted-line manager proposal of 2026-12-14 (needs confirmation after testing).

## B. Open (no decision, no recommendation or nothing built)

| ID | Question | Kiro's recommended answer | What it blocks |
|---|---|---|---|
| DR-19 | Which labor, payroll, tax, data-protection and invoicing rules apply in your markets (starting with Bangladesh)? | PO or a local advisor supplies them; Kiro builds only configurable amounts until then. | Statutory payroll, tax and invoice formats; client go-live. |
| DR-28 | Who provides off-server backup storage and holds the encryption keys? | The client, with the administrator holding keys (documented in the backup guide). | Production backups; go-live. |
| DR-35 | How long is data kept, and how are deletion or anonymization requests handled? | Deactivate by default; set retention periods with a legal check (see DR-19). | HR data in production. |
| DR-43 | Who installs, upgrades, maintains and supports client servers (vendor, client, partner, or by tier)? | No recommendation: a business and liability choice. Guides assume the client can run it alone. | Final operations documents; go-live. |

Other questions still open in Part I of the register: I-1 to I-9 (grant ceiling, branch scope check, audit severity, temporary password expiry, additive-only migrations, signed release tarballs, `age` for backups, `pytest-cov`, the independent human reviewer). The PO said on 2026-12-13 that I-9 is not pursued now.

## C. ADRs with status PROPOSED

Kiro never marks an ADR ACCEPTED. For each one the PO can reply "accept" or "reject".

| ADR | What it decides | Code already follows it? |
|---|---|---|
| 001 Backend technology | Python 3.12, Django, DRF, PostgreSQL. | Yes. Python 3.12 and the Django line were approved (DR-24, DR-02). |
| 002 Web frontend technology | React + TypeScript SPA built with Vite, served by nginx. | Yes. Approved as DR-01. |
| 003 Mobile technology | One React Native / Expo codebase for Android and later iOS; Phase 1 is Android only. | Yes. Pins approved as DR-34. |
| 004 Database | PostgreSQL 18 (minimum 16), application-generated UUIDv7 keys, money as `numeric`, UTC timestamps. | Yes. |
| 005 Application architecture | Modular monolith (Decision 1); jobs and infrastructure seams (Decisions 2 and 3, still open). Acceptance scope limited to Decision 1. | Yes for Decision 1. Decision 2 follows an in-house queue, not the library named in the ADR (see DR-03). |
| 006 Repository strategy | One repository (Option 1) with a committed OpenAPI schema and a generated TypeScript client; hosting and CI platform are DR-23. | Yes. |
| 007 Authentication and authorization | Session cookie for web, rotating opaque tokens for mobile, roles with scopes (DR-05, DR-10). | Yes. The choices were approved 2026-12-12; the Owner level and sensitive-level rules extend it. |
| 009 Deployment model | One self-hosted installation per client, Ubuntu, nginx, systemd, no Docker. The model is confirmed; operating details are recommendations. | Yes for the model. Install scripts exist but are not yet run on Ubuntu 24.04. |
| 010 API strategy | REST + JSON under `/api/v1` with an OpenAPI 3 schema from drf-spectacular, one error shape and a minimum mobile app version check. | Yes. |
| 011 Phone file viewer libraries | `react-native-pdf`, `react-native-blob-util`, `expo-video`, `expo-audio` for opening files on Android. | Yes. The PO approved a viewer library on 2026-12-21 05:45. |
| 012 Print designs | A `printing` platform service and an extended in-house PDF engine for company-wide print designs with versions. | Yes. Decided 2026-12-21 13:13 and 19:23; built through D1 to D3. |

ADR-008 is already ACCEPTED (scope limited to DR-40a, DR-40b and DR-09).
