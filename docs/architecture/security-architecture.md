# Security Architecture

Status: PROPOSED. Reference checklist: OWASP ASVS Level 2, OWASP API Security Top 10, OWASP MASVS (mobile).

## 1. Principles
1. The backend is the only trust boundary. Every check is repeated server-side.
2. Deny by default: an endpoint without declared module + permission is rejected at load time.
3. Two independent gates (module availability, user permission) plus a record-level scope.
4. Least privilege for people, processes and database roles.
5. Secrets live in the server environment, never in the repo, logs or client bundles.

## 2. Organization data boundary
There is one organization per installation, so there is no tenant boundary to enforce in code. The boundary is the
installation itself: separate database, separate OS user, separate files, separate credentials. Consequence: a
compromise of one client's server must not give access to another client's. Therefore the installation procedure
must never share secrets, database credentials, signing keys or push credentials across clients (see DR-06 for the
mobile push-credential implications).

## 3. Authentication (PROPOSED, ADR-007)
| Topic | Design |
|---|---|
| Password storage | Argon2id (Django `Argon2PasswordHasher`). Minimum length 12 (passphrases); common/breached-pattern validation by Django validators. Full password policy tooling is future scope. |
| Web | Django session cookie: `HttpOnly`, `Secure`, `SameSite=Lax`; CSRF token required on unsafe methods. Web and API share one origin through nginx, so no CORS. Idle timeout and absolute lifetime configured. |
| Mobile | Opaque access token (short life, about 15 min) plus rotating refresh token (about 30 days sliding, with absolute cap). Stored hashed (SHA-256) in the database; shown once. Refresh reuse detection revokes the whole token family. Stored on device in iOS Keychain / Android Keystore via `expo-secure-store`. |
| Why not JWT | JWTs cannot be revoked before expiry without a server lookup. Immediate deactivation (BR-23) and module/permission freshness need a DB lookup anyway. Opaque tokens avoid key management and algorithm pitfalls. |
| Deactivation | Deactivating a user deletes/revokes all sessions and tokens in the same transaction. Next request fails with 401. |
| Brute force | Per-account and per-IP throttling on login (database-backed counters, plus nginx `limit_req`). Temporary lockout with audit entry. No user enumeration in login/reset responses. |
| Password reset / first login | Depends on email availability (DR-18). Baseline: administrator-initiated reset producing a one-time link/temporary password that forces change. |
| Sessions list / device management | Future (Advanced Security). Tokens are individually revocable already, so it is an extension. |
| MFA | Future. Login service is a single function with a hook for a second step. |

## 4. Authorization
### 4.1 Permission model
Permission code: `<module>.<resource>.<action>` (`payroll.run.process`, `leave.application.approve`).
Roles grant permissions with a scope (BR-21): `own`, `reports`, `department`, `branch`, `organization`.
Users hold one or more roles; effective permission is the union per scope. Role definitions are data;
permission definitions come from module manifests.

### 4.2 Department and branch scope
Each employee belongs to a department and a branch. A user's accessible departments/branches are derived from their
employee record plus explicit access grants (`UserAccessGrant`: department or branch with optional "include
descendants"). The scope resolver turns (user, permission) into a queryset filter, applied inside module selectors.

### 4.3 Module/feature gate
See module-architecture.md section 5. A request is allowed only if the gate passes AND the permission is held AND the
record is in scope.

### 4.4 Record-level protection (IDOR defense)
- Objects are always fetched through scope-aware selectors, never `Model.objects.get(pk=...)` in views.
- Out-of-scope or non-existent objects both return 404 (no existence leak).
- Public identifiers are UUIDv7, not sequential integers. This reduces guessing but is not a security control by
  itself. Authorization remains mandatory.
- Writes check the scope of both the target and any referenced IDs in the payload (for example assigning a task to
  an employee the user may not assign to).
- Mass assignment prevented: serializers list writable fields explicitly; no `fields = "__all__"`.

### 4.5 Privilege escalation controls
- Role and permission changes require `accounts.role.manage`; granting a permission the actor does not hold is
  rejected (no self-escalation).
- Last-administrator rule (BR-25). All role changes audited.
- Admin-only fields (is_active, role assignments) are not writable through profile endpoints.

## 5. Sensitive data
| Data | Controls |
|---|---|
| Employee personal/employment data | Dedicated permissions (`hr.employee_private.view`) separate from the directory; directory exposes minimal fields. |
| Payroll (salary, payslips, bank details) | Separate `payroll.*` permissions; payslip endpoint is `own` scope for employees; reports require explicit permission; every payroll view of an individual salary by someone other than the owner is audited (read-audit limited to payroll and private HR data). |
| Bank/national ID numbers | Field-level encryption at the application layer is an option (DR-39); at minimum, masked in responses/logs/audit and host disk is encrypted. |
| Audit logs | Read restricted to `audit.log.view`; contents mask sensitive values (BR-97). |

## 6. Files
- Stored outside the web root; never served as static files.
- Download goes through an authorized API endpoint; nginx serves bytes with `X-Accel-Redirect` to an `internal`
  location after Django approves. Short-lived signed URLs are not needed for web; mobile uses bearer-authenticated
  requests.
- Storage names are random (UUID), original names kept only as metadata; `Content-Disposition` set safely;
  `X-Content-Type-Options: nosniff`.
- Upload checks: size limit, allowed type allowlist by content sniffing (not extension only), filename sanitization,
  no execution of uploads, optional antivirus scan via ClamAV as a documented option (not baseline).
- Access inherits from the owning record (BR-91). Checksums stored for integrity.
- Image/PDF rendering in clients treats content as untrusted.

## 7. API protection
- HTTPS only; HSTS; TLS 1.2+ (nginx).
- Input validation in serializers (type, range, length) and again in services for business rules.
- Parameterized queries via the ORM only; raw SQL needs review and parameters.
- Rate limiting: nginx `limit_req` per IP for auth endpoints; DRF throttles per user for expensive endpoints (import,
  export, report).
- Pagination limits (max page size 100); export size caps.
- Error responses do not leak internals (no stack traces, uniform error shape).
- Security headers on the SPA and API (CSP, X-Content-Type-Options, Referrer-Policy, frame-ancestors none).
- Idempotency keys for create-style mobile calls (check-in) to survive retries without duplicates.
- OpenAPI docs endpoint is authenticated or disabled in production (decide at Phase 1).
- CORS: none needed (same origin). Mobile apps do not use CORS.

## 8. Web client
- No tokens in `localStorage` (session cookie only). XSS defence: React escaping, no `dangerouslySetInnerHTML` without
  a reviewed sanitizer, strict CSP.
- Client permission checks only toggle UI.
- Dependencies pinned by lockfile; `npm audit` in CI.

## 9. Mobile client
- HTTPS only; no cleartext traffic permitted (Android network security config; iOS ATS defaults).
- Tokens in Keychain/Keystore (`expo-secure-store`), never AsyncStorage or logs.
- Server URL entry (if a shared app is used, DR-06) must require HTTPS and show the host to the user; reject
  invalid certificates (no bypass).
- Optional app lock (biometric/PIN) for returning to the app (nice to have; DR-29).
- Logout and deactivation: token revocation server-side; local wipe on 401 with `invalid_session`.
- Screenshots/app-switcher privacy for payroll screens (blur on background) as a Phase 3 item.
- Push payloads are minimal (BR-99).
- Certificate pinning is NOT proposed: certificates differ per client and rotate (Let's Encrypt). Revisit only with a
  specific threat.
- Root/jailbreak detection is out of scope.
- Release builds only; no debug endpoints; source maps not shipped.

## 10. Audit and logging
- Audit: append-only table written in the same transaction as the change (actor, action, entity type/id, time,
  request ID, IP, changed fields with masked sensitive values). The application DB role has INSERT/SELECT but no
  UPDATE/DELETE on audit tables (BR-96).
- Login history: success, failure, logout, lockout, with IP and user agent.
- Application logs: structured JSON, request ID, no secrets, no request bodies for auth/payroll endpoints, PII
  minimization, rotation by journald/logrotate.
- Admin actions (module changes, role changes, user activation) are audited.

## 11. Infrastructure and operations security
- Firewall allows 22 (key-only SSH), 80, 443. PostgreSQL listens on localhost/unix socket only.
- Separate OS user for the app; env file `0640 root:orgflow`; app cannot write to its code directory.
- Database roles: `orgflow_migrator` (DDL, used only during upgrade) and `orgflow_app` (DML, no DDL, no
  UPDATE/DELETE on audit tables).
- Unattended security upgrades; fail2ban for SSH.
- Backups encrypted before leaving the server; restore tested (see operations docs).
- Dependency hygiene: lockfiles, `pip-audit`, `npm audit`, review of new dependencies (AGENTS.md rule).

## 12. Threat summary and mitigations
| Risk | Mitigation |
|---|---|
| IDOR | Scoped selectors, 404 on out-of-scope, UUID keys, per-endpoint authorization tests. |
| Privilege escalation | No self-escalation rule, admin-only fields, last-admin rule, audited role changes. |
| Permission bypass via disabled module | Three gates (API, service, job) plus meta-tests. |
| Unauthorized file access | No static serving, authorized download, inherited ACL, random storage names. |
| Token theft (mobile) | Keychain/Keystore, short access token, rotation with reuse detection, server revocation. |
| Session fixation/CSRF (web) | Session rotation on login, CSRF tokens, SameSite. |
| Payroll data leak | Separate permissions, own-scope payslips, read-audit, masked logs. |
| Insider misuse | Audit trail, separation of duties (requester cannot approve own request). |
| Import abuse (CSV/Excel) | Size/row limits, safe parsers (no formulas evaluated, no macros), CSV injection escaping on export, run in worker. |
| Injection | ORM, no string-built SQL, template escaping for PDFs. |
| Data loss | Tested backups and restore. |

## 13. Security testing (see testing-strategy.md)
- Authorization matrix test: for every route, every role fixture x {allowed, wrong scope, no permission, disabled
  module, anonymous, deactivated user}. Generated from the route registry.
- IDOR tests: for every detail route, request an object from another department/branch.
- Module availability tests: disabled module returns the defined error on API, direct URL and job execution.
- Token tests: refresh reuse detection, revocation on deactivation, expiry.
- File tests: unauthorized download, path traversal names, content-type spoofing, oversize.
- Static analysis: `bandit`, ESLint security rules, `pip-audit`, `npm audit` in CI.
- Dynamic: OWASP ZAP baseline scan against a staging install before each release (manual in the initial release).
- Independent review: security review of auth, RBAC and payroll before each client go-live.
