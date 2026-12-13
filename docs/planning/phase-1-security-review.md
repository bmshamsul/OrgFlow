# Phase 1 security review (P1-L)

Date: 2026-12-12. Scope: authentication and sessions, authorization and module gates, audit, operations and deployment, web client. Branch `feature/orgflow-phase1-p1l`.

## 1. Who reviewed
Three separate reviewer agents (role `security-reviewer`, read-only, each with its own scope and no access to my conclusions) reviewed the code at the head of P1-K. Each finding was either reproduced by the reviewer (probe or script) or cited from the code. I then fixed, tracked or escalated each one and checked the fixes with tests that fail without the fix (for example, the mail test fails when `robust=True` is removed).

**Not done: the human reviewer.** The card asks for a separate reviewer agent plus a human reviewer chosen by the PO. No human review has happened. Part of the review also could not be done without the Ubuntu 24.04 VM (section 5).

## 2. Result
| Severity | Found | Fixed | Open (owner) |
|---|---|---|---|
| High | 1 | 1 | 0 |
| Medium | 9 | 7 | 2 (PO policy decision; VM-time check) |
| Low | 22 | 8 | 14 (tracked below; O-13 is mitigated by a documented rule) |
| Info | 10 | 1 | 9 |

**No open high-severity finding.** The two open Mediums are Z-02 (a policy decision for the PO, with its escalation chain now closed by the Z-01 fix) and O-04 (the upgrade script does not check whether a migration is backward compatible; it now says so plainly and tells the operator to restore when in doubt).

## 3. Findings and disposition
"Fixed" means changed on this branch with a regression test (backend `tests/test_privilege_review.py`, `test_audit.py`, `test_verify_install.py`, `test_backup_prune.py`, mobile `session.test.ts`) or, for scripts, exercised by `scripts/rehearse-install.sh` and `scripts/drill-backup-restore.sh`.

### Authorization, module gates and audit (reviewer 2; IDs Z)
| ID | Sev | Finding | Disposition |
|---|---|---|---|
| Z-01 | **High** | Anyone with `accounts.user.reset_password` could reset the password of any account, including an Administrator, and read the one-time password. Deactivate and sign-out-everywhere had the same gap. | **Fixed.** Acting on an account that holds the Administrator role needs `accounts.admin_role.assign`; on an account with sensitive permissions needs `accounts.role.grant_sensitive`. Denials are audited at security level. Tests cover the helpdesk case, the sensitive-holder case and that an administrator still can. |
| Z-02 | Medium | A role manager can put any non-sensitive permission into a role even if they do not hold it. | **Open, PO decision**: require the granter to hold what they grant ("grant ceiling"), or keep today's rule. The chain to Administrator is closed by Z-01. Owner: PO. |
| Z-03 | Medium | An administrator holding a custom role could add permissions to it, growing their own access. | **Fixed.** A holder may narrow a role they hold, never widen it; the attempt is audited. |
| Z-04 | Medium | A user could link their own account to any employee, widening their implicit department and branch range. | **Fixed.** Self-linking is refused and audited. |
| Z-05 | Low | Placement checks accept "department OR branch in scope" while the model's scenario 10 says each reference must be in scope. | **Open, PO decision** (rule 7 or scenario 10). |
| Z-06 | Low | A malformed `employee_id` from a narrow creator gave a 500. | **Fixed** (400). |
| Z-07 | Low | An in-scope employee shows the manager's id and name even when the manager is out of scope. | Open. Owner: Kiro, before Phase 2 (hide or blank the manager out of scope). |
| Z-08 | Low | Department `head_id` is not checked against the caller's scope and its errors differ for unknown and inactive employees. | Open. Owner: Kiro. |
| Z-09 | Low | The transfer audit entry lacks the before/after implicit ranges the model asks for. | Open. Owner: Kiro. |
| Z-10 | Info | Authorization-model sections 6 and 7 disagree on which role changes are security-level and what the actor field holds. | Open. Owner: PO (document edit). |
| Z-11 | Info | Other workers see a module toggle after the state TTL (default 2 s, up to 60 s). | Accepted as designed; the deployment guide keeps the default. |
| Z-12 | Info | Last-administrator concurrency is tested for two simultaneous deactivations only. | Open. Add the mixed cases. Owner: Kiro. |
| Z-13 | Info | `accounts_loginevent` is not append-only for the runtime role (only the audit table is required to be). | Open, optional. |

### Authentication and sessions (reviewer 1; IDs A)
| ID | Sev | Finding | Disposition |
|---|---|---|---|
| A-01 | Medium | A module-level exception instance was re-raised for every failed login, so its traceback (and the plaintext passwords in the frames) grew without bound in memory. | **Fixed** (a new exception per failure; test). |
| A-02 | Medium | The password-reset request mailed synchronously for existing accounts, so a mail failure (500) or the mail delay told an attacker the account exists. | **Fixed for the failure signal** (`robust=True`; test). **Residual:** the extra database work for an existing account is still a small timing difference. Owner: Kiro (move mailing out of the request when the job queue exists, DR-03). |
| A-03 | Low | The CSRF secret is not rotated at login or logout. | Open. Owner: Kiro. |
| A-04 | Low | A late request with an access token revoked by rotation gets `SESSION_REVOKED`, and the mobile client then wipes a valid refresh token. | Open. Narrow window. Owner: Kiro. |
| A-05 | Low | The mobile app wiped its stored login on any failed refresh, including 429 and 5xx (for example during an upgrade restart). | **Fixed** (only a 401 wipes it; test). |
| A-06 | Low | Login throttling is check-then-act without a lock. | Open. Overshoot is small (3 workers, nginx limit). Owner: Kiro. |
| A-07 | Low | Password change has no pair throttle and DRF throttles use per-process memory (about 90/min across 3 workers). | Open. Owner: Kiro. |
| A-08 | Low | Temporary passwords never expire. | Open. Owner: PO (policy). |
| A-09 | Info | The mobile confirmation screen shows only the host, not the organization name (DR-06 sub-question open). | Open (PO decision). |
| A-10 | Info | The discovery redirect check is skipped when `response.url` is empty. | Open. Owner: Kiro. |
| A-11 | Info | Secure-store options for iOS are not set (iOS is outside Phase 1). | Open for the iOS milestone. |
| A-12 | Info | The dummy hash is built lazily; Argon2 uses 100 MiB per login. | Open; the VM benchmark decides memory. |

### Operations, deployment and web client (reviewer 3; IDs O)
| ID | Sev | Finding | Disposition |
|---|---|---|---|
| O-01 | Medium | The guide made the environment file readable by the group that nginx's user joins, exposing the secret key and database password to nginx. | **Fixed.** The file is root-only (0600 root:root); that group owns only the socket; `orgflow_verify_install` fails on group or other permissions. |
| O-02 | Medium | Behind gunicorn on a unix socket `REMOTE_ADDR` is empty, so the client IP was always unknown: empty audit IPs, no per-IP login cap, login throttling keyed on the account alone. | **Fixed** (an empty address counts as the local proxy; test). Confirm on the VM with a real request. |
| O-03 | Medium | The tarball kept the builder's uid and gid; extracted as root, the release code could end up owned by a local account. | **Fixed** (root-owned entries without group or other write, `--no-same-owner`, `chown` and `chmod` after extraction). Confirm on the VM. |
| O-04 | Medium | After migrations, a failed smoke test restarts the old code on the new schema without checking compatibility, and `.previous` pointed at the wrong release. | **Partly fixed:** `.previous` is recorded only after a good smoke test; the failure message says the old code runs on the new schema and when to restore. **Open:** no automatic compatibility check. Owner: Kiro with the PO (release notes must declare additive migrations; the rehearsal proves one additive case). |
| O-05 | Low | No lock, no state report when the upgrade stops half-way. | **Fixed** (`flock`, an exit trap that prints the stage, the release directory and the backup). |
| O-06 | Low | `--replace` restore has weak confirmation and does not check the service is stopped. | Open. Owner: Kiro before the VM drill. |
| O-07 | Low | The backup writes the unencrypted dump to a temporary file before encrypting. | Open. Owner: Kiro (stream through `age`). |
| O-08 | Low | The certificate check never runs by default, and backup freshness used a file written before encryption. | **Fixed** for freshness (the checksum file is written last and is what the check reads); the certificate check is documented with its prerequisite. |
| O-09 | Low | Predictable temporary file names in `/tmp`. | **Fixed** (`mktemp`). |
| O-10 | Low | The port-80 redirect reflected any Host header. | **Fixed** (fixed domain, `default_server` returns 444). |
| O-11 | Low | More systemd hardening directives and a per-/64 IPv6 rate limit are possible. | Open. Tune with `systemd-analyze security` on the VM; untested directives are not added blind. |
| O-12 | Low | Retention could prune every backup (keep = 0) and counts backups, not days. | **Fixed** for the minimum (newest always kept); the day-bucketing is open. |
| O-13 | Low | The environment file is sourced by the shell scripts but parsed differently by systemd. | **Mitigated** (the example file says values must be plain). |
| O-14 | Low | The checksum sits next to the tarball and nothing is signed. | Open. Owner: PO (DR-22 release distribution). |
| O-15 | Low | `orgflow_verify_install` did not check that the service connects as the runtime role. | **Fixed** (fails in production). |
| O-16 | Info | The backup manifest is not encrypted. | Documented in the backup guide. |
| O-17 | Info | Documentation drift (a command that does not exist, worker and queue mentions). | **Fixed.** |

## 4. What the reviewers confirmed sound
- Every route is declared and gated; the matrix test fails when a route is missing; module gates apply before permissions.
- Scope resolution is a union per permission, access targets stay with their own assignment, out-of-scope records are 404, lists and counts agree, filters cannot widen scope, unknown parameters are rejected.
- Self-assignment, sensitive-permission and Administrator-role rules hold; the Administrator baseline contains no business permission; the last administrator is protected with a row lock (tested for two concurrent deactivations).
- The audit table is append-only for the runtime role at the database level (tested as that role); the actions listed in acceptance item 8 are audited.
- Session cookie flags, `__Host-` prefix, CSRF enforcement (including cookie plus bearer), session rotation, hashed tokens, refresh rotation with reuse detection, deactivation on the next request, generic login errors with equal work, forced password change on every route, reset-token handling, log redaction.
- Web client: no HTML injection sinks, no web storage, no open redirects, strict CSP; mobile: secure storage, HTTPS-only server addresses with confirmation, no certificate bypass.
- Shell scripts quote variables and never put passwords on command lines; backups refuse to be written unencrypted; restore defaults are safe; nginx overwrites `X-Forwarded-For`.

## 5. Not verifiable without the Ubuntu 24.04 VM
systemd behaviour (units, `Restart=`, hardening scores, timers, journald), the `www-data` and `orgflow` group effects, file ownership after a root extract, nginx and certbot on Ubuntu, TLS grade, PostgreSQL from PGDG and its `pg_hba.conf`, ufw, fail2ban, SSH hardening, `ss -ltnp`, apt package names and versions, hash-locked wheels on Linux, restore time (RTO) and data age (RPO), a real service restart in the upgrade and rollback scripts. The phrase "installation verified" must not be used until that run is done.

## 6. Decisions requested from the PO
1. **Z-02**: should a role manager be unable to grant a permission they do not hold?
2. **Z-05**: department or branch in scope (rule 7), or both (scenario 10)?
3. **Z-10**: which wording of the audit-severity rule governs?
4. **A-08**: should temporary passwords expire (for example after 7 days)?
5. **O-04**: require release notes to declare additive-only migrations, and make `upgrade.sh` refuse an automatic switch-back otherwise?
6. **O-14**: sign release tarballs (DR-22)?
7. Choose the human reviewer for the independent review.
