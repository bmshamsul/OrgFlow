# P1-K report: installation and operations validation

Date: 2026-12-12. Branch: `feature/orgflow-phase1-p1k` (stacked on P1-J, PR #14; none merged). Gate: **G2** (PO witnesses or reviews the transcript). Evidence folder: `evidence/P1-K/` (transcripts as `.txt`).

## 0. Status in one paragraph
Everything the card asks me to build is built and was run **locally** (macOS, PostgreSQL 18, production settings, real tarball, nginx with a self-signed certificate). **The card's central exit criterion is NOT met:** the install was not executed on a clean Ubuntu 24.04 VM, because none has been provided. systemd, apt, ufw, fail2ban, certbot, the Ubuntu package versions and the real firewall and port checks are therefore unverified, and the operations documents say so on their first lines. P1-K cannot be completed without the VM and an access arrangement from the PO.

## 1. Delivered (against card P1-K)
| Card item | Result |
|---|---|
| `deploy/` templates | `systemd/` (web, backup service and timer, check service and timer), `nginx/` (site template, security headers, proxy snippet), `orgflow.env.example`, `db-setup.sql`, `db-grants.sql` (existing), `bin/` (manage wrapper, backup, restore, verify-restore, prune, check), `upgrade.sh`, `rollback.sh`, `argon2_bench.py`. |
| `orgflow_verify_install` | New management command, read-only, 6 tests. Checks production mode, debug off, hosts, public URL, `check --deploy`, database connection, migrations, runtime role (no superuser, cannot create schema objects, cannot update or delete the audit table, can insert), module registry, organization and first user, web client and its CSP, file permissions of the env file and backup directory. Never prints secrets. |
| Release tarball build script | `scripts/build-release.sh`: web build, hash-pinned `requirements.lock` (`uv export --hashes`), application code without tests, `deploy/`, `RELEASE-MANIFEST` of SHA-256 values, `.sha256`; refuses a release that contains a private key, `.env`, `node_modules` or a virtualenv. 0.1.0: 257 KB, 180 files. |
| `upgrade.sh`, rollback | `deploy/upgrade.sh` (checksum, hash-verified venv, `check`, backup, migration plan and confirmation, migrate and grants as the schema owner, switch, restart, smoke test, automatic switch-back on failure) and `deploy/rollback.sh`. |
| Backup and restore scripts | `orgflow-backup` (encrypted with `age`, refuses unencrypted, manifest of exact row counts, retention, off-site hook), `orgflow-restore` (empty target named twice, grants applied), `orgflow-verify-restore`, `orgflow-prune`. |
| Execute the guide on an Ubuntu VM | **Not done (no VM).** |
| Backup/restore drill | Done locally with synthetic data (section 3). Not yet on the VM. |
| Upgrade and rollback rehearsal with a forward-compatible migration | Done locally (section 3). |
| Argon2 benchmark | Script written and run locally (section 4). The decision needs the VM numbers. |
| Correct the docs where reality differs | `deployment-guide.md` rewritten, `backup-and-restore.md` and `maintenance-guide.md` updated (section 5). |

## 2. Verification (2026-12-12)
| Command | Result |
|---|---|
| `make test-all` | exit 0: backend **674** (+9: 6 install-verification, 3 retention), web 20, mobile 51, lint including the new shell syntax check, boundaries, contract check, audit policy, secret scan, lockfiles |
| `scripts/rehearse-install.sh` | exit 0 (`rehearse-install.txt`) |
| `scripts/drill-backup-restore.sh` | exit 0 (`drill-backup-restore.txt`) |
| `python3 deploy/argon2_bench.py` | `argon2-bench.txt` |

## 3. What the local rehearsal showed
Run by `scripts/rehearse-install.sh` in a temporary prefix with `ORGFLOW_ENV=production`, a stand-in for `systemctl restart` and a throwaway database `orgflow_rehearse`.
- **Install of 0.1.0 as the guide says:** hash-pinned `pip install` (no packages outside the lock), migrations as the schema owner, grants, bootstrap as the **runtime** role (it needs no more), the API answers over the unix socket, `orgflow_verify_install` passes with one expected warning (`SECURE_HSTS_SECONDS`, nginx sets HSTS), token sign-in works and shows the Administrator role and the forced password change.
- **Upgrade 0.1.0 to 0.1.1** (adds a nullable column): backup taken first, the migration plan shown, migration and grants applied, switch, smoke test passed.
- **Code rollback to 0.1.0 on the upgraded schema:** the old code serves and passes `orgflow_verify_install`. This is the forward-compatible-migration proof.
- **A release that fails at start-up (0.1.2):** the smoke test failed, the script switched back to 0.1.0 by itself, the API answered again, exit status 1, and it printed which backup to restore if the migrations had not been compatible.
- **nginx (1.31) in front, TLS with a self-signed certificate:** config test passes; HTTP redirects to HTTPS; the web client and single-page fallback are served; unknown assets are 404; CSP (with `frame-ancestors 'none'`), HSTS, `nosniff`, `X-Frame-Options` present; server version hidden; API answers not cached; a web login with CSRF over HTTPS works with a `__Host-` prefixed, HttpOnly cookie; a state-changing call without the CSRF header is refused; the sign-in endpoints are rate-limited (42 of 60 rapid requests got 429).
- **Failure injection:** after killing the server processes, the API stops answering and a restart brings it back (systemd's `Restart=on-failure` itself is VM-only); `orgflow-check` warns on a disk above the limit and on a backup that is too old.

The backup drill (`drill-backup-restore.txt`): encrypted backup as the runtime role (no readable data in the file; an unencrypted backup is refused); restore refused without confirmation, without a key and into a non-empty database; after restore the file checksum, the exact row counts of 20 tables and 14 migration records match; privileges match; a modified file and a modified database are both caught; retention works.

## 4. Argon2 (local numbers only)
Current parameters (time 3, 100 MiB, 8 lanes): hash 28 ms, verify 24 ms, three at once 63 ms on a 10-core Mac. A 2 vCPU VPS will be several times slower and eight lanes on two cores add contention, so **no parameter was changed**. The benchmark must run on the VM; the table and a recommendation then go into this report. OWASP's minimum (time 2, 19 MiB, 1 lane) takes 13 ms here, for comparison.

## 5. Corrections to the documents
- `/api/v1/health` is a liveness check only; the guide claimed it also checks the database and migrations. Those checks are in `orgflow_verify_install`.
- There is no worker and no media directory in Phase 1; units, directories and checklist items for them were removed instead of invented.
- The verification checklist, install steps, backup tooling (`age`), retention and rollback rules now match the scripts. Each document starts with its real verification status and marks the **[VM]** steps.
- `ORGFLOW_PUBLIC_URL` must equal the origin the browser sees or every web login fails the CSRF check (found in P1-H, now in the guide).

## 6. Security requirements
| Requirement | Status |
|---|---|
| Firewall, PostgreSQL local-only, service hardening, non-root service user | Written in the guide and unit; **verified only on the VM** |
| Env file permissions, no default credentials | Checked by `orgflow_verify_install`; the roles are created without passwords and the guide sets them interactively |
| TLS | nginx config tested with a self-signed certificate; the real certificate needs a PO-supplied domain or a documented self-signed lab exception |
| Backups encrypted | Verified locally (`age`); the key pair stays with the administrator |

## 7. Exit criteria
| Criterion | Status |
|---|---|
| A person following only the documents reproduces the install | **Not met**: not tried on a VM, and not by a second person |
| Restore and rollback succeed | Met locally; not on the VM |
| Documents corrected | Met for what was learned locally; the VM run will add corrections |

## 8. Open issues and decisions (PO)
1. **Provide the Ubuntu 24.04 VM and an access arrangement** (no credentials in chat), plus a domain or the approval of a self-signed lab exception. P1-K stays open until then.
2. DR-43 (who installs and supports), DR-14 (nginx assumed), DR-22 (release distribution), DR-28 (off-site backup owner).
3. **New server tool:** `age` for backup encryption (an apt package; the backup document named "age or gpg" as proposals). Confirm `age`, or name another.
4. Argon2 parameters: decide after the VM benchmark.
5. Still open from earlier: Expo patch updates, organization-name exposure on `/system/info`, `pytest-cov` (P1-J), CI host (DR-23), earlier branch-protection items, the 2027-01-11 review date ("PROPOSED by Kiro, needs PO confirmation").
6. Next: P1-L (Phase 1 review and sign-off report), which I can prepare now; it will list P1-K as incomplete.

## 9. Memory/docs updated
AGENTS.md commands; plan status table; operations documents; this report and evidence; `.kiro/memory/`.

## 10. PO approval
(written by the PO only)
