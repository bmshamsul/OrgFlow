"""Authentication endpoints (api-standards.md 2; security-architecture.md 3a). Every view declares
its module, feature and access explicitly; credential endpoints are POST-only, ``no-store`` and
throttled."""

from collections.abc import Mapping
from typing import Any, ClassVar, cast

from django.conf import settings
from django.db import transaction
from django.middleware.csrf import get_token, rotate_token
from drf_spectacular.utils import OpenApiResponse, extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.errors import ValidationFailed, error_body
from orgflow.common.schema import error_response
from orgflow.common.throttles import ClientAddressScopedThrottle
from orgflow.modules.accounts import services, sessions, twostep
from orgflow.modules.accounts.authentication import enforce_csrf
from orgflow.modules.accounts.authorization import effective_permissions, role_names
from orgflow.modules.accounts.models import AuthSession, User
from orgflow.modules.accounts.tokens import digest
from orgflow.modules.modules.interface import AUTHENTICATED, PUBLIC, DeclaredAPIView, current
from orgflow.modules.notifications.interface import push_environment_ready
from orgflow.modules.organization.interface import organization as find_organization

FEATURE = "accounts.auth"
NO_STORE = {"Cache-Control": "no-store"}


class _AuthView(DeclaredAPIView):
    module = "accounts"
    feature: ClassVar[str | None] = FEATURE
    throttle_classes = [ClientAddressScopedThrottle]
    throttle_scope = "auth"


class _PublicCredentialView(_AuthView):
    """Credential endpoints read no session: a stale cookie must not block a new login."""

    access = PUBLIC
    authentication_classes: list[Any] = []


def _throttled(wait: int) -> Response:
    return Response(
        error_body("RATE_LIMITED", "Too many attempts. Try again later."),
        status=429,
        headers={"Retry-After": str(wait), **NO_STORE},
    )


def _data(request: Request) -> Mapping[str, Any]:
    if not isinstance(request.data, Mapping):
        raise ValidationFailed("The request body must be a JSON object.")
    return request.data


def _user(request: Request) -> User:
    return cast(User, request.user)


def _session(request: Request) -> AuthSession:
    return cast(AuthSession, request.auth)


def _user_agent(request: Request) -> str:
    return str(request.META.get("HTTP_USER_AGENT", ""))[:200]


_Credentials = inline_serializer(
    "Credentials", {"email": serializers.CharField(), "password": serializers.CharField()}
)
_UserSummary = inline_serializer(
    "UserSummary",
    {
        "id": serializers.UUIDField(),
        "email": serializers.EmailField(),
        "display_name": serializers.CharField(),
        "must_change_password": serializers.BooleanField(),
    },
)
_Challenge = inline_serializer(
    "TwoStepChallenge",
    {
        "two_step_required": serializers.BooleanField(),
        "challenge": serializers.CharField(),
        "expires_at": serializers.DateTimeField(),
    },
)
_TokenPair = inline_serializer(
    "TokenPair",
    {
        "access_token": serializers.CharField(),
        "access_expires_at": serializers.DateTimeField(),
        "refresh_token": serializers.CharField(),
        "refresh_expires_at": serializers.DateTimeField(),
        "user": _UserSummary,
    },
)


def user_summary(user: User) -> dict[str, Any]:
    return {
        "id": user.pk,
        "email": user.email,
        "display_name": user.display_name,
        "must_change_password": user.must_change_password,
    }


def _set_session_cookie(response: Response, value: str) -> None:
    response.set_cookie(
        settings.ORGFLOW_SESSION_COOKIE,
        value,
        max_age=settings.ORGFLOW_WEB_ABSOLUTE_SECONDS,
        secure=settings.ORGFLOW_SESSION_COOKIE_SECURE,
        httponly=True,
        samesite="Lax",
        path="/",
    )


def _clear_session_cookie(response: Response) -> None:
    response.delete_cookie(settings.ORGFLOW_SESSION_COOKIE, path="/", samesite="Lax")


class CsrfView(_AuthView):
    """Sets the CSRF cookie and returns the token for ``X-CSRFToken`` (web only)."""

    access = PUBLIC
    authentication_classes: list[Any] = []

    @extend_schema(
        operation_id="authCsrf",
        summary="Get a CSRF token (web)",
        responses={200: inline_serializer("CsrfToken", {"csrf_token": serializers.CharField()})},
    )
    def get(self, request: Request) -> Response:
        return Response({"csrf_token": get_token(request._request)}, headers=NO_STORE)


class WebLoginView(_PublicCredentialView):
    @extend_schema(
        operation_id="authLogin",
        summary="Web login: sets the session cookie (CSRF required)",
        request=_Credentials,
        responses={
            200: OpenApiResponse(_UserSummary, "Signed in"),
            202: OpenApiResponse(_Challenge, "Second step required: send auth/two-step/verify"),
            401: error_response("INVALID_CREDENTIALS"),
            403: error_response("CSRF_FAILED"),
            429: error_response("RATE_LIMITED"),
        },
    )
    def post(self, request: Request) -> Response:
        enforce_csrf(request)
        try:
            user = services.check_credentials(
                _data(request).get("email"),
                _data(request).get("password"),
                channel="web",
                user_agent=_user_agent(request),
            )
        except services.LoginThrottled as exc:
            return _throttled(exc.wait)
        if twostep.is_enabled(user):
            return _challenge_response(
                twostep.begin_challenge(user, channel="web", user_agent=_user_agent(request))
            )
        return finish_web_login(request, user)


def finish_web_login(request: Request, user: User) -> Response:
    """Start the web session for a person who passed every sign-in step."""
    with transaction.atomic():
        # Session key rotation at login: a previous session of this browser is revoked.
        old = request.COOKIES.get(settings.ORGFLOW_SESSION_COOKIE)
        if old:
            previous = AuthSession.objects.filter(key_hash=digest(old)).first()
            if previous is not None:
                sessions.revoke_session(previous, reason="replaced_by_login")
        login = sessions.start_web_session(user, user_agent=_user_agent(request))
    response = Response(user_summary(user), headers=NO_STORE)
    _set_session_cookie(response, login.cookie_value)
    rotate_token(request._request)  # a new CSRF secret together with the new session
    return response


def _challenge_response(challenge: twostep.Challenge) -> Response:
    return Response(
        {
            "two_step_required": True,
            "challenge": challenge.token,
            "expires_at": challenge.expires_at,
        },
        status=202,
        headers=NO_STORE,
    )


class TokenObtainView(_PublicCredentialView):
    @extend_schema(
        operation_id="authToken",
        summary="Mobile login: returns an access and refresh token pair",
        request=inline_serializer(
            "TokenRequest",
            {
                "email": serializers.CharField(),
                "password": serializers.CharField(),
                "device_label": serializers.CharField(required=False),
            },
        ),
        responses={
            200: _TokenPair,
            202: OpenApiResponse(_Challenge, "Second step required: send auth/two-step/verify"),
            401: error_response("INVALID_CREDENTIALS"),
            429: error_response("RATE_LIMITED"),
        },
    )
    def post(self, request: Request) -> Response:
        try:
            user = services.check_credentials(
                _data(request).get("email"),
                _data(request).get("password"),
                channel="mobile",
                user_agent=_user_agent(request),
            )
        except services.LoginThrottled as exc:
            return _throttled(exc.wait)
        label = str(_data(request).get("device_label") or "")
        if twostep.is_enabled(user):
            return _challenge_response(
                twostep.begin_challenge(
                    user, channel="mobile", device_label=label, user_agent=_user_agent(request)
                )
            )
        return finish_token_login(request, user, label)


def finish_token_login(request: Request, user: User, device_label: str) -> Response:
    pair = sessions.start_token_family(
        user, device_label=device_label, user_agent=_user_agent(request)
    )
    return Response(_pair(pair, user), headers=NO_STORE)


def _pair(pair: sessions.TokenPair, user: User) -> dict[str, Any]:
    return {
        "access_token": pair.access_token,
        "access_expires_at": pair.access_expires_at,
        "refresh_token": pair.refresh_token,
        "refresh_expires_at": pair.refresh_expires_at,
        "user": user_summary(user),
    }


class TokenRefreshView(_PublicCredentialView):
    @extend_schema(
        operation_id="authTokenRefresh",
        summary="Rotate a refresh token; reuse revokes the whole family",
        request=inline_serializer("RefreshRequest", {"refresh_token": serializers.CharField()}),
        responses={200: _TokenPair, 401: error_response("NOT_AUTHENTICATED or SESSION_REVOKED")},
    )
    def post(self, request: Request) -> Response:
        value = _data(request).get("refresh_token")
        if not isinstance(value, str) or not value:
            raise sessions.not_authenticated()
        pair = sessions.refresh(value)
        return Response(_pair(pair, pair.session.user), headers=NO_STORE)


class LogoutView(_AuthView):
    access = AUTHENTICATED
    allowed_with_pending_password_change = True
    allowed_with_pending_two_step = True

    @extend_schema(
        operation_id="authLogout",
        summary="End this session or token family",
        request=None,
        responses={204: None},
    )
    def post(self, request: Request) -> Response:
        session = _session(request)
        with transaction.atomic():
            sessions.revoke_session(session, reason="logout")
            services.record_logout(_user(request), channel=session.kind)
        response = Response(status=204, headers=NO_STORE)
        _clear_session_cookie(response)
        rotate_token(request._request)
        return response


class LogoutAllView(_AuthView):
    access = AUTHENTICATED
    allowed_with_pending_password_change = True
    allowed_with_pending_two_step = True

    @extend_schema(
        operation_id="authLogoutAll",
        summary="End every session and token family",
        request=None,
        responses={204: None},
    )
    def post(self, request: Request) -> Response:
        with transaction.atomic():
            sessions.revoke_all(_user(request), reason="logout_all")
            services.record_logout(_user(request), channel=_session(request).kind)
        response = Response(status=204, headers=NO_STORE)
        _clear_session_cookie(response)
        return response


class PasswordChangeView(_AuthView):
    access = AUTHENTICATED
    allowed_with_pending_password_change = True
    allowed_with_pending_two_step = True

    @extend_schema(
        operation_id="authPasswordChange",
        summary="Change your password; other sessions are revoked",
        request=inline_serializer(
            "PasswordChange",
            {"current_password": serializers.CharField(), "new_password": serializers.CharField()},
        ),
        responses={200: _UserSummary, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        session = _session(request)
        user = services.change_password(
            _user(request),
            _data(request).get("current_password"),
            _data(request).get("new_password"),
            current_session=session,
        )
        response = Response(user_summary(user), headers=NO_STORE)
        if session.kind == AuthSession.Kind.WEB:
            # Rotate the session key after a password change (3a.1).
            with transaction.atomic():
                sessions.revoke_session(session, reason="password_changed")
                login = sessions.start_web_session(user, user_agent=_user_agent(request))
            _set_session_cookie(response, login.cookie_value)
            rotate_token(request._request)
        return response


class ResetRequestView(_PublicCredentialView):
    @extend_schema(
        operation_id="authPasswordResetRequest",
        summary="Request a password reset email (only when the server has email configured)",
        request=inline_serializer("ResetRequest", {"email": serializers.CharField()}),
        responses={202: None, 404: error_response("NOT_FOUND when email is not configured")},
    )
    def post(self, request: Request) -> Response:
        if not services.self_service_reset_available():
            return Response(error_body("NOT_FOUND", "Not found."), status=404)
        try:
            services.request_password_reset(_data(request).get("email"))
        except services.LoginThrottled as exc:
            return _throttled(exc.wait)
        return Response(status=202, headers=NO_STORE)


class ResetConfirmView(_PublicCredentialView):
    @extend_schema(
        operation_id="authPasswordResetConfirm",
        summary="Set a new password with an emailed reset token",
        request=inline_serializer(
            "ResetConfirm",
            {"token": serializers.CharField(), "new_password": serializers.CharField()},
        ),
        responses={
            204: None,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
        },
    )
    def post(self, request: Request) -> Response:
        if not services.self_service_reset_available():
            return Response(error_body("NOT_FOUND", "Not found."), status=404)
        services.confirm_password_reset(
            _data(request).get("token"), _data(request).get("new_password")
        )
        return Response(status=204, headers=NO_STORE)


_Me = inline_serializer(
    "Me",
    {
        "user": _UserSummary,
        "employee": inline_serializer(
            "EmployeeSummary",
            {
                "id": serializers.UUIDField(),
                "employee_code": serializers.CharField(),
                "full_name": serializers.CharField(),
                "job_title": serializers.CharField(),
            },
            allow_null=True,
        ),
        "roles": inline_serializer(
            "MeRole",
            {
                "id": serializers.UUIDField(),
                "name": serializers.CharField(),
                "is_system": serializers.BooleanField(),
                "system_key": serializers.CharField(allow_null=True, required=False),
            },
            many=True,
        ),
        "permissions": serializers.DictField(
            child=serializers.ListField(child=serializers.CharField()),
            help_text="Permission code -> scopes held (own, reports, department, branch, ...).",
        ),
        "modules": inline_serializer(
            "MeModule",
            {
                "key": serializers.CharField(),
                "features": serializers.ListField(child=serializers.CharField()),
            },
            many=True,
        ),
        "organization": inline_serializer(
            "MeOrganization",
            {
                "name": serializers.CharField(),
                "timezone": serializers.CharField(),
                "language": serializers.CharField(),
                "base_currency": serializers.CharField(),
                "weekly_off_days": serializers.ListField(child=serializers.CharField()),
            },
            allow_null=True,
        ),
        "minimum_app_version": serializers.CharField(),
        "files_max_bytes": serializers.IntegerField(),
        "two_step": inline_serializer(
            "MeTwoStep",
            {
                "setup_required": serializers.BooleanField(
                    help_text="The organization requires two-step sign-in and it is not set up."
                )
            },
        ),
    },
)


def _env_off(feature: str) -> bool:
    """Features the environment switches off whatever the organization chose (push)."""
    return feature == "notifications.push" and not push_environment_ready()


def enabled_modules() -> list[dict[str, Any]]:
    runtime = current()
    return [
        {
            "key": m.key,
            "features": [
                k
                for k in m.feature_keys()
                if runtime.state.is_feature_enabled(k) and not _env_off(k)
            ],
        }
        for m in runtime.registry
        if runtime.state.is_module_enabled(m.key)
    ]


class MeView(_AuthView):
    """Bootstrap for clients (api-standards.md 12).

    User, employee, roles, effective permissions with scopes, enabled modules and features,
    organization basics and the minimum app version. Usability only: the server rechecks every
    request."""

    access = AUTHENTICATED
    feature = None
    allowed_with_pending_password_change = True
    allowed_with_pending_two_step = True
    throttle_classes: list[Any] = []

    @extend_schema(
        operation_id="me", summary="The signed-in user and linked employee", responses={200: _Me}
    )
    def get(self, request: Request) -> Response:
        user = _user(request)
        employee = user.employee
        return Response(
            {
                "user": user_summary(user),
                "employee": (
                    {
                        "id": employee.pk,
                        "employee_code": employee.employee_code,
                        "full_name": employee.full_name,
                        "job_title": employee.job_title,
                    }
                    if employee is not None
                    else None
                ),
                "roles": role_names(user),
                "permissions": effective_permissions(user),
                "modules": enabled_modules(),
                "organization": _organization_basics(),
                "minimum_app_version": settings.ORGFLOW_MIN_APP_VERSION,
                "files_max_bytes": settings.ORGFLOW_FILES_MAX_BYTES,
                "two_step": {
                    "setup_required": bool(getattr(_session(request), "two_step_required", False))
                },
            },
            headers=NO_STORE,
        )


def _organization_basics() -> dict[str, Any] | None:
    found = find_organization()
    if found is None:
        return None
    return {
        "name": found.name,
        "timezone": found.timezone,
        "language": found.language,
        "base_currency": found.base_currency,
        "weekly_off_days": found.weekly_off_days,
    }
