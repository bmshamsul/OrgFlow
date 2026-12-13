"""DRF authentication: session cookie (CSRF enforced) and bearer access token (security-
architecture.md 3a.1, 3a.2). A request carrying a session cookie is session-authenticated even if it
also sends a bearer token, so CSRF always applies to cookie-carrying requests."""

from typing import Any

from django.conf import settings
from django.middleware.csrf import CsrfViewMiddleware
from rest_framework import exceptions
from rest_framework.authentication import BaseAuthentication
from rest_framework.request import Request

from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.models import AuthSession, User


class _CSRFCheck(CsrfViewMiddleware):
    def _reject(self, request: Any, reason: str) -> Any:
        return reason


def enforce_csrf(request: Request) -> None:
    """Django's CSRF check (token and Origin/Referer against ``CSRF_TRUSTED_ORIGINS``)."""
    django_request = request._request
    check = _CSRFCheck(lambda req: None)  # type: ignore[arg-type]
    check.process_request(django_request)
    reason = check.process_view(django_request, None, (), {})  # type: ignore[arg-type]
    if reason:
        raise exceptions.PermissionDenied(f"CSRF Failed: {reason}")


class SessionCookieAuthentication(BaseAuthentication):
    def authenticate(self, request: Request) -> tuple[User, AuthSession] | None:
        value = request.COOKIES.get(settings.ORGFLOW_SESSION_COOKIE)
        if not value:
            return None
        session = sessions.authenticate_web(value)
        if request.method not in ("GET", "HEAD", "OPTIONS", "TRACE"):
            enforce_csrf(request)
        return session.user, session

    def authenticate_header(self, request: Request) -> str:
        return 'Session realm="orgflow"'


class BearerTokenAuthentication(BaseAuthentication):
    keyword = "Bearer"

    def authenticate(self, request: Request) -> tuple[User, AuthSession] | None:
        header = request.META.get("HTTP_AUTHORIZATION", "")
        if not header:
            return None
        parts = header.split()
        if len(parts) != 2 or parts[0] != self.keyword or not parts[1]:
            raise sessions.not_authenticated()
        session = sessions.authenticate_access_token(parts[1])
        return session.user, session

    def authenticate_header(self, request: Request) -> str:
        return 'Bearer realm="orgflow"'
