# Backup and Restore

Status: scripts written and drilled locally on 2026-12-12 (macOS, PostgreSQL 18, synthetic data, `scripts/drill-backup-restore.sh`; transcript in `docs/planning/phase-1-milestone-reports/evidence/P1-K/`). **Not yet drilled on the Ubuntu 24.04 VM** (P1-K, gate G2); the systemd timer is untested. A restore drill is repeated at install time and before each client go-live.

## 0. Tools in the repository
| Script | Purpose |
|---|---|
| `deploy/bin/orgflow-backup` | `pg_dump -Fc`, checks the dump is readable, archives the uploaded files (`ORGFLOW_FILES_DIR`, a tar archive) next to it, encrypts both with `age` to the administrator's public key, writes one SHA-256 file for both and a manifest of exact row counts per table (counted inside the snapshot the dump reads, so rows the worker writes during the backup cannot make verification fail) plus the file count and size, prunes by retention (a backup is the dump, the files archive, the manifest and the checksum), optionally runs `ORGFLOW_BACKUP_COPY_COMMAND` for the off-site copy (it receives the dump, the files archive when there is one, the manifest and the checksum file as arguments; copy all of them, because the checksum covers both archives and a restore from a partial set fails). Refuses to write an unencrypted backup. Run nightly by `orgflow-backup.timer` as user `orgflow` with the runtime role. |
| `deploy/bin/orgflow-restore` | Restores into an empty database as `orgflow_migrator`; the target must be named twice; refuses a database that already has tables unless `--replace`; applies `deploy/db-grants.sql`. With `--files-dir DIR` it also restores the uploaded files into an empty or missing directory (checked before the database is touched). |
| `deploy/bin/orgflow-verify-restore` | Checks the file checksum, the manifest, exact row counts of every table, the migration records and, with `--files-dir DIR`, the number and total size of the restored files. A backup that has files fails verification without `--files-dir`. Non-zero exit on any difference. |
| `deploy/bin/orgflow-prune` | Retention: newest 14 daily, 8 weekly, 6 monthly (set by `ORGFLOW_BACKUP_KEEP_*`). |
| `deploy/bin/orgflow-check` | Hourly: disk above 80%, failed `orgflow-*` units, the worker and the job queue, newest backup older than 26 h, certificate expiry. |

## 1. What must be backed up
| Asset | Method | Notes |
|---|---|---|
| PostgreSQL database | Nightly `pg_dump -Fc` (custom format) as the app/backup role | Contains data, audit log, job queue. |
| Uploaded files | `orgflow-backup` archives `ORGFLOW_FILES_DIR` (tar, encrypted like the dump) in the same run, after the database | Keep file store and database in step (see consistency). Without `ORGFLOW_FILES_DIR` set, no files archive is written. |
| Configuration | `/etc/orgflow/orgflow.env`, nginx config, systemd units | Env file contains secrets: encrypt, store separately from data backups with stricter access. |
| Push service-account key | `/etc/orgflow/fcm-service-account.json` (`ORGFLOW_FCM_CREDENTIALS_FILE`) | **Not backed up** by `orgflow-backup` and not to be added to any backup set: it is a secret that can send push messages as the app. It is restored from the Product Owner's safe storage (the original download; or generate a new key and rotate, see push-notifications.md). Without it a restored server runs normally with push off. |
| Release artifacts | Keep the currently deployed and previous release tarballs | Needed for rollback/rebuild. |

TLS certificates can be reissued; they are not backed up as data.

## 2. Strategy (proposal)
- **Nightly full database dump** by a systemd timer, written to `/var/lib/orgflow/backups/`, then encrypted
  (`age`, as implemented; key held by the administrator off-server) and copied off the server to storage the client controls
  (second server, object storage, NAS). A backup that only exists on the same server does not count.
- **Media**: incremental snapshots nightly (restic provides encryption and dedup; candidate; approve as a deployment tool); not needed before file storage exists.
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
4. `deploy/bin/orgflow-restore --file <backup> --target-db orgflow --confirm-target orgflow --identity <key file>` (runs `pg_restore --no-owner` as the migrator role, ONLY into the named, empty database; the key file is the administrator's private key, supplied for this command and removed afterwards).
5. Restore uploaded files: pass `--files-dir /var/lib/orgflow/files` to `orgflow-restore` in step 4 (the directory must be empty or missing), then `chown -R orgflow:orgflow /var/lib/orgflow/files` if you restored as another user. `orgflow-verify-restore --files-dir ...` compares the number of files and their size with the manifest.
6. Restore `/etc/orgflow/orgflow.env` (or recreate; the SECRET KEY must match for sessions/tokens to remain valid; if not, all users must log in again, which is acceptable).
6a. Push (optional): copy the Firebase service-account key from the Product Owner's safe storage to `/etc/orgflow/fcm-service-account.json` (`install -o orgflow -g orgflow -m 600`). It is **not** in the backup set by design. Skipping this step only leaves push off.
7. Role grants are applied by `orgflow-restore`; `orgflow_verify_install` confirms them.
8. If the dump is from an older release, install that release or run the new release's migrations after restore (check release notes).
9. Start services; run `deploy/bin/orgflow-verify-restore` and `orgflow_verify_install`, then the verification checklist (pass `--files-dir` to `orgflow-verify-restore` so the files are checked too).
10. Record the restore (date, backup used, operator, result).

## 4. Restore drills
- Rehearse a full restore onto a scratch VM at install time and then quarterly. Measure time (RTO) and data age (RPO) and write them in the maintenance log.
- A backup procedure is not considered done until a restore has succeeded.

## 5. Security of backups
- Encrypted before leaving the server; keys not stored on the same server as the backups. A restore needs the private key on the machine that runs `orgflow-restore`: copy it there for that command only and remove it afterwards.
- The row-count manifest next to each backup is not encrypted (it names the database and gives per-table counts): the off-site store must be one the client trusts with that metadata.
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

## 7. What the local drill showed (2026-12-12)
- Backup as the runtime role, encrypted: the file contains no readable data; an unencrypted backup is refused.
- Restore: refused with a wrong confirmation, without a key, and into a database that already has tables. Restored into an empty database: file checksum, 20 tables' exact row counts and 14 migration records all matched.
- The restored database enforces the same privileges (audit log append-only for the runtime role).
- A modified backup file and a database that differs from the manifest were both reported as failures.
- Retention keeps the expected daily, weekly and monthly backups (also unit-tested).
- Not measured: restore time (RTO) and data age (RPO) on the target server; to be recorded in the maintenance log at the VM drill.
