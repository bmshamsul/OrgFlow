"""``/health`` and ``/system/info`` shapes, publicness and rate limiting."""

from typing import Any

import pytest
from rest_framework.test import APIClient
from rest_framework.throttling import ScopedRateThrottle

from orgflow.version import __version__


def test_health_shape() -> None:
    response = APIClient().get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_system_info_exposes_only_the_minimal_fields(settings: Any) -> None:
    response = APIClient().get("/api/v1/system/info")
    assert response.status_code == 200
    assert response.json() == {
        "product": "OrgFlow",
        "server_version": __version__,
        "supported_api_versions": ["v1"],
        "minimum_app_version": settings.ORGFLOW_MIN_APP_VERSION,
        "auth_methods": ["session", "token"],
    }


def test_system_info_is_rate_limited(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(ScopedRateThrottle, "THROTTLE_RATES", {"system_info": "2/min"})
    api = APIClient()
    assert [api.get("/api/v1/system/info").status_code for _ in range(2)] == [200, 200]
    limited = api.get("/api/v1/system/info")
    assert limited.status_code == 429
    assert limited.json()["error"]["code"] == "RATE_LIMITED"
    assert int(limited["Retry-After"]) > 0


def test_system_info_advertises_email_reset_only_when_configured(settings: Any) -> None:
    settings.ORGFLOW_EMAIL_CONFIGURED = True
    assert APIClient().get("/api/v1/system/info").json()["auth_methods"] == [
        "session",
        "token",
        "password_reset_email",
    ]
