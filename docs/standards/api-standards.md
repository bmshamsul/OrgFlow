# API Standards

Status: PROPOSED (ADR-010). Base path: `/api/v1`.

## 1. Versioning
- Major version in the path. Within v1: additive changes only (new endpoints, new optional fields, new enum values
  that clients must tolerate). Removing/renaming/retyping is a new major version.
- Deprecation: `Deprecation` and `Sunset` response headers, listed in release notes; keep for at least two minor releases
  or six months, whichever is longer (proposal).
- Mobile compatibility: apps send `X-App-Version` and `X-App-Platform`. Server has a configured minimum supported
  version; below it, requests return `426`-style `APP_UPDATE_REQUIRED` (HTTP 426) and the app shows an update prompt.
  Unknown fields in responses must be ignored by clients.

## 2. Authentication
- Web: session cookie + `X-CSRFToken` on unsafe methods.
- Mobile: `Authorization: Bearer <access token>`; refresh via `POST /auth/token/refresh/` (rotation, reuse detection).
- Auth endpoints: `GET /auth/csrf` (web), login (web session), token obtain (mobile), refresh, logout, logout-all, `me` (bootstrap), change password, password reset (administrator-initiated; self-service request/confirm only if SMTP is configured). Details: security-architecture.md section 3a.
- Discovery: `GET /system/info` (unauthenticated, rate-limited, minimal) returns product, server version, supported API versions, minimum app version and auth methods. Used by the mobile app to validate a server URL and by clients for compatibility checks.
- 401 = not authenticated/expired (`NOT_AUTHENTICATED`, `TOKEN_EXPIRED`, `SESSION_REVOKED`); 403 = authenticated but not permitted.

## 3. Authorization
- Every view declares `module` (and `feature` where applicable) and `required_permission`. Undeclared = startup
  failure. See module-architecture.md.
- Check order (DR-09, approved 2026-12-10; each check is separate and independently testable):
  1. **Authentication**: not authenticated or revoked gives `401` (`NOT_AUTHENTICATED`, `TOKEN_EXPIRED`, `SESSION_REVOKED`); a deactivated user's sessions and tokens are revoked, so they also get `401`.
  2. **Module gate**: the view's `module` is disabled gives `403 MODULE_DISABLED`.
  3. **Feature gate**: the view's `feature` is disabled while the module is enabled gives `403 FEATURE_DISABLED`.
  4. **Permission check**: the caller lacks the required permission gives `403 PERMISSION_DENIED`.
  5. **Scope-limited object lookup**: the record is loaded through a scope-aware selector; a record outside the caller's scope (or absent) gives `404 NOT_FOUND`. This step is part of the authorization model, not of DR-09.
  A user who holds every permission, including an administrator, is stopped by steps 2 and 3 exactly like any other user.
- Responses never include fields the caller lacks permission to see (separate serializers per audience instead of conditional nulls where practical).

## 4. Resource conventions
- Plural nouns, kebab-case: `/employees/`, `/leave-applications/`. IDs are UUIDs: `/employees/{id}/`.
- Standard verbs: `GET` list/detail, `POST` create, `PATCH` partial update, `PUT` only where full replace is meaningful,
  `DELETE` where deletion is allowed (otherwise state transitions).
- State transitions as action sub-resources: `POST /leave-applications/{id}/approve/` (not PATCH status).
- Idempotency: `Idempotency-Key` header on creates called by mobile (check-in, expense submit); server stores key + result for 24 h per user.
- Concurrency: `ETag`/`If-Match` or an explicit `version` field on records edited by many people (settings, approvals); stale writes return `409 CONFLICT`.

## 5. Request/response shape
- JSON, UTF-8. Field names `snake_case`. Timestamps ISO 8601 UTC (`2026-12-10T08:44:59Z`). Dates `YYYY-MM-DD`.
- Money: a decimal string plus an ISO 4217 currency code field (`"amount": "1234.50", "currency": "<code>"`); never floats.
  (Currency and locale are undecided, DR-12.)
- Success responses return the resource (or a `results` list), no extra envelope. `201` for create with `Location`.
- Empty success: `204`.

## 6. Pagination
- Tables: `GET /resources/?page=1&page_size=25` -> `{ "count": n, "page": 1, "page_size": 25, "results": [...] }`.
  Default 25, maximum 100.
- Feeds (notifications, messages, audit, activity): cursor `?cursor=<opaque>&limit=50` -> `{ "next": "<cursor>|null", "results": [...] }`.
- Sorting: `?ordering=-created_at` against an allowlist per endpoint.

## 7. Filtering and search
- Explicit allowlisted query parameters per endpoint (`?department=<id>&status=active&q=name`). Unknown filters
  return `400 INVALID_FILTER`, not silently ignored.
- `q` for text search where supported (employee directory).
- Date ranges: `from`/`to` (inclusive dates).

## 8. Validation
- Serializer validation for shape and basics; service validation for business rules. Field errors collected, not first-fail.
- Max lengths and ranges documented in the schema.

## 9. Error responses
Single shape for every non-2xx:
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "One or more fields are invalid.",
    "details": [{ "field": "start_date", "code": "REQUIRED", "message": "This field is required." }],
    "request_id": "01J..."
  }
}
```
| HTTP | Typical codes |
|---|---|
| 400 | `VALIDATION_ERROR`, `INVALID_FILTER`, `MALFORMED_REQUEST` |
| 401 | `NOT_AUTHENTICATED`, `TOKEN_EXPIRED`, `SESSION_REVOKED` |
| 403 | `PERMISSION_DENIED`, `MODULE_DISABLED`, `FEATURE_DISABLED` (DR-09), `ACCOUNT_DEACTIVATED`, `PASSWORD_CHANGE_REQUIRED` |
| 404 | `NOT_FOUND` (includes out-of-scope) |
| 409 | `CONFLICT`, `STATE_INVALID`, `DEPENDENCY_VIOLATION` |
| 413 / 415 | `FILE_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE` |
| 426 | `APP_UPDATE_REQUIRED` |
| 429 | `RATE_LIMITED` (with `Retry-After`) |
| 500 | `INTERNAL_ERROR` (request_id only; no internals) |
Codes are stable API contract; messages are for humans and may change. Message language per DR-12.

## 10. File upload and download
- Upload: `POST /files/` multipart (`file`, optional `purpose`). Returns `{ id, name, size, content_type, sha256 }`.
  Server checks size limit, content-sniffed type allowlist, sanitizes name, stores under a random key.
- Link: records take file IDs (`attachment_ids: [...]`); the owning module validates the uploader owns unattached files.
- Download: `GET /files/{id}/download/` authorized through the owner record's rules; `Content-Disposition`
  and `nosniff` set; served via internal redirect.
- Unattached uploads expire after 24 h.
- Mobile uploads may be large images; client compresses/resizes before upload (limits in config).

## 11. Imports and exports
- Import is a multi-step resource: create batch (upload) -> map columns -> preview/validate -> commit. Long work is a job; poll `GET /imports/{id}/`.
- Exports: CSV by default (injection-safe: cells beginning with `=`, `+`, `-`, `@` are prefixed); large exports are jobs with a download link.

## 12. Bootstrap endpoint
`GET /me/` returns: user, linked employee summary, roles, **effective permissions with scopes**, **enabled modules and
features**, organization basics, minimum app version info. Clients cache it briefly; the server rechecks everything.

## 13. Rate limiting and caching
- Auth endpoints: nginx per-IP limit plus per-account throttle. Expensive endpoints: per-user DRF throttle.
- `Cache-Control: no-store` on authenticated JSON by default. ETags allowed for static reference data.

## 14. Documentation
- OpenAPI 3 generated by drf-spectacular; committed as `packages/api-client/openapi.json`. Every operation has
  summary, auth requirement, permission, module, error codes. CI fails when generation emits warnings or the
  committed schema is stale.
- Interactive docs are disabled or authenticated in production (decide in Phase 1).

## 15. Mobile considerations
- Responses sized for mobile (no large embedded lists); detail endpoints expose `*_summary` expansions rather than client-side joins.
- All mutating mobile calls safe to retry (idempotency keys, conflict codes).
- Deactivation/revocation arrives as 401 `SESSION_REVOKED`; app clears secure storage and returns to login.
- Time: server is the source of truth for check-in time; client may send a device timestamp for audit only.
