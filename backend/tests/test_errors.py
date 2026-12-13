"""Error-shape contract (api-standards.md 9): one shape for every non-2xx response."""

from typing import Any

from rest_framework.test import APIClient

from orgflow.common.errors import handler400, handler403, handler404, handler500
from tests.conftest import DummyRuntime


def error_of(response: Any) -> dict[str, Any]:
    body = response.json()
    assert set(body) == {"error"}
    error: dict[str, Any] = body["error"]
    assert set(error) == {"code", "message", "details", "request_id"}
    assert error["request_id"] == response["X-Request-ID"]
    return error


def test_unknown_route_is_404_in_the_error_shape() -> None:
    response = APIClient().get("/api/v1/does-not-exist")
    assert response.status_code == 404
    assert error_of(response)["code"] == "NOT_FOUND"


def test_wrong_method_is_405() -> None:
    response = APIClient().post("/api/v1/health", {}, format="json")
    assert response.status_code == 405
    assert error_of(response)["code"] == "METHOD_NOT_ALLOWED"


def test_validation_errors_list_every_field(gate_urls: DummyRuntime) -> None:
    response = APIClient().post("/t/validate", {"name": "toolong", "tags": ["x"]}, format="json")
    assert response.status_code == 400
    error = error_of(response)
    assert error["code"] == "VALIDATION_ERROR"
    fields = {(d["field"], d["code"]) for d in error["details"]}
    assert ("name", "MAX_LENGTH") in fields
    assert ("tags.0", "INVALID") in fields
    missing = APIClient().post("/t/validate", {}, format="json")
    assert {(d["field"], d["code"]) for d in error_of(missing)["details"]} == {
        ("name", "REQUIRED"),
        ("tags", "REQUIRED"),
    }


def test_malformed_json_and_unsupported_media_type(gate_urls: DummyRuntime) -> None:
    bad = APIClient().post("/t/validate", "{not json", content_type="application/json")
    assert (bad.status_code, error_of(bad)["code"]) == (400, "MALFORMED_REQUEST")
    form = APIClient().post("/t/validate", "a=1", content_type="application/x-www-form-urlencoded")
    assert (form.status_code, error_of(form)["code"]) == (415, "UNSUPPORTED_MEDIA_TYPE")


def test_domain_errors_keep_code_message_and_details(gate_urls: DummyRuntime) -> None:
    response = APIClient().get("/t/conflict")
    assert response.status_code == 409
    error = error_of(response)
    assert error["code"] == "CONFLICT" and error["message"] == "Already exists."
    assert error["details"] == [{"field": "name", "code": "DUPLICATE", "message": "x"}]


def test_unexpected_exception_is_500_without_internals(gate_urls: DummyRuntime) -> None:
    response = APIClient().get("/t/crash")
    assert response.status_code == 500
    error = error_of(response)
    assert error == {
        "code": "INTERNAL_ERROR",
        "message": "An internal error occurred.",
        "details": [],
        "request_id": response["X-Request-ID"],
    }
    text = response.content.decode()
    assert "hunter2" not in text and "Traceback" not in text and "RuntimeError" not in text


def test_django_level_handlers_use_the_same_shape(rf: Any) -> None:
    request = rf.get("/x")
    for handler, status, error_code in (
        (lambda r: handler400(r), 400, "MALFORMED_REQUEST"),
        (lambda r: handler403(r), 403, "PERMISSION_DENIED"),
        (lambda r: handler404(r), 404, "NOT_FOUND"),
        (handler500, 500, "INTERNAL_ERROR"),
    ):
        response = handler(request)
        assert response.status_code == status
        import json

        assert json.loads(response.content)["error"]["code"] == error_code
