# Architecture (memory summary)

Detail: docs/architecture/. Everything below is PROPOSED until the matching ADR is ACCEPTED.

- Modular monolith: one Django backend, one PostgreSQL DB, local file store behind `FileStorage`, worker process (same code) for jobs.
- Core modules (always on): organization, accounts, people, modules, audit, files, notifications, approvals.
- Optional modules: hr, attendance, leave, payroll, requisitions, tasks, projects, finance, sales, announcements, messaging, documents, calendar, forms. Reports live inside each owning module.
- Hard dependency example: leave -> approvals. Payroll hard-requires people only; Attendance is an optional input source via `AttendanceInputProvider`.
- Boundaries: other modules import only `<module>.interface`; no FKs between optional modules (IDs only); import-linter in CI.
- Request pipeline: authenticate -> module/feature gate -> permission -> scope-aware object lookup (404 if out of scope) -> service -> audit.
- Auth: web session cookie + CSRF (same origin via nginx); mobile opaque access + rotating refresh tokens in Keychain/Keystore; Argon2id.
- API: REST `/api/v1`, OpenAPI, error shape `{error:{code,message,details,request_id}}`, `/me` bootstrap returns permissions + enabled modules.
- Server: Ubuntu 24.04, nginx, gunicorn + worker under systemd, PostgreSQL 18, Let's Encrypt; releases in `/opt/orgflow/releases/<v>` + `current` symlink; no Docker, no Redis, no Node on server.
- Repo: monorepo (backend/, web/, mobile/, packages/api-client, deploy/, scripts/, docs/). Not scaffolded yet.
- Data model: no `tenant_id`; single Organization row; UUIDv7 keys; audit append-only.
- Future SaaS: documentation only (architecture-overview.md section 11).
- Dev environment (2026-12-10): Python 3.12/3.13/3.14, uv, Node 24, pnpm 9, PostgreSQL 18.3, Redis 8.6 (unused), Kiro CLI 2.30.0, Xcode + Android Studio present. Nothing installed or changed.
