# `accounts` core capability (authentication part, P1-E)

Purpose: users (DR-11, DR-18), web sessions and mobile token families, login history and throttling, password change and resets (security-architecture.md 3a). Roles and permissions are added in P1-F.

## HTTP endpoints (`/api/v1`, module `accounts`, feature `accounts.auth`)
| Method and path | Access | Notes |
|---|---|---|
| `GET auth/csrf` | public | Sets the `csrftoken` cookie and returns `csrf_token` for `X-CSRFToken`. |
| `POST auth/login` | public, **CSRF required** | Web login; sets the session cookie; rotates any previous session of the browser. |
| `POST auth/token` | public | Mobile login: `{access_token, access_expires_at, refresh_token, refresh_expires_at, user}`. |
| `POST auth/token/refresh` | public | Rotation; reuse of a rotated token revokes the family (`SESSION_REVOKED`, security audit). |
| `POST auth/logout` / `auth/logout-all` | authenticated | End this session or family / all of the user's. |
| `POST auth/password/change` | authenticated | Needs the current password; revokes the other sessions; rotates the web session key. |
| `POST auth/password/reset-request` / `reset-confirm` | public | Only when SMTP is configured (DR-18); otherwise 404. Always 202 for requests. |
| `GET me` | authenticated | User and linked employee (roles and modules arrive in P1-G). |
Credential responses are `Cache-Control: no-store` and scoped-throttled (`auth`: 30/min per client) in addition to the login throttle.

## Cookie and token behavior
- Web session cookie: `__Host-orgflow_session` in production (`Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain`); `orgflow_session` without `Secure` in development and tests (plain-HTTP localhost). Idle 30 minutes (sliding), absolute 12 hours.
- CSRF: every unsafe request with a session cookie needs `X-CSRFToken` and a matching `Origin` (when sent); `CSRF_TRUSTED_ORIGINS` is `ORGFLOW_PUBLIC_URL`. A request with a session cookie is session-authenticated even if it also sends a bearer token.
- Mobile: access 15 minutes; refresh 30 days sliding, absolute cap 90 days per family; no grace window (DR-41), so clients refresh single-flight and store the new refresh token before using it.
- Every credential is 256 random bits stored as SHA-256; plain values appear only in the response or cookie. Every authenticated request reads the session from the database, so deactivation, resets and logouts take effect on the next request.
- 401 codes: `NOT_AUTHENTICATED` (missing, unknown or expired session), `TOKEN_EXPIRED` (access token; refresh), `SESSION_REVOKED` (revoked or user deactivated; mobile wipes storage), `INVALID_CREDENTIALS` (login). 403 `PASSWORD_CHANGE_REQUIRED` while a forced change is pending (only `me`, password change and logout work).

## Login throttling (no Redis)
From `LoginEvent`: after 5 failures for an (identifier, IP) pair in 15 minutes, delays of 30 s, 1 min, 5 min, then 15 min (429 `RATE_LIMITED` with `Retry-After`); 30 failures per IP in 15 minutes across identifiers; success resets the pair. `X-Forwarded-For` is used only behind the proxy and only from loopback. Unknown account, wrong password and deactivated account return the same body after one Argon2 verification each.

## Interface (`orgflow.modules.accounts.interface`)
`create_user` (temporary password returned once, `must_change_password`), `link_employee`, `deactivate_user` / `reactivate_user` (revocation in the same transaction; old tokens are never resurrected), `admin_reset_password` (temporary password returned once; HTTP endpoint with `accounts.user.reset_password` in P1-F), `revoke_all`, `self_service_reset_available`.

## Development
`manage.py create_dev_user --email x@example.invalid` (development/test only). `scripts/demo-auth.sh` walks the flows against a local dev server.
