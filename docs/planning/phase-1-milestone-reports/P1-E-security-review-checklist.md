# Authentication: independent security review checklist (prepared in P1-E for P1-L)

For a reviewer who did not write the code. Each item names where to look and how to verify.

| # | Check | Where | How to verify |
|---|---|---|---|
| 1 | Credentials are 256-bit random and stored only as SHA-256 | `accounts/tokens.py`, `accounts/models.py` | Read the code; `test_tokens_are_stored_only_as_hashes` dumps every row of the auth and audit tables |
| 2 | Constant-time behavior for unknown, wrong-password and deactivated logins | `accounts/services.py::check_credentials`, `passwords.py::dummy_check` | `test_identical_responses_and_work_for_unknown_wrong_password_and_deactivated` |
| 3 | Every authenticated request reads session state from the database | `accounts/sessions.py::authenticate_web`, `authenticate_access_token` | Deactivate a user mid-session (`scripts/demo-auth.sh`) |
| 4 | Revocation in the same transaction as the triggering change | `services.py` (`deactivate_user`, `change_password`, `admin_reset_password`, `confirm_password_reset`) | Each function is `@transaction.atomic` and calls `sessions.revoke_all` inside it |
| 5 | One `SessionService` for web and mobile | `accounts/sessions.py` | No other module writes `AuthSession`/`AuthToken` |
| 6 | Refresh reuse revokes the family and is committed before the error | `sessions.py::refresh` | `test_reuse_of_an_old_refresh_token_revokes_the_family`, concurrent refresh test |
| 7 | CSRF on every unsafe session request, including login; Origin checked | `accounts/authentication.py`, `api.py::WebLoginView` | `test_login_requires_csrf`, `test_every_unsafe_route_requires_csrf_with_a_session`, `test_origin_mismatch_is_rejected` |
| 8 | Cookie flags | `api.py::_set_session_cookie`, settings | `test_production_cookie_uses_host_prefix_and_secure`; `curl -i` in the demo |
| 9 | Throttling cannot be bypassed with forged `X-Forwarded-For` | `common/middleware.py::client_ip` | `test_spoofed_forwarded_for_from_an_untrusted_source_is_ignored` |
| 10 | No secrets in logs, URLs, audit rows or error messages | access log middleware, audit masking | `test_no_secrets_in_logs`; audit masking tests |
| 11 | Forced password change blocks everything else | `modules/gates.py::GatePermission` | `test_new_user_must_change_the_temporary_password` |
| 12 | No admin site, no default accounts; first administrator only by the bootstrap command (P1-F) | `settings.INSTALLED_APPS`, `create_dev_user` refuses outside dev/test | Read settings; `test_create_dev_user_command` |
| 13 | Argon2id parameters above library defaults; rehash on change | `accounts/passwords.py` | `test_production_hasher_parameters_are_above_library_defaults`, `test_password_is_rehashed_when_parameters_change`; benchmark in P1-K |
| 14 | No auth dependency beyond Django and argon2-cffi | `backend/pyproject.toml` | Diff of `uv.lock` in P1-E is empty |
