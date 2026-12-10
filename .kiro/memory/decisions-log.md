# Decisions Log (memory summary)

Authoritative ADRs: docs/adr/. Open items: docs/planning/decision-register.md. Never edit history; supersede with a new dated entry.

## 2026-12-10: Phase 0 recommendations (all PROPOSED; none ACCEPTED)
| ADR | Recommendation | Differs from PO's candidate? |
|---|---|---|
| 001 | Python 3.12, Django (6.1 then 6.2 LTS), DRF, drf-spectacular | No |
| 002 | React + TypeScript SPA built with Vite, static files on nginx | **Yes** (instead of Next.js) |
| 003 | React Native + Expo SDK 58, one codebase for Android/iOS | No |
| 004 | PostgreSQL 18 (min 16) | No |
| 005 | Modular monolith; PostgreSQL-backed job queue, no Redis/Celery in baseline | **Yes** (Celery/Redis not adopted) |
| 006 | Monorepo with pnpm workspaces + uv | No |
| 007 | Session cookies (web) + opaque rotating tokens (mobile); scoped RBAC | n/a |
| 008 | Module registry in code, state in DB, API/service/job gates | n/a |
| 009 | Single-client self-hosted, systemd + nginx (model CONFIRMED by PO; ADR still PROPOSED pending PO sign-off) | No |
| 010 | REST /api/v1 + OpenAPI, uniform error shape | No |

## Confirmed by PO (master prompt, 2026-12-10)
Single-client self-hosted; no multi-tenancy; no Docker; no microservices; Web+Android+iOS in the roadmap; Payroll independent of Attendance; module availability separate from permissions.
