"""Rate throttles that count by the client address the application decided to trust.

DRF's own ``get_ident`` reads the whole ``X-Forwarded-For`` header (or ``REMOTE_ADDR``), so a
visitor could write a new value on every request and never be counted, and behind a tunnel every
visitor would share one address. These use :func:`orgflow.common.middleware.client_ip` instead
(permission audit 2026-12-26, F12)."""

from typing import Any

from rest_framework.throttling import ScopedRateThrottle

from orgflow.common.middleware import client_ip


class ClientAddressScopedThrottle(ScopedRateThrottle):
    def get_ident(self, request: Any) -> str:
        return client_ip(request) or "unknown"
