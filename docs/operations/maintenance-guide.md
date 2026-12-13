# Maintenance Guide

Status: PROPOSED. Not executed yet; validated in Phase 1 (task P1-K).

## 1. Routine tasks
| Frequency | Task |
|---|---|
| Daily (automated) | Backup, backup copy offsite, health check, disk check, log rotation. |
| Weekly | Review `journalctl -p warning -u 'orgflow-*'`, failed jobs list in admin, backup freshness report, free disk. |
| Monthly | Apply OS security updates and reboot if needed (in a maintenance window), check certificate expiry (certbot timer), review user accounts and role assignments with the client's Organization Manager. |
| Quarterly | Restore drill, review PostgreSQL size/bloat, dependency/security advisories for the installed release. |
| Yearly | Plan PostgreSQL major/OS LTS upgrade as needed, rotate secrets per policy. |

## 2. Monitoring (baseline)
- External uptime check on `/api/v1/health` (client's tool of choice).
- Local timer script checks: disk usage > 80%, failed systemd units, backup older than 26 h, certificate expiring < 14 days, queue backlog size; reports via email if SMTP is configured, otherwise to journald.
- Logs: `journalctl -u orgflow-web -u orgflow-worker`; nginx logs in `/var/log/nginx/`. Logs contain request IDs; error responses show the same ID for support.
- No metrics stack in the baseline.

## 3. Upgrade procedure (application release)
Pre-checks: read release notes (supported PostgreSQL version, migration notes, minimum mobile app version, new env variables).
1. Announce maintenance window. Confirm a good backup exists; take a fresh one (`orgflow-backup now`).
2. Download release tarball and checksum; verify.
3. Extract to `/opt/orgflow/releases/<new>`; build virtualenv with locked dependencies (while the old release still serves).
4. Add new/changed variables to `/etc/orgflow/orgflow.env`.
5. Stop the worker: `systemctl stop orgflow-worker`.
6. Run migrations from the new release as migrator: `manage.py migrate` (check `manage.py showmigrations` and that the plan matches release notes first).
7. Switch: `ln -sfn /opt/orgflow/releases/<new> /opt/orgflow/current`; `systemctl restart orgflow-web`; `systemctl start orgflow-worker`; reload nginx if config changed.
8. Run smoke tests (verification checklist subset): health, login, module list, one write in a safe test record, file download.
9. Keep previous release directory for rollback; remove releases older than the last two after a week.
Scripted version: `deploy/upgrade.sh` (Phase 1 deliverable) performs steps 1-8 with confirmation prompts and stops on error.

## 4. Rollback
- **Code only** (migrations were backward compatible, per release notes): switch symlink back to previous release, restart web and worker. Verify.
- **Migrations not compatible**: restore the pre-upgrade database backup (see backup guide step 4; hard to reverse, confirm target) and switch symlink back. Data entered after the upgrade started is lost; announce accordingly.
- Decide within the maintenance window; do not run indefinitely on a half-upgraded system.

## 5. Mobile app compatibility
Server release notes list the minimum supported mobile app version. Raising the minimum triggers `APP_UPDATE_REQUIRED` for older apps; coordinate with store release timing so the new app is already available before raising it.

## 6. OS and PostgreSQL upgrades
- OS security patches: apt unattended upgrades; reboot when kernel/libc updates require it.
- PostgreSQL minor updates: apt, then restart during a window.
- PostgreSQL major upgrade: separate runbook per version (dump/restore or `pg_upgrade`), rehearsed on a copy, with the release notes confirming support.
- Ubuntu LTS release upgrade: build a new server and restore (preferred) rather than in-place upgrade.

## 7. Changing configuration
Environment changes: edit `/etc/orgflow/orgflow.env`, restart services, record the change. Business configuration (modules,
roles, leave types) is changed in the application and audited.

## 7a. Rotating the secret key (security-architecture.md 3a.8 item 6)
`ORGFLOW_SECRET_KEY` signs CSRF tokens and keys the login-history identifier hashes. OrgFlow sessions and mobile tokens are random values stored as SHA-256 hashes, so they do **not** depend on the key.
1. Generate a new key on the server: `python3 -c 'import secrets;print(secrets.token_urlsafe(50))'` (at least 50 characters).
2. Replace the value in `/etc/orgflow/orgflow.env` (0640 root:orgflow); never paste it into tickets or logs.
3. Restart the web service (`systemctl restart orgflow-web`).
Effects: web pages must fetch a new CSRF token (the SPA does this on the next 403 `CSRF_FAILED`); signed-in web sessions and mobile token families stay valid; login-throttling counters restart, because identifier hashes change. To sign everyone out as well (suspected compromise), revoke all sessions with the administrator tools (P1-F) after the restart.

## 8. User and access hygiene
Regularly review active users, administrators and roles; deactivate leavers promptly (this revokes sessions immediately);
review login history for anomalies.

## 9. Incident handling
1. Capture time, request IDs, logs. 2. Contain (deactivate account, disable module, block IP). 3. Preserve audit log and journal. 4. Restore if data damaged. 5. Rotate secrets and tokens if exposure is suspected (rotating the secret key logs everyone out). 6. Write a short post-incident note into the maintenance log.

## 10. Maintenance log
Each installation keeps a plain-text log (outside the repo): date, operator, action, result (upgrades, restores, config changes).
