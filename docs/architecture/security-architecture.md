# Security Architecture

Status: PROPOSED. Reference checklist: OWASP ASVS Level 2, OWASP API Security Top 10, OWASP MASVS (mobile).

## 1. Principles
1. The backend is the only trust boundary. Every check is repeated server-side.
2. Deny by default: an endpoint without declared module + permission is rejected at load time.
3. Two independent gates (module availability, user permission) plus a record-level scope.
4. Least privilege for people, processes and database roles.
5. Secrets live in the server environment (or, for key files, at a root-set path outside the repository), never in the repo, logs or client bundles. See the secret inventory in section 2a.

## 2. Organization data boundary
There is one organization per installation, so there is no tenant boundary to enforce in code. The boundary is the
installation itself: separate database, separate OS user, separate files, separate credentials. Consequence: a
compromise of one client's server must not give access to another client's. Therefore the installation procedure
must never share secrets, database credentials, signing keys or push credentials across clients (see DR-06 for the
mobile push-credential implications).

## 2a. Secret inventory (what is secret, where it lives, how it is protected)
| Secret | Lives in | Protection | Backed up? |
|---|---|---|---|
| Django secret key, database passwords, SMTP password, backup public key setting | `/etc/orgflow/orgflow.env` | `0600 root:root`; read by systemd, never by the service user; not logged (config errors name the variable only) | Yes, separately encrypted (backup-and-restore.md) |
| Firebase service-account key (push, FCM HTTP v1; `ORGFLOW_FCM_CREDENTIALS_FILE`) | `/etc/orgflow/fcm-service-account.json` | Owner `orgflow`, mode `600`; production refuses to start when group or others can read it. Read once by the process; the one-hour OAuth2 access token derived from it is held in memory only. Neither the key, the token nor device tokens reach logs, audit entries, job arguments or error text (tests assert this) | **No.** Restored from the Product Owner's safe storage; rotation procedure in push-notifications.md |
| Expo access token (only with `ORGFLOW_PUSH_PROVIDER=expo` and enhanced security) | `/etc/orgflow/orgflow.env` | as the environment file | with it |
| Push device tokens (FCM or Expo) | database table `PushDevice` | never returned by the API; unique by SHA-256 hash; devices of ended sessions are switched off | with the database |
| Backup private key (age) | the administrator's own safe storage | never on the server | n/a |
| `google-services.json` | build machine (`mobile/credentials/`, git-ignored) | not a password; compiled into the APK | no |

Known and accepted risk (DR-07, 2026-12-15 16:24; wording corrected afterwards and awaiting the PO's
confirmation): with one shared app build (DR-06) every client installation holds the same Firebase
service-account key, which conflicts with the rule in section 2 that push credentials are not shared
across clients. A holder of the key can send any title and text, under the app's name, to any device
token they hold (for example phishing text on a lock screen). It cannot read organization data, and
reaching another client's phones needs their device tokens (the app subscribes to no topics). OrgFlow's
own messages carry no personal data (BR-99). Least privilege: the key is created for a dedicated
service account with only `roles/firebasecloudmessaging.admin`, never the default `firebase-adminsdk`
account (administrator of all Firebase products). Mitigation when needed: one Firebase project, app
build and key per client (push-notifications.md, "The shared key").

## 3. Authentication (PROPOSED, ADR-007)
| Topic | Design |
|---|---|
| Password storage | Argon2id (Django `Argon2PasswordHasher`). Minimum length 12 (passphrases); common/breached-pattern validation by Django validators. Full password policy tooling is future scope. |
| Web | Django session cookie: `HttpOnly`, `Secure`, `SameSite=Lax`; CSRF token required on unsafe methods. Web and API share one origin through nginx, so no CORS. Idle timeout and absolute lifetime configured. |
| Mobile | Opaque access token (short life, about 15 min) plus rotating refresh token (about 30 days sliding, with absolute cap). Stored hashed (SHA-256) in the database; shown once. Refresh reuse detection revokes the whole token family. Stored on device in iOS Keychain / Android Keystore via `expo-secure-store`. |
| Why not JWT | JWTs cannot be revoked before expiry without a server lookup. Immediate deactivation (BR-23) and module/permission freshness need a DB lookup anyway. Opaque tokens avoid key management and algorithm pitfalls. |
| Deactivation | Deactivating a user deletes/revokes all sessions and tokens in the same transaction. Next request fails with 401. |
| Brute force | Per-(account, IP) and per-IP throttling with progressive delay (details in section 3a). nginx `limit_req` as a second layer. No hard permanent lockout (it would let an attacker lock out the administrator). No user enumeration in login/reset responses. |
| Password reset / first login | Two flows, section 3a.5. Baseline works without email (administrator-initiated). Self-service by email only when SMTP is configured (DR-18). |
| Sessions list / device management | Future (Advanced Security). Tokens are individually revocable already, so it is an extension. |
| MFA | Future. Login service is a single function with a hook for a second step. |

## 3a. Authentication design requirements (review 2026-12-10)
Coverage check of the requested topics against ADR-007 and the Phase 1 plan:

| Topic | Status in earlier docs | Resolution (this section) |
|---|---|---|
| Web session authentication | Present, thin | 3a.1 |
| Mobile token authentication | Present | 3a.2 |
| Refresh token rotation | Present | 3a.2 |
| Token reuse detection | Present, no failure-mode rules | 3a.2 |
| Immediate deactivation / revocation | Present | 3a.3 |
| Secure token storage | Present for mobile; web cookie flags only | 3a.2, 3a.1 |
| Login throttling | Present, no mechanism without Redis | 3a.4 |
| Password reset | **Gap**: only mentioned | 3a.5 |
| CSRF protection | Present in one line; SPA mechanics missing | 3a.1 |
| Server URL configuration for mobile | **Gap**: only an open decision | 3a.6 |
| API version compatibility | Partly (426 rule); no server discovery | 3a.7 |

### 3a.1 Web session and CSRF
- Django session in the database. Cookie `__Host-` prefixed where possible: `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain`. Session key rotated at login and password change; logout flushes the server-side session.
- Lifetimes (proposed, configurable): idle 30 minutes, absolute 12 hours. Expiry returns 401 `NOT_AUTHENTICATED` and the SPA routes to login.
- CSRF: Django CSRF middleware enforced on every unsafe method for session-authenticated requests. The SPA reads the token from a dedicated `GET /api/v1/auth/csrf` response (cookie `csrftoken`, not HttpOnly by Django design; the token is not a credential) and sends it in `X-CSRFToken`. The login endpoint is also CSRF-protected. `CSRF_TRUSTED_ORIGINS` is the single configured base URL. Additionally verify `Origin`/`Referer` on unsafe requests.
- Bearer-token requests are not cookie-authenticated, so CSRF does not apply to them. Authentication classes are separate: a request that presents both is treated as session-authenticated (CSRF enforced). Mobile clients never send cookies by design (React Native stores none for the API client, tested).
- No tokens in `localStorage` or `sessionStorage` on web.

### 3a.2 Mobile tokens
- Login: `POST /auth/token` with credentials and device label returns `{access_token, access_expires_at, refresh_token, refresh_expires_at}`. Tokens are 256-bit random values, stored server-side as SHA-256 hashes (high-entropy tokens do not need a slow hash). Lookup by hash.
- Access lifetime about 15 minutes. Refresh lifetime 30 days sliding with an absolute cap (proposed 90 days).
- **Rotation**: every refresh returns a new refresh token and invalidates the presented one. Tokens belong to a **family** (one login on one device).
- **Reuse detection**: presenting an already-rotated or revoked refresh token revokes the entire family (all its access and refresh tokens) and writes a security audit event; the legitimate client must log in again.
- **No grace window** in the initial design (simplest, strongest). Consequence: if a refresh response is lost in transit, the next refresh looks like reuse and the user logs in again. Clients must serialize refreshes (single-flight) and persist the new token before using it. A short grace window (about 10 s, same response replay) is an option if field data shows this hurts (DR-41).
- Refresh and token endpoints: throttled, never log tokens, response `Cache-Control: no-store`.
- Storage: `expo-secure-store` (iOS Keychain with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`; Android Keystore-backed encrypted storage); exclude from iCloud and Android auto-backup; never AsyncStorage, logs or crash reports. Access token kept in memory only; refresh token in secure storage.
- Logout: `POST /auth/logout` revokes the family; `POST /auth/logout-all` revokes all families of the user. Local wipe even if the network call fails.

### 3a.3 Immediate deactivation and revocation
- Every authenticated request loads the user and token/session from the database, so there is no stale authorization window. Checks: user `is_active`, token not revoked/expired, session valid.
- Deactivation, password change/reset by administrator, and `logout-all` revoke sessions and tokens in the same transaction as the change. Password change by the user revokes all other sessions/families.
- Role and permission changes need no revocation because permissions are evaluated per request.
- Mobile: 401 `SESSION_REVOKED` triggers wipe of secure storage and return to login; no automatic retry.
- Deactivated users get the same generic login error as wrong passwords (no enumeration), but the audit/login history records the reason.

### 3a.4 Login throttling (no Redis)
- Counters derive from the `LoginEvent` table (indexed on identifier-hash and IP and time) so no extra store is needed and it works across gunicorn workers.
- Policy (proposed): after 5 failures for an (identifier, IP) pair within 15 minutes, add progressive delay (the response waits or returns 429 with `Retry-After`: 30 s, 1 min, 5 min, 15 min cap). Per-IP ceiling (for example 30 failures per 15 minutes across identifiers). Successful login resets the pair counter.
- No permanent lockout. A lock that blocks the account regardless of IP is deliberately avoided; administrators can force a reset.
- Real client IP only from nginx via a trusted proxy setting (`X-Forwarded-For` accepted only from localhost). Tested.
- nginx `limit_req` on `/api/v1/auth/` (burst-tolerant) as a second layer.
- Responses and timing are the same for unknown user, wrong password and deactivated account (constant-work hash verification against a dummy hash).

### 3a.5 Password reset and first login
| Flow | When | Steps |
|---|---|---|
| Administrator-initiated (always available) | No SMTP, or user has no email | Admin with `accounts.user.reset_password` triggers reset. System creates a one-time temporary password shown **once** to the admin (or a one-time setup link). The account is flagged `must_change_password`. Existing sessions and tokens are revoked. First login forces a new password before any other API call (other endpoints return `PASSWORD_CHANGE_REQUIRED`). Audited. |
| Self-service by email (only if SMTP configured and DR-18 chooses email login) | User forgot password | `POST /auth/password/reset-request` always returns 202 (no enumeration). A single-use random token, stored hashed, valid 30 minutes, is emailed. `POST /auth/password/reset-confirm` sets the password, invalidates the token and all other reset tokens, revokes sessions/tokens, writes login history. Throttled per IP and per identifier. |
| First login for new users | Account creation | Same as the administrator flow (temporary password or setup link, forced change). |
Password rules: minimum length 12, Django common-password and similarity validators, Argon2id. Change requires the current password. No password hints. Full password policy engine is future scope.

### 3a.6 Mobile server URL configuration
- Entry: manual hostname/URL, or an invite deep link (`orgflow://connect?server=https://host`) opened through operating-system link handling. A QR code may encode the same link and be scanned with the phone's own camera; Phase 1 has **no in-app QR scanner** and no camera dependency. An invite link only pre-fills the server address, never carries credentials or tokens.
- Validation before saving: normalise to `https://host[:port]`; reject `http`, userinfo (`user@`), paths with credentials, and non-HTTPS redirects; require a valid certificate (no bypass, no pinning); call `GET /api/v1/system/info` and require a recognizable OrgFlow response.
- Exception: a test build may carry a built-in address (`ORGFLOW_DEFAULT_SERVER`, https only, fixed at build time, so not attacker-controlled). At a first start with nothing stored it is checked like any address and saved without the confirm step. If the check fails, the server screen opens with the address filled in and the reason. A server already stored always wins. After "Use a different server" (which clears the stored server) a restart returns to the built-in address.
- Show the resolved host and organization display name and ask the user to confirm ("You are connecting to X"), because a custom-scheme deep link can be triggered by a malicious page or app.
- Stored per installation; changing server requires logout and wipes tokens. One server at a time in the initial release.
- Android: cleartext traffic disabled; iOS: App Transport Security defaults. No analytics or crash reporting to third parties by default.
- Phishing consideration: the shared app can connect to any server entered, so users should enter only addresses given by their organization. Documented in user guidance. Per-client branded builds (DR-06b) can pin a server.

### 3a.7 API version compatibility
- `GET /api/v1/system/info` (unauthenticated, rate-limited, minimal): `{product, server_version, api_versions: ["v1"], min_app_version, organization_display_name?, auth_methods, features_public}`. Nothing about modules, users or configuration. Whether `organization_display_name` is public is a PO call (low risk; helps the confirm screen).
- Client sends `X-App-Version`, `X-App-Platform`, `X-API-Version-Supported`. Server compares with `min_app_version`; below it returns 426 `APP_UPDATE_REQUIRED`.
- App declares the API majors it supports. If the server lacks them (app newer than server), the app shows "server upgrade required" and stops.
- Additive-only changes within a major; unknown response fields ignored.

### 3a.8 Security-sensitive implementation requirements (checklist for P1-E)
1. Constant-time comparisons; hashed token storage; no token or password in logs, URLs, audit rows, error messages or crash reports.
2. All credential endpoints POST-only, `no-store`, throttled, CSRF rules as above.
3. Session/token revocation inside the same DB transaction as the triggering change.
4. One shared `SessionService` for web sessions and mobile token families so revocation logic exists once.
5. Argon2id with parameters set above the library defaults appropriate for the VPS size (benchmarked in P1-K); rehash on login when parameters change.
6. `SECRET_KEY` rotation procedure documented (rotating logs web sessions out; opaque tokens are unaffected).
7. Admin site disabled or restricted; no default accounts; the bootstrap command (DR-36) is the only way to create the first administrator.
8. Dependency review for any auth-related package (none planned beyond Django, argon2-cffi).

### 3a.9 Mandatory tests (all automated, P1-E; matrix tests in P1-J)
Web: login success and failure; session cookie flags present; session key changes at login; CSRF missing/invalid token rejected on login and every unsafe route; Origin mismatch rejected; idle and absolute expiry; logout invalidates server session (old cookie fails); password change revokes other sessions.
Mobile: token obtain; access expiry; refresh rotation (old token fails); **reuse of an old refresh token revokes the family** (subsequent use of the newest token fails); concurrent refresh with the same token (exactly one wins, family handling per policy); absolute lifetime cap; logout and logout-all; bearer request never needs CSRF; cookie plus bearer treated as session (CSRF enforced).
Deactivation: deactivating a user with a live session and live token family makes both fail on the next request with 401; deactivated user cannot log in; reactivation does not resurrect old tokens; role removal takes effect immediately; deactivation of the last administrator blocked.
Throttling: failure counters per (identifier, IP) and per IP; progressive delay; reset on success; spoofed `X-Forwarded-For` ignored from untrusted source; identical responses/timing class for unknown, wrong-password and deactivated.
Reset: admin reset forces change and blocks other endpoints until done; reset token single-use, expires, invalidated by newer request; email flow does not reveal account existence; sessions revoked on reset.
Storage/logging: no secrets in logs (log capture assertion in tests); token hashes only in DB (no plaintext column); fixtures contain no real credentials.
Mobile client: tokens written only to secure storage (mocked module assertion); forced logout wipes storage on `SESSION_REVOKED`; server URL validator rejects http, userinfo, bad certificates, non-OrgFlow responses; update-required and server-too-old screens; refresh single-flight under concurrent requests.
Version: `/system/info` shape; 426 for low `X-App-Version`; unknown-field tolerance in client contract tests.

## 4. Authorization
### 4.1 Permission model
Permission code: `<module>.<resource>.<action>` (`payroll.run.process`, `leave.application.approve`).
Roles grant permissions with a scope (BR-21): `own`, `reports`, `department`, `branch`, `organization`.
Users hold one or more roles; effective permission is the union of the scopes granted (never an intersection, no deny rules). Role definitions are data;
permission definitions come from module manifests. Resolution rules, escalation controls and audit events: [authorization-model.md](authorization-model.md).

### 4.2 Department and branch scope
Each employee belongs to a department and a branch. A user's accessible departments/branches are derived from their
employee record plus explicit **access targets on a role assignment** (`RoleAssignmentTarget`: department or branch with optional "include
descendants"). The scope resolver turns (user, permission) into a queryset filter, applied inside module selectors. Exact semantics,
examples and test scenarios: [authorization-model.md](authorization-model.md).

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
- Role and permission changes require `accounts.role.manage` (organization scope in Phase 1). Users cannot change their own role assignments (no self-assignment).
- The Administrator role holds installation-management permissions only. Business-data and sensitive permissions are never granted automatically (including to newly registered permissions) and reach people only through explicitly assigned roles; granting them needs `accounts.role.grant_sensitive` and is audited at security severity. See authorization-model.md section 6a.
- Last-administrator rule (BR-25). All role changes audited.
- Admin-only fields (is_active, role assignments) are not writable through profile endpoints.

## 5. Sensitive data
| Data | Controls |
|---|---|
| Employee personal/employment data | Dedicated permissions (`hr.private.view` (and `hr.private.update`, `hr.document_private.view`)) separate from the directory; directory exposes minimal fields. |
| Payroll (salary, payslips, bank details) | Separate `payroll.*` permissions; payslip endpoint is `own` scope for employees; reports require explicit permission; every payroll view of an individual salary by someone other than the owner is audited (read-audit limited to payroll and private HR data). |
| Bank/national ID numbers | Field-level encryption at the application layer is an option (DR-39); at minimum, masked in responses/logs/audit and host disk is encrypted. |
| Audit logs | Read restricted to `audit.log.view` (part of the Administrator baseline); contents mask sensitive values (BR-97), so viewing audit does not expose payroll or private HR data. |
| Who holds sensitive access | `GET /sensitive-access` (`accounts.sensitive_access.view`) lists holders of sensitive permissions; every grant is audited at security severity. |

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
- Accepted exception (security review 2026-12-23, N5): the in-app view route sends a relaxed
  `Content-Security-Policy` (no `sandbox`, `style-src 'unsafe-inline'`, `default-src 'none'`, `frame-ancestors 'self'`)
  for `application/pdf` only, because the browser's PDF viewer does not run inside a sandbox. Every other previewable
  type gets the sandboxed media policy. The type is the stored, sniffed one; a test proves no other type gets the
  relaxed policy.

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
- Separate OS user for the app; env file `0600 root:root` (the directory `/etc/orgflow` is `0750 root:orgflow` so the service user can reach the FCM key file); app cannot write to its code directory.
- Database roles: `orgflow_migrator` (DDL, used only during upgrade) and `orgflow_app` (DML, no DDL, no
  UPDATE/DELETE on audit tables).
- Unattended security upgrades; fail2ban for SSH.
- Backups encrypted before leaving the server; restore tested (see operations docs).
- Dependency hygiene: lockfiles, `pip-audit`, `npm audit`, review of new dependencies (AGENTS.md rule).

### 11a. Accepted dependency advisories (open register; revisit at every Expo SDK upgrade and when fixes exist)
Accepted by the PO at the P1-A G1 gate (2026-12-10, decision-register.md Part H). `pnpm audit --prod` reports eight moderate findings (five distinct advisories). They are reached through Expo CLI and Jest tooling (build-time and test-time, not shipped in the app bundle) and no patched version is compatible with the Expo SDK 58 pinned tree. The policy gate is: no high or critical advisories (`pnpm audit --prod --audit-level=high`); `pip-audit` must be clean. *(Update 2026-12-12: that gate was replaced by the audit policy in section 11b, merged in PR #4, merge commit `f562b2d`, 2026-12-11. The acceptance of the eight moderate findings is unchanged. Scope note verified on 2026-12-12: `pnpm audit --dev` reports the same five advisory IDs as 9 moderate findings, because GHSA-c6wh-w8c3-cv3g also matches `glob@7.2.3`, which appears only in the development tree. These advisories are not remediated.)*
| Advisory | Package | Vulnerable range | Patched | Status | Follow-up owner | Review by |
|---|---|---|---|---|---|---|
| GHSA-g3hv-75wg-m249 | minimatch | >=7.0.0 <11.0.1 | >=11.0.1 | Accepted, revisit | Kiro reports; PO accepts or defers (G-2) | Next milestone gate report (P1-B), and no later than **2027-01-11 (PROPOSED by Kiro, needs PO confirmation)**; formal review at P1-K and every Expo SDK upgrade |
| GHSA-c859-jr93-m5j4 | minimatch | >=7.4.0 <=11.0.7 | >=11.0.8 | Accepted, revisit | Kiro reports; PO accepts or defers (G-2) | Next milestone gate report (P1-B), and no later than **2027-01-11 (PROPOSED by Kiro, needs PO confirmation)**; formal review at P1-K and every Expo SDK upgrade |
| GHSA-3g3m-2fjr-6pw4 | glob | >=9.0.0 <13.0.7 | >=13.0.7 | Accepted, revisit | Kiro reports; PO accepts or defers (G-2) | Next milestone gate report (P1-B), and no later than **2027-01-11 (PROPOSED by Kiro, needs PO confirmation)**; formal review at P1-K and every Expo SDK upgrade |
| GHSA-qxr8-q827-836c | glob | >=13.0.5 <=14.0.5 | >=14.0.6 | Accepted, revisit | Kiro reports; PO accepts or defers (G-2) | Next milestone gate report (P1-B), and no later than **2027-01-11 (PROPOSED by Kiro, needs PO confirmation)**; formal review at P1-K and every Expo SDK upgrade |
| GHSA-c6wh-w8c3-cv3g | glob | <=14.0.5 | >=14.0.6 | Accepted, revisit | Kiro reports; PO accepts or defers (G-2) | Next milestone gate report (P1-B), and no later than **2027-01-11 (PROPOSED by Kiro, needs PO confirmation)**; formal review at P1-K and every Expo SDK upgrade |
| GHSA-4x64-245j-54h4 | css-what (via react-native-svg > css-select) | >=3.0.0 <8.1.0 | >=8.1.0 | Reported 2026-12-15 (review of the FCM change); **not yet accepted by the PO**. Parses CSS selectors of SVG content; OrgFlow renders only its own fixed SVG charts, never SVG from the network | Kiro reports; PO accepts or defers | 2027-01-11 (proposed, needs PO confirmation); revisit at the next react-native-svg or Expo SDK upgrade |
| GHSA-2xp8-p559-r942 | css-what (via react-native-svg > css-select) | >=2.0.0 <8.1.0 | >=8.1.0 | Reported 2026-12-15 (review of the FCM change); **not yet accepted by the PO**. Parses CSS selectors of SVG content; OrgFlow renders only its own fixed SVG charts, never SVG from the network | Kiro reports; PO accepts or defers | 2027-01-11 (proposed, needs PO confirmation); revisit at the next react-native-svg or Expo SDK upgrade |
| GHSA-9j36-46c5-8qff | css-what (via react-native-svg > css-select) | >=3.0.0 <8.1.0 | >=8.1.0 | Reported 2026-12-15 (review of the FCM change); **not yet accepted by the PO**. Parses CSS selectors of SVG content; OrgFlow renders only its own fixed SVG charts, never SVG from the network | Kiro reports; PO accepts or defers | 2027-01-11 (proposed, needs PO confirmation); revisit at the next react-native-svg or Expo SDK upgrade |
Owner and review-by columns added 2026-12-11 to meet decision D-4 (moderate findings are tracked with an owner and a review-by date). The other columns and the acceptance rationale above are unchanged. **The review-by date is a proposal, not a PO decision:** the governance schedule is milestone-based and gives no calendar date, so the date 2027-01-11 (one month after the D-4 decision) is offered for the PO to confirm or replace. Until the PO confirms it, the binding trigger is the milestone-gate report required by G-2. Scope: these eight findings are reported by `pnpm audit --prod` because the packages sit under the runtime dependency `expo` (Expo CLI) and under Jest tooling; the rationale above states they are build-time and test-time tooling. No fix or compatibility result for them has been verified: newer `minimatch` (11.0.12) and `glob` (15.0.3) releases exist on npm, but whether their dependents accept them was not tested.
Resolved earlier: three high-severity `js-yaml` advisories, removed by a root pnpm override to `js-yaml` >=4.3.2 (approved deviation; Expo doctor, export and prebuild still pass).

**Interim risk position for the `cross-spawn` advisories (finding F-12, decision D-3 Option A, recorded 2026-12-11).** These are **development-tooling findings, not production-dependency findings**: `pnpm audit --prod` does not report them, and `pnpm audit --dev` does. They were not covered by the G1 acceptance of the eight moderate findings.
| Advisory | Package | Severity | Vulnerable range | Patched | Dependency path | Status |
|---|---|---|---|---|---|---|
| GHSA-ghv9-86vm-4v8m | cross-spawn | critical | >=7.0.0 <7.1.0 | >=7.1.0 | `@orgflow/api-client` (dev) > `@hey-api/openapi-ts@0.99.0` > `@hey-api/shared@0.5.0` > `cross-spawn@7.0.6` | Interim acceptance, remediation approved (Option B) |
| GHSA-m6qr-m48x-3xhh | cross-spawn | high | >=7.0.4 <7.1.0 | >=7.1.0 | same | Interim acceptance, remediation approved (Option B) |
| GHSA-w3gc-668g-rf8f | cross-spawn | high | >=7.0.0 <7.1.1 | >=7.1.1 | same | Interim acceptance, remediation approved (Option B) |
Rationale (facts from the 2026-12-11 investigation): all three are Windows-specific; the vulnerable call in `@hey-api/shared` runs only for `postProcess` entries, and `packages/api-client/openapi-ts.config.ts` sets none; the generator is a devDependency of `@orgflow/api-client` and `cross-spawn@7.0.6` is not in the mobile dependency tree (mobile resolves `cross-spawn@7.1.2`). No released generator version fixes it (`@hey-api/openapi-ts@0.99.0` and `@hey-api/shared@0.5.0` are the latest releases and pin 7.0.6). Owner: Product Owner (acceptance authority); Kiro reports. Review-by: 2026-12-18 (date proposed by Kiro, adjustable by the PO). Re-review immediately if a `postProcess` option is added or a Windows developer machine is used. Remediation: the F-12 pull request (`fix/orgflow-cross-spawn-security`).

**Post-merge status (2026-12-12; the interim position above is kept as the historical record of 2026-12-11).** The remediation (D-3 Option B) is merged in PR #4, merge commit `f562b2d`, 2026-12-11: the root pnpm override `"@hey-api/shared>cross-spawn": "7.1.2"` in `package.json`. Verified on `main` on 2026-12-12: `pnpm-lock.yaml` contains no `cross-spawn@7.0.6`; `pnpm why cross-spawn -r` resolves only `cross-spawn@7.1.2` (patched for all three advisories); `pnpm audit --dev` reports 0 critical and 0 high findings (9 moderate, see above); `make test-contract` passes, so the generator works with 7.1.2. The three advisories are therefore remediated in this repository's dependency tree by the override, not by an upstream fix: `@hey-api/shared@0.5.0` still pins `cross-spawn@7.0.6`. The override must stay until the generator ships a patched dependency; re-check it at every generator upgrade. The interim acceptance (Option A) and its proposed review-by date 2026-12-18 no longer cover an open exposure; closing finding F-12 is the PO's decision (finding-register.md).

**Follow-up process for accepted advisories (decision G-2, finding F-08).** Kiro reports the dependency advisory status (production and development, separately) in every milestone gate report. A formal security review of the open advisories takes place at P1-K and at each Expo SDK upgrade. The Product Owner retains acceptance and deferral authority; nothing is accepted or deferred without a Part H entry.

### 11b. Dependency audit policy (approved by the PO as decision D-4, 2026-12-11)
The policy below is approved. *Historical (2026-12-11, before the merge):* the tooling that enforces it is delivered by the F-12 pull request; until that pull request is merged `make check-security` still runs the older gate (`pnpm audit --prod --audit-level=high`), so development-only high and critical advisories are not detected by it.

**Implementation on `main` (merged in PR #4, merge commit `f562b2d`, 2026-12-11; verified 2026-12-12).** `make check-security` runs `bandit`, `pip-audit`, then `python3 scripts/audit_policy.py`, then the secret scan. `scripts/audit_policy.py` runs `pnpm audit --prod --json` and `pnpm audit --dev --json` and prints the counts per severity for each scope separately. It fails (exit 1) when: a high or critical finding in either scope has no waiver in `scripts/audit-waivers.json` matching its exact advisory ID, package and dependency path; a waiver lacks a required field, has a field that is not a string, has a `review_by` that is not an exact, real `YYYY-MM-DD` date, or has a `review_by` date in the past; the audit reports high or critical counts that its advisory list does not contain; or the waiver file or audit output is malformed. A finding that pnpm reports without a path still counts and cannot be waived by any path. Moderate and lower findings are printed and never fail. A waiver that matches no current finding is reported as removable. The waiver list is empty on `main`. The tests are in `backend/tests/test_audit_policy.py` (49 cases). Result on `main` on 2026-12-12: production 0 critical, 0 high, 8 moderate; development 0 critical, 0 high, 9 moderate; policy passed. Implementing the policy does not remediate any advisory: the moderate findings in section 11a remain open.
1. Production and development dependencies are audited and **reported separately** (for example `pnpm audit --prod` and `pnpm audit --dev`), with counts per severity for each scope. A development-only advisory is never described as a production vulnerability.
2. A high or critical advisory in **either** scope fails the check unless a documented waiver matches it.
3. A waiver records: advisory ID, package, dependency path, rationale, owner and review-by date.
4. A waiver whose review-by date has passed fails the check.
5. A waiver matches only the exact advisory ID, package and path it lists. A new advisory, or the same advisory on a new path, is not hidden by an existing waiver and fails the check.
6. Moderate findings are reported (not failing) and are tracked in section 11a with an owner and a review-by date.
7. `pip-audit` must stay clean.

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


## 3a.10 Optional two-step sign-in (PO decision 2026-12-23, item N2)

- TOTP per RFC 6238 with the standard library (HMAC-SHA1, 6 digits, 30 s step; the previous and the next step are accepted; a step is accepted once, `last_step`). `accounts.twostep` holds the code.
- The 160-bit secret is stored in its own table (`accounts_twostepsecret`), used only by `accounts`, never returned after setup, never logged or audited. It is not encrypted at rest (the repository has no field-encryption helper and no new dependency was allowed); the database and its backups are the protection. Recovery codes are stored as SHA-256 hashes and work once.
- After a correct password for an account with two-step on, no session is created: `202` with a single-use challenge (5 minutes, bound to the account and to the client type, five wrong codes burn it). `POST auth/two-step/verify` completes the web session or issues the mobile tokens. Wrong codes slow the account (`ORGFLOW_TWO_STEP_FAILURE_LIMIT`, same growing delays, never a lock-out); a correct password does not clear that count.
- Password reset keeps two-step. Only an Owner resets another person's two-step (security audit; sessions end).
- Organization setting `require_two_step` (only an Owner changes it): a holder of a sensitive level without two-step gets `two_step_required` on the session and the API gate answers `403 TWO_STEP_SETUP_REQUIRED` to every view except sign-out, `/me`, password change and the setup views. The flag is set at sign-in and when the setting changes; a sensitive level given later applies at the next sign-in.
