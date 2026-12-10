# Backup and Restore

Status: PROPOSED. Not executed or validated yet; rehearsed in Phase 1 (task P1-K) and before each client go-live.

## 1. What must be backed up
| Asset | Method | Notes |
|---|---|---|
| PostgreSQL database | Nightly `pg_dump -Fc` (custom format) as the app/backup role | Contains data, audit log, job queue. |
| Uploaded files | `/var/lib/orgflow/media` copied with `restic` or `rsync` snapshots | Keep file store and database in step (see consistency). |
| Configuration | `/etc/orgflow/orgflow.env`, nginx config, systemd units | Env file contains secrets: encrypt, store separately from data backups with stricter access. |
| Release artifacts | Keep the currently deployed and previous release tarballs | Needed for rollback/rebuild. |

TLS certificates can be reissued; they are not backed up as data.

## 2. Strategy (proposal)
- **Nightly full database dump** by a systemd timer, written to `/var/lib/orgflow/backups/`, then encrypted
  (`age` or `gpg`; key held by the administrator off-server) and copied off the server to storage the client controls
  (second server, object storage, NAS). A backup that only exists on the same server does not count.
- **Media**: incremental snapshots nightly (restic provides encryption and dedup; candidate; approve as a deployment tool).
- **Optional point-in-time recovery** (pgBackRest or WAL archiving) for clients needing RPO under 24 h. Not in baseline.
- **Retention (proposal)**: 14 daily, 8 weekly, 6 monthly. Client may change.
- **Integrity**: record a checksum with every backup; the backup job verifies the dump is readable (`pg_restore --list`).
- **Freshness monitoring**: a check alerts if the newest backup is older than 26 hours or the copy to the offsite target failed (DR-28 decides who owns off-site storage).
- **Consistency**: take the database dump first, then media snapshot. Files uploaded between the two may be missing in the DB
  (orphans, harmless) or present in DB with no file only if the order is reversed. File metadata includes checksums so a
  verification command can report missing/orphaned files after restore.

## 3. Restore procedure (full restore to a replacement or the same server)
1. Prepare server per the deployment guide sections 1-3 (OS, PostgreSQL, release files). Do not start the application.
2. Retrieve and decrypt the chosen backup set (database dump, media snapshot, env file).
3. Create an empty database `orgflow` with the standard roles.
4. `pg_restore --clean --if-exists --no-owner -d orgflow <dump>` as the migrator role, ONLY against the intended target database. Confirm the target before running (hard-to-reverse).
5. Restore media into `/var/lib/orgflow/media`, set owner `orgflow`.
6. Restore `/etc/orgflow/orgflow.env` (or recreate; the SECRET KEY must match for sessions/tokens to remain valid; if not, all users must log in again, which is acceptable).
7. Apply role grants (`deploy/db-grants.sql`).
8. If the dump is from an older release, install that release or run the new release's migrations after restore (check release notes).
9. Start services; run `orgflow_verify_install` and the verification checklist; run `manage.py verify_files` to compare metadata with the file store.
10. Record the restore (date, backup used, operator, result).

## 4. Restore drills
- Rehearse a full restore onto a scratch VM at install time and then quarterly. Measure time (RTO) and data age (RPO) and write them in the maintenance log.
- A backup procedure is not considered done until a restore has succeeded.

## 5. Security of backups
- Encrypted before leaving the server; keys not stored on the same server as the backups.
- Backups contain payroll and personal data: restrict access, log access, apply the same retention of sensitive data as production.
- Never restore production data into development or test environments without the PO's approval and anonymization.
- Dev/test restore drills use synthetic data.

## 6. Disaster scenarios
| Scenario | Action |
|---|---|
| Accidental data deletion | Restore into a scratch database, extract rows, re-insert after review. |
| Failed upgrade | Rollback procedure in maintenance guide; DB restore if migrations incompatible. |
| Server lost | Rebuild per deployment guide, restore latest backup set. |
| Ransomware/compromise | Rebuild on a new host, rotate all secrets and tokens, restore from the last known-good offsite backup, review audit log. |
