# Maintenance Guide

Status: the upgrade, rollback and automatic-rollback paths were rehearsed locally on 2026-12-12 with `scripts/rehearse-install.sh` (stand-in for systemd; transcript in `docs/planning/phase-1-milestone-reports/evidence/P1-K/`). **Not yet run on the Ubuntu 24.04 VM** (P1-K, gate G2). Items needing systemd, apt or certbot are marked **[VM]**.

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
- Local timer script checks: disk usage > 80%, failed systemd units, `orgflow-worker` not running or restarting repeatedly, the job queue (`manage.py jobs_health`: a due job waiting more than 10 minutes, a running job with no heartbeat for 5 minutes, failures in the last 24 hours), backup older than 26 h, certificate expiring < 14 days (set `ORGFLOW_CHECK_CERT` to a readable copy of the certificate; certbot's `live/` directory is root-only); reports via email if SMTP is configured, otherwise to journald.
- Logs: `journalctl -u orgflow-web`; nginx logs in `/var/log/nginx/`. Logs contain request IDs; error responses show the same ID for support.
- No metrics stack in the baseline.

## 3. Upgrade procedure (application release)
Pre-checks: read release notes (supported PostgreSQL version, migration notes, minimum mobile app version, new env variables).
1. Announce maintenance window. Confirm a good backup exists; `deploy/upgrade.sh` takes a fresh one itself (by hand: `systemctl start orgflow-backup`).
2. Download release tarball and checksum; verify.
3. Extract to `/opt/orgflow/releases/<new>`; build virtualenv with locked dependencies (while the old release still serves).
4. Add new/changed variables to `/etc/orgflow/orgflow.env`.
5. The worker (`orgflow-worker`) runs the background jobs; `deploy/upgrade.sh` restarts it with the web service. Jobs are in the database: a job that was running during the restart is taken back after two minutes (heartbeat) and runs again, which tasks allow because each is safe to run twice.
6. Run migrations from the new release as migrator: `manage.py migrate` (check `manage.py showmigrations` and that the plan matches release notes first).
7. Switch: `ln -sfn /opt/orgflow/releases/<new> /opt/orgflow/current`; `systemctl restart orgflow-web orgflow-worker`; reload nginx if config changed.
8. Run smoke tests (verification checklist subset): health, login, module list, one write in a safe test record, file download.
9. Keep previous release directory for rollback; remove releases older than the last two after a week.
Scripted version: `deploy/upgrade.sh --tarball <file>` performs steps 1-8: checksum, extract, hash-pinned virtualenv, `check`, backup, migration plan with a confirmation prompt, migrate and grants as the schema owner (password asked on the terminal), switch, restart, smoke test (`/api/v1/health` over the socket plus `orgflow_verify_install`). **If the smoke test fails after the switch, the script switches back to the previous release by itself** and prints the backup to restore if the migrations were not backward compatible. The database is never restored automatically.

## 4. Rollback
- **Code only** (migrations were backward compatible, per release notes): `deploy/rollback.sh` switches the symlink back to the previous release, restarts `orgflow-web` and waits for the health answer. Rehearsed: release 0.1.1 added a nullable column; after rolling back to 0.1.0 the old code served and passed `orgflow_verify_install` on the upgraded schema. **A release is only code-rollback safe if its migrations are additive (new nullable columns or tables, nothing dropped or renamed); release notes must say so.**
- **Migrations not compatible**: restore the pre-upgrade database backup (`deploy/bin/orgflow-restore`, see the backup guide; hard to reverse, confirm the target) and switch symlink back. Data entered after the upgrade started is lost; announce accordingly.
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
