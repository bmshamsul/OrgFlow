"""Request ID, API response headers and access logging."""

import ipaddress
import logging
import re
import time
from collections.abc import Callable

from django.conf import settings
from django.http import HttpRequest, HttpResponseBase, JsonResponse

from orgflow.common.request_context import (
    reset_client_ip,
    reset_request_id,
    set_client_ip,
    set_request_id,
)
from orgflow.common.uuid7 import uuid7

REQUEST_ID_HEADER = "X-Request-ID"
_VALID_REQUEST_ID = re.compile(r"[A-Za-z0-9._-]{8,64}")
API_CSP = "default-src 'none'; frame-ancestors 'none'"
access_logger = logging.getLogger("orgflow.request")

Handler = Callable[[HttpRequest], HttpResponseBase]


def _is_loopback(value: str) -> bool:
    try:
        return ipaddress.ip_address(value).is_loopback
    except ValueError:
        return False


def _is_trusted(value: str) -> bool:
    """Is ``value`` one of our proxies? Without ``ORGFLOW_TRUSTED_PROXIES`` only the local machine
    is (loopback, and the unix socket gunicorn listens on, which leaves the address empty)."""
    configured = getattr(settings, "ORGFLOW_TRUSTED_PROXIES", ())
    if value == "":
        return True
    if not configured:
        return _is_loopback(value)
    try:
        address = ipaddress.ip_address(value)
    except ValueError:
        return False
    return any(address in ipaddress.ip_network(net, strict=False) for net in configured)


def client_ip(request: HttpRequest) -> str | None:
    """The client address, as far as it can be trusted.

    ``REMOTE_ADDR`` is used unless ``ORGFLOW_BEHIND_PROXY`` is on and the request comes from one of
    our proxies (nginx on the same machine, or the networks in ``ORGFLOW_TRUSTED_PROXIES``). Then
    the header named by ``ORGFLOW_CLIENT_IP_HEADER`` is read: ``CF-Connecting-IP`` and
    ``X-Real-IP`` carry one address; in ``X-Forwarded-For`` the entries are read from the right and
    those that belong to our proxies are skipped, so a value the visitor put in front of the list
    is never taken. A header from anybody else is ignored, so throttles and audit entries cannot be
    given a false address (security-architecture.md 3a.4). Invalid values give ``None``."""
    candidate = request.META.get("REMOTE_ADDR", "")
    if getattr(settings, "ORGFLOW_BEHIND_PROXY", False) and _is_trusted(candidate):
        header = getattr(settings, "ORGFLOW_CLIENT_IP_HEADER", "X-Forwarded-For")
        raw = request.META.get("HTTP_" + header.upper().replace("-", "_"), "").strip()
        if raw:
            if header == "X-Forwarded-For":
                entries = [e.strip() for e in raw.split(",") if e.strip()]
                chosen = next((e for e in reversed(entries) if not _is_trusted(e)), entries[0])
                candidate = chosen
            else:
                candidate = raw
    try:
        return str(ipaddress.ip_address(candidate))
    except ValueError:
        return None


class RequestIdMiddleware:
    """Accept a well-formed incoming ``X-Request-ID`` or create one and echo it on the response.

    Also records the client IP for audit entries."""

    def __init__(self, get_response: Handler) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponseBase:
        incoming = request.headers.get(REQUEST_ID_HEADER, "")
        request_id = incoming if _VALID_REQUEST_ID.fullmatch(incoming) else str(uuid7())
        token = set_request_id(request_id)
        ip_token = set_client_ip(client_ip(request))
        try:
            response = self.get_response(request)
            response[REQUEST_ID_HEADER] = request_id
            return response
        finally:
            reset_client_ip(ip_token)
            reset_request_id(token)


class ApiHeadersMiddleware:
    """API responses are never cached and carry a restrictive Content-Security-Policy."""

    def __init__(self, get_response: Handler) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponseBase:
        response = self.get_response(request)
        if request.path.startswith("/api/"):
            if "Cache-Control" not in response:
                response["Cache-Control"] = "no-store"
            response.setdefault("Content-Security-Policy", API_CSP)
        return response


class AccessLogMiddleware:
    """One line per request: method, path without query string, status and duration. Never bodies,
    headers or query strings (they can carry credentials)."""

    def __init__(self, get_response: Handler) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponseBase:
        started = time.monotonic()
        response = self.get_response(request)
        access_logger.info(
            "request",
            extra={
                "method": request.method,
                "path": request.path,
                "status": response.status_code,
                "duration_ms": round((time.monotonic() - started) * 1000, 1),
            },
        )
        return response


_VERSION = re.compile(r"([0-9]+)\.([0-9]+)\.([0-9]+)")
VERSION_EXEMPT = ("/api/v1/health", "/api/v1/system/info")


def _version(value: str) -> tuple[int, int, int] | None:
    match = _VERSION.fullmatch(value.strip())
    return (int(match[1]), int(match[2]), int(match[3])) if match else None


class AppVersionMiddleware:
    """Mobile apps send ``X-App-Version``; below ``ORGFLOW_MIN_APP_VERSION`` API calls get
    ``426 APP_UPDATE_REQUIRED`` (api-standards.md 1). Discovery and health stay reachable."""

    def __init__(self, get_response: Handler) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponseBase:
        sent = request.headers.get("X-App-Version")
        if (
            sent is not None
            and request.path.startswith("/api/")
            and request.path not in VERSION_EXEMPT
        ):
            minimum = _version(settings.ORGFLOW_MIN_APP_VERSION) or (0, 0, 0)
            version = _version(sent)
            if version is None or version < minimum:
                from orgflow.common.errors import error_body

                return JsonResponse(
                    error_body("APP_UPDATE_REQUIRED", "Update the app to continue."), status=426
                )
        return self.get_response(request)
