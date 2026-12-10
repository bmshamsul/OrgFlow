# Phase 0 Report

Date: 2026-12-10. Status: documentation complete, awaiting review by the Product Owner and ChatGPT.
No application code, dependencies, infrastructure or migrations were created. Docker was not used.

## 1. What was done
1. **Inspected** the repository (empty git repo, branch `main`, no commits) and the machine (see technology-evaluation.md section 1). Nothing installed or upgraded.
2. **Analyzed** the full scope: dependencies, conflicts, gaps (section 3 below).
3. **Evaluated** the proposed stack against alternatives with current versions from PyPI/npm/vendor sites (technology-evaluation.md).
4. **Documented** product, architecture, ADRs, standards, operations and planning (41 Markdown files plus `.gitignore`; map in README.md).
5. **Reviewed** consistency with scripted checks (section 5).

## 2. Headline recommendations (all PROPOSED; none ACCEPTED)
| # | Recommendation | Differs from PO candidate | Needs approval |
|---|---|---|---|
| 1 | Backend: Python 3.12, Django (6.1, then 6.2 LTS in April 2027), DRF | Refines | DR-02, DR-24 |
| 2 | **Web: React + TypeScript SPA built with Vite, static files served by nginx, instead of Next.js.** Reason: internal authenticated app, no SEO/SSR need; avoids a Node process on every client VPS and a second place enforcing authorization. | **Yes** | DR-01 |
| 3 | Mobile: React Native + Expo SDK 58, one codebase for Android and iOS | No | ADR-003 |
| 4 | PostgreSQL 18 | No | ADR-004 |
| 5 | **No Celery and no Redis in the baseline.** PostgreSQL-backed job queue (Procrastinate candidate) behind a `JobQueue` interface, plus systemd timers. | **Yes** | DR-03, DR-04 |
| 6 | Modular monolith with enforced boundaries, core module set fixed | No | ADR-005 |
| 7 | Monorepo (pnpm workspaces + uv), generated TypeScript API client from OpenAPI | No | ADR-006 |
| 8 | Auth: session cookie (web), opaque rotating tokens (mobile), no JWT | n/a | DR-05 |
| 9 | Module state in DB, registry in code, three gates (API, service, job) | n/a | ADR-008 |
| 10 | Server: Ubuntu 24.04 LTS, nginx, gunicorn + worker under systemd, release symlink upgrades | No | DR-13 |
| 11 | Mobile distribution: one shared store app that takes the server URL | n/a | **DR-06 (important)** |

## 3. Analysis findings: conflicts, risks, missing requirements
1. **Mobile distribution vs self-hosting** is the largest unresolved architectural question. Each client runs its own
   server, but store apps are published by one party. A shared app needs server-URL entry and a push relay story;
   per-client branded apps multiply store/release work. Not addressed in the brief. (DR-06, DR-07)
2. **Push notifications** require third-party gateways (Apple/Google at minimum). Expo's service is simplest;
   direct FCM/APNs conflicts with per-client isolation under a shared app. Payloads limited to type+id (BR-99).
3. **Approvals are foundational**: leave, requisitions, expenses, forms and attendance corrections all need the same
   engine, so it is a Core service built in Phase 2, not part of "Requisitions". Same for files and notifications.
4. **"Employee directory" appears in Organization Management and "Employee profiles" in HR.** Resolved by a Core
   `people` module (basic record) extended by the optional `hr` module.
5. **Reports** have no natural owner: central reports would couple every module. Resolved: each module owns its reports.
6. **Payroll vs Attendance independence** is structural: Payroll owns `AttendanceInput` and a provider interface.
   Open: precedence among sources (DR-37), unpaid leave (DR-32).
7. **Email availability** is unknown, which affects password reset and notification delivery (DR-18).
8. **Locale, currency, language, legal/payroll rules** are unspecified (DR-12, DR-19). The brief does not name a
   country; none was assumed.
9. **Missing details recorded, not invented**: leave type rules (accrual/carry-over), shift model, exact roles,
   quotation/invoice numbering and tax rules, advance/reimbursement mechanics, "department reports" content,
   "basic user access history" meaning, mobile scope per feature, data retention/deletion.
10. **Disabled-module semantics** needed concrete rules (data retained, dependency enforcement, response code, job
    skipping); proposed in BR-12..BR-18 and ADR-008.
11. **Tooling currency risk**: Vite 8, TypeScript 7, Expo SDK 58 (released 2026-10-15) and Xcode 27 are new. Versions
    must be pinned after a compatibility spike (DR-34).
12. **The dev machine has Redis and Docker installed.** Neither is used or required by the design.
13. **Ubuntu 26.04 LTS (April 2026)** exists; sources disagree on its default Python (3.13 vs 3.14). Primary target
    stays 24.04 until validated (DR-13).
14. **Operations documents are unverified** because nothing exists to install; Phase 1 task P1-K makes validation mandatory.

## 4. Items requiring Product Owner approval
**Blocking Phase 1:** DR-01 web framework, DR-02 Django line, DR-24 Python version, DR-05 auth scheme, DR-06 mobile
distribution, DR-10 permission scope model, DR-11 employee/user relation, DR-12 locale/currency/timezone/language,
DR-18 login identifier and reset, DR-20 hierarchy, DR-21 branch/department, DR-36 first-admin bootstrap
(DR-09 low risk). Also the dependency list in Phase 1 plan section 2.

**ADR statuses:** all ten ADRs are PROPOSED. ADR-009 records the deployment model you already confirmed; I did not
mark it ACCEPTED because only the PO may. Please change that status if you agree.

**Other:** confirm the phase order (DR-33), confirm assumptions A-01..A-08, answer open questions DR-19, 25, 26, 27, 28, 29.

Full list with options and consequences: [decision-register.md](decision-register.md).

## 5. Review against the completion criteria
| Criterion | Evidence |
|---|---|
| Product charter | docs/product/product-charter.md |
| Complete initial feature catalogue | docs/product/feature-catalogue.md covers sections 4.1 to 4.15 with IDs |
| Future roadmap | docs/product/product-roadmap.md lists every future item from the brief, kept separate |
| Business rules | docs/product/business-rules.md (SPEC vs ASSUMPTION tagged) |
| Technology evaluation | docs/architecture/technology-evaluation.md |
| Architecture recommendation | architecture-overview.md, module-architecture.md |
| Deployment architecture | deployment-architecture.md, operations docs |
| Conceptual data model | conceptual-data-model.md (no models/migrations created) |
| Security plan | security-architecture.md, testing-strategy.md |
| Development standards | docs/standards/ (5 files) |
| ADRs | docs/adr/ (10 ADRs + index, all with context, problem, options, decision, consequences, risks, status) |
| Kiro project instructions | AGENTS.md, .kiro/memory/ (5 files) |
| Phase 1 plan | phase-1-implementation-plan.md (10 required sections) |
| Assumptions and unresolved decisions | decision-register.md (DR-01..DR-39, A-01..A-08) |

Consistency checks run (scripted, see the transcript of this session):
- All relative Markdown links resolve (after this report was added).
- Every `DR-nn` reference in any file is defined in the decision register.
- Every `ADR-nnn` and `BR-nn` reference resolves.
- `tenant_id`, Docker and microservices appear only as prohibitions or as "not used" notes.
- Payroll's hard dependencies exclude Attendance (module-architecture.md section 2; testing-strategy.md section 4 item 7).
- Module availability and permissions are separate gates in architecture-overview, ADR-007/008, API standards and tests.
- Web, Android and iOS appear in the catalogue, ADRs, Phase 1 plan, testing and security docs.
- No file other than Markdown and `.gitignore` exists in the repository.

Not verified: the operations commands (nothing to run them against), library claims beyond what package registries
reported (for example Procrastinate's production fit, Maestro with Expo SDK 58, Ubuntu 26.04 package versions).
These are flagged for Phase 1/2 spikes.

## 6. Next step
PO review, answers to blocking decisions, then explicit approval to start Phase 1. Until then the repository stays
documentation only. Nothing has been committed to git; the files are untracked so you can review them first.

---
## Addendum (2026-12-10, after the original report; the text above is unchanged)
- The original report states that nothing had been committed. That was true when it was written. The repository now has commit `5a478a9` ("Phase 0 is documented and ready") on `main`, also present on `origin/main`.
- Findings and corrections made in the final review (module taxonomy, authorization semantics, authentication requirements, version pins including the exclusion of TypeScript 7,
  background-job analysis, decision-register reorganization and the milestone-gated Phase 1 plan) are in [phase-0-final-review.md](phase-0-final-review.md).
- Statements in this report that were refined: "Core modules" are now split into platform services and core business capabilities; the minimum PostgreSQL is a project policy (16) above Django 6.1's own minimum (15);
  the TypeScript caveat in finding 11 is resolved (TypeScript ~6.0.3).
