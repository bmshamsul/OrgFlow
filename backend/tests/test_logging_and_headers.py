"""Structured logging, redaction, request IDs and security headers."""

import io
import json
import logging
from typing import Any

import pytest
from rest_framework.test import APIClient

from orgflow.common.logs import REDACTED, JsonFormatter, RedactionFilter, RequestIdFilter, redact
from orgflow.common.request_context import reset_request_id, set_request_id


def emit(message: str, *args: Any, **extra: Any) -> dict[str, Any]:
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.addFilter(RequestIdFilter())
    handler.addFilter(RedactionFilter())
    handler.setFormatter(JsonFormatter())
    logger = logging.getLogger("orgflow.test.redaction")
    logger.addHandler(handler)
    logger.propagate = False
    try:
        logger.warning(message, *args, extra=extra)
    finally:
        logger.removeHandler(handler)
    output = stream.getvalue()
    for secret in ("hunter2", "s3cr3t-token", "abc.def.ghi", "4500.00", "sk_live_123"):
        assert secret not in output, secret
    entry: dict[str, Any] = json.loads(output)
    return entry


def test_secrets_are_redacted_from_message_args_and_extras() -> None:
    token = set_request_id("req-12345678")
    try:
        entry = emit(
            "login failed for password=hunter2 header %s",
            "Bearer abc.def.ghi",
            authorization="Bearer abc.def.ghi",
            user_id=42,
            salary="4500.00",
            details={"api_key": "sk_live_123", "note": "token: s3cr3t-token"},
        )
    finally:
        reset_request_id(token)
    assert entry["message"] == f"login failed for password={REDACTED} header Bearer {REDACTED}"
    assert entry["authorization"] == REDACTED
    assert entry["salary"] == REDACTED
    assert entry["user_id"] == 42
    assert entry["request_id"] == "req-12345678"
    assert entry["level"] == "WARNING" and entry["logger"] == "orgflow.test.redaction"
    assert "details" not in entry  # only primitive extras are emitted


def test_exception_text_is_redacted() -> None:
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(JsonFormatter())
    logger = logging.getLogger("orgflow.test.exc")
    logger.addHandler(handler)
    logger.propagate = False
    try:
        try:
            raise ValueError("connect failed password=hunter2")
        except ValueError:
            logger.exception("boom")
    finally:
        logger.removeHandler(handler)
    entry = json.loads(stream.getvalue())
    assert "hunter2" not in entry["exception"] and REDACTED in entry["exception"]


def test_redact_handles_nested_structures() -> None:
    assert redact({"user": {"password": "x", "name": "n"}, "items": [{"token": "t"}]}) == {
        "user": {"password": REDACTED, "name": "n"},
        "items": [{"token": REDACTED}],
    }


def test_request_id_is_created_echoed_and_validated() -> None:
    created = APIClient().get("/api/v1/health")["X-Request-ID"]
    assert len(created) == 36
    echoed = APIClient().get("/api/v1/health", HTTP_X_REQUEST_ID="client-abc-123")
    assert echoed["X-Request-ID"] == "client-abc-123"
    injected = APIClient().get("/api/v1/health", HTTP_X_REQUEST_ID="bad id\nwith newline")
    assert (
        injected["X-Request-ID"] != "bad id\nwith newline" and len(injected["X-Request-ID"]) == 36
    )


def test_access_log_has_no_query_string_or_body(caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.INFO, logger="orgflow.request"):
        APIClient().get("/api/v1/health?token=s3cr3t-token")
    record = next(r for r in caplog.records if r.name == "orgflow.request")
    assert record.__dict__["path"] == "/api/v1/health"
    assert record.__dict__["status"] == 200 and record.__dict__["method"] == "GET"
    assert "s3cr3t-token" not in json.dumps({k: str(v) for k, v in vars(record).items()})


def test_security_headers_on_api_responses() -> None:
    response = APIClient().get("/api/v1/health")
    assert response["X-Content-Type-Options"] == "nosniff"
    assert response["X-Frame-Options"] == "DENY"
    assert response["Referrer-Policy"] == "same-origin"
    assert response["Cross-Origin-Opener-Policy"] == "same-origin"
    assert response["Cache-Control"] == "no-store"
    assert response["Content-Security-Policy"] == "default-src 'none'; frame-ancestors 'none'"
    assert response["Content-Type"] == "application/json"


def test_debug_is_off_and_browsable_api_is_disabled(settings: Any) -> None:
    assert settings.DEBUG is False
    response = APIClient().get("/api/v1/health", HTTP_ACCEPT="text/html")
    assert response.status_code == 406
    assert response.json()["error"]["code"] == "NOT_ACCEPTABLE"
