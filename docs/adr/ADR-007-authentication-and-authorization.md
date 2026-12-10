# ADR-007: Authentication and authorization

Status: PROPOSED
Date: 2026-12-10

## Context
Web, Android and iOS share one backend. Deactivated users must lose access immediately. Permissions depend on role,
scope (department/branch/own) and module availability. Payroll and employee data are sensitive.

## Problem
Pick the authentication mechanisms, token/session handling, and authorization model.

## Options considered
Authentication:
1. Django session cookie for web + opaque DB-backed rotating tokens for mobile.
2. One JWT scheme (SimpleJWT) for all clients.
3. OAuth2/OIDC provider (django-oauth-toolkit or external IdP).
4. Cookie sessions for all clients.

Authorization:
a. Django `contrib.auth` permissions and groups only.
b. Custom permission registry from module manifests; roles grant permissions with scopes; scope-aware selectors.
c. Object-level permission library (django-guardian, rules).

## Decision / recommendation
- Authentication: **option 1.** Web uses `HttpOnly`/`Secure`/`SameSite=Lax` session cookies with CSRF protection and
  same-origin API. Mobile uses a short-lived opaque access token and a rotating refresh token (reuse detection),
  hashed in the database, stored in Keychain/Keystore. Argon2id passwords. Server-side revocation on deactivation.
  Why not JWT: no immediate revocation without a lookup, key management, algorithm pitfalls. (DR-05)
- Authorization: **option b.** Permission codes `<module>.<resource>.<action>`, role grants with scope
  (`own`, `reports`, `department`, `branch`, `organization`), access targets (departments/branches) attached to a role assignment for extra ranges,
  objects fetched via scope-aware selectors, 404 on out-of-scope. The module gate (ADR-008) is checked first and is
  independent of permissions. (DR-10)
- Employee and user are separate records, one-to-one optional (DR-11).
- Password reset/first login mechanism depends on email availability (DR-18).

## Consequences
- Two client auth paths to implement and test; both backed by the same user/revocation model.
- Small amount of security-critical custom code (token lifecycle); needs dedicated tests and review.
- Authorization logic lives in services/selectors, testable without HTTP.
- MFA, device lists, password policies are future work with clear extension points.

## Risks
| Risk | Mitigation |
|---|---|
| Custom token bugs | Narrow implementation, tests for rotation/reuse/revocation, security review before Phase 1 sign-off. |
| Scope model too coarse or complex | Validate with PO on real roles (DR-10) before Phase 1 role UI. |
| Developers bypass selectors | Lint/grep rule and authorization matrix test generated from route registry. |
| Session and token paths diverge | One `SessionService` API used by both. |

## Related
ADR-008, security-architecture.md.

## Revision history
- 2026-12-10 (revision 2, after PO review): the built-in Administrator no longer receives all permissions. It holds a fixed installation-management baseline; business-data and sensitive permissions require explicitly assigned roles; new permissions are never auto-granted; no self-assignment (authorization-model.md section 6a, DR-10f). Union model unchanged, no deny rules. Status unchanged (PROPOSED).
- 2026-12-10 (review): authentication details expanded in security-architecture.md section 3a (CSRF mechanics, token family and reuse rules, no-grace refresh, throttling without Redis,
  password reset flows, mobile server URL validation, `/system/info`, mandatory tests). Authorization semantics moved to authorization-model.md: union of scopes, access targets bind to a role
  assignment (not the user), role administration organization-scope only in Phase 1, protected Administrator role. No OAuth or external service introduced. Status unchanged (PROPOSED).
