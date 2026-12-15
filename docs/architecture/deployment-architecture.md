# Deployment Architecture

Status: PROPOSED, except the deployment model itself, which is CONFIRMED by the PO: single-client, self-hosted,
direct installation (no Docker, no microservices).

## 1. Model
One independent installation per client organization on the client's own server or a VPS they purchase. Each has its
own application, PostgreSQL database, environment configuration, users, files, backups and (proposed) its own
domain name and TLS certificate. Nothing is shared between installations.

## 2. Server requirements (assumptions; DR-26 to confirm scale)
| Size | Users | vCPU | RAM | Disk | Notes |
|---|---|---|---|---|---|
| Small | up to ~50 | 2 | 4 GB | 60 GB SSD | Single box for everything. |
| Medium | up to ~200 | 4 | 8 GB | 120 GB SSD | Disk depends heavily on file uploads. |
| Larger | ~200-500 | 4-8 | 16 GB | 250 GB+ SSD | Review PostgreSQL tuning and worker counts. |

Network: public IPv4, a DNS name pointing at it (client's DNS; OrgFlow staff do not modify DNS), ports 80/443 open to the
internet, 22 restricted. Outbound: HTTPS for push gateway and OS updates, SMTP if email is used.

Disk sizing rule: database + (average upload volume x retention) x 2 for backups on separate storage.

## 3. Operating system
**Ubuntu 24.04 LTS (x86_64 or arm64)** as the primary supported platform (Python 3.12 from the distribution). Ubuntu
26.04 LTS (released April 2026) is a candidate once validated, since it ships newer Python/PostgreSQL defaults; the
install guide would need the interpreter pinned accordingly. Other distributions are unsupported initially. (DR-13)

## 4. Components on the server
| Component | Role | Managed by |
|---|---|---|
| nginx | TLS termination, serves SPA static files, proxies `/api` to gunicorn, serves protected media via internal redirect, rate limits auth endpoints | systemd (`nginx`) |
| gunicorn + Django | REST API, admin tasks (sync workers; count = 2 x cores + 1, tuned) | systemd (`orgflow-web.service`) |
| Job worker | Runs background jobs (same codebase) | systemd (`orgflow-worker.service`) |
| systemd timers | Scheduled work (reminders, daily maintenance, backup trigger) | systemd (`orgflow-*.timer`) |
| PostgreSQL 18 | Database | systemd (`postgresql`) |
| certbot | Let's Encrypt certificates and renewal | systemd timer |
| File store | `/var/lib/orgflow/media` outside web root | filesystem |

No Redis, no Celery, no Docker, no Node.js on the server in the proposed baseline.

## 5. Filesystem layout (proposal)
```
/opt/orgflow/
  releases/<version>/       # extracted release artifacts (code, venv, web dist)
  current -> releases/<version>   # symlink switched on upgrade/rollback
/etc/orgflow/orgflow.env    # environment configuration, 0600 root:root (never in repo); the directory is 0750 root:orgflow
/var/lib/orgflow/media/     # uploaded files, owner orgflow, 0750
/var/lib/orgflow/backups/   # local backup staging (offsite copy required)
/var/log/orgflow/           # optional; default is journald
```
OS user `orgflow` (no login shell) runs web and worker. The code directory is read-only to that user.

## 6. Environment configuration
Environment variables only (names illustrative; final list in Phase 1 `deploy/orgflow.env.example`):
`ORGFLOW_SECRET_KEY`, `ORGFLOW_ALLOWED_HOSTS`, `ORGFLOW_DB_NAME/USER/PASSWORD/HOST`, `ORGFLOW_MEDIA_ROOT`,
`ORGFLOW_BASE_URL`, `ORGFLOW_EMAIL_*`, `ORGFLOW_PUSH_*`, `ORGFLOW_TIME_ZONE_DEFAULT`, `ORGFLOW_DEBUG=false`.
Secrets are created by the administrator on the server and never committed or transmitted by OrgFlow staff in chat.

## 7. Database
PostgreSQL 18 from PGDG. Local-only listener. Two roles: `orgflow_migrator` (schema changes, used only during
upgrades) and `orgflow_app` (runtime DML; no UPDATE/DELETE on audit tables). Basic tuning from RAM
(`shared_buffers`, `work_mem`, `effective_cache_size`). `pg_trgm` and `citext`-style extensions are created by the
migrator.

## 8. Static and uploaded files
- SPA: `/opt/orgflow/current/web/` served by nginx with long-cache hashed assets and `no-cache` for `index.html`; SPA
  fallback to `index.html`.
- Uploads: never in a static location; `FileStorage` writes under media root; nginx `internal` location serves
  bytes after Django authorizes (`X-Accel-Redirect`). Upload size limit configured in both nginx
  (`client_max_body_size`) and Django.

## 9. HTTPS
Let's Encrypt via certbot (HTTP-01), TLS 1.2+, HSTS after verification, OCSP stapling. Clients with internal-only
servers can supply their own certificate. Mobile apps require valid TLS (no self-signed bypass); an internal CA
requires installing the CA on devices (documented limitation).

## 10. Database migrations
Part of the upgrade procedure: stop worker, backup, run migrations as `orgflow_migrator`, start services, smoke test.
Rule: migrations must be backward compatible with the previous release's code where practical (expand/contract),
so rollback of code is possible without reversing schema. Destructive schema changes are split across two releases.

## 11. Release and upgrade (summary; steps in operations docs)
1. Obtain release tarball + checksum; verify.
2. Backup (database + media manifest).
3. Extract to `releases/<new>`; install locked dependencies into its venv (wheelhouse or index access).
4. Stop worker, put web in maintenance mode if migrations are long, run migrations, switch `current`, restart.
5. Smoke test (`/api/v1/health`, login, module state).
6. Rollback: switch symlink back; restore database backup only if a migration was not backward compatible.
Open: how releases reach clients (manual download, private package server) (DR-22).

## 12. Backups (summary; see backup-and-restore.md)
Nightly `pg_dump` (custom format) + media sync, encrypted, copied off the server, retention policy, quarterly restore
drill. Optional WAL archiving (pgBackRest) for tighter RPO.

## 13. Logging and monitoring
- Logs: structured JSON to journald (`journalctl -u orgflow-web`), nginx access/error logs with rotation.
- Health: `GET /api/v1/health` (liveness: process; readiness: DB reachable, migrations applied).
- Monitoring: baseline is an external uptime check on the health URL (client's choice of tool) plus disk space,
  failed-systemd-unit and backup-freshness checks via a small script run from a timer that logs/alerts by email if
  SMTP is configured. No Prometheus/Grafana stack in the baseline.
- Sentry-style error tracking: optional, not baseline (third-party data exposure and extra infra).

## 14. Mobile distribution (open, DR-06)
| Model | How it works | Trade-offs |
|---|---|---|
| A. One shared store app | App asks for the server address at first launch (or by opening an invite link, which a QR code may encode and the phone's camera or the operating system can open; no in-app QR scanning in Phase 1), stores it, talks to that server. One build, one store listing. | Easiest to maintain; one push credential set; server address entry UX; pins to an HTTPS URL; store listing is OrgFlow-branded. |
| B. Branded app per client | Separate build per client with embedded server URL, name and icon, and own store accounts or enterprise distribution. | Better client branding, simpler login UX; much heavier release work per client (build, review, accounts, push credentials per client), conflicts with a small team. |
| C. Hybrid | Shared app by default; branded builds as a paid add-on. | Keeps A as the base. |
Recommendation: A for the initial release, with server-URL configuration and invite deep links (QR codes may encode them; no in-app scanning in Phase 1), C later if a client
requires it. Needs PO decision because it affects push credentials, support effort and the store accounts.

## 15. What this deployment deliberately omits
HA/clustering, auto-scaling, containers, Kubernetes, infrastructure-as-code frameworks, managed cloud services. Scripts in
`deploy/` are plain shell and templates to run on the server by the administrator.

## 16. Risks
| Risk | Mitigation |
|---|---|
| Each client is a snowflake server | One documented install procedure, one release artifact, a checklist script that verifies the install. |
| Upgrades are manual and error-prone | Scripted upgrade (`deploy/upgrade.sh`) with backup + verification; rehearse on staging. |
| Clients neglect backups/updates | Backup-freshness check; maintenance guide; support agreement (business decision). |
| Single server = single point of failure | Documented restore RTO; optional replica/warm standby is future. |
