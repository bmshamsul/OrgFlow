"""Request ID, API response headers and access logging."""

import ipaddress
import logging
import re
import time
from collections.abc import Callable

from django.conf import settings
from django.http import HttpRequest, HttpResponseBase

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


def client_ip(request: HttpRequest) -> str | None:
    """The client address. Behind the trusted proxy (nginx) the rightmost ``X-Forwarded-For`` entry
    is the address nginx saw; otherwise ``REMOTE_ADDR``. Invalid values give ``None``."""
    candidate = request.META.get("REMOTE_ADDR", "")
    if getattr(settings, "ORGFLOW_BEHIND_PROXY", False):
        forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "")
        if forwarded.strip():
            candidate = forwarded.split(",")[-1].strip()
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
