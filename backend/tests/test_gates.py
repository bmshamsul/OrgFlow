"""The four gates with the dummy modules (P1-B), including the DR-09 check order and
"enabling dummy_a does not enable dummy_b"."""

import logging
from typing import Any

import pytest
from rest_framework.test import APIClient

from orgflow.common.errors import FeatureDisabled, ModuleDisabled
from orgflow.modules.modules.interface import (
    Consumer,
    ConsumerNotDeclared,
    JobSkipped,
    check_consumer,
    module_task,
    requires_module,
)
from tests.conftest import DummyRuntime, FakeUser

ALL_PERMISSIONS = ("dummy_a.item.view", "dummy_a.item.create", "dummy_b.item.view")


def client(user: Any = None) -> APIClient:
    api = APIClient()
    if user is not None:
        api.force_authenticate(user=user)
    return api


def code(response: Any) -> str:
    return str(response.json()["error"]["code"])


# --- API gate and DR-09 order ---------------------------------------------------------------


def test_anonymous_gets_401_before_the_module_gate(gate_urls: DummyRuntime) -> None:
    response = client().get("/t/a/authenticated")  # dummy_a is disabled
    assert response.status_code == 401
    assert code(response) == "NOT_AUTHENTICATED"


def test_disabled_module_blocks_even_a_user_with_every_permission(gate_urls: DummyRuntime) -> None:
    gate_urls(permissions=ALL_PERMISSIONS)
    response = client(FakeUser()).get("/t/a/permission")
    assert response.status_code == 403
    assert code(response) == "MODULE_DISABLED"


def test_public_route_of_a_disabled_module_is_blocked(gate_urls: DummyRuntime) -> None:
    response = client().get("/t/a/public")
    assert response.status_code == 403
    assert code(response) == "MODULE_DISABLED"


def test_disabled_feature_blocks_before_the_permission_check(gate_urls: DummyRuntime) -> None:
    gate_urls(enabled_modules=("dummy_a",), permissions=ALL_PERMISSIONS)
    response = client(FakeUser()).get("/t/a/beta")  # dummy_a.beta is off by default
    assert response.status_code == 403
    assert code(response) == "FEATURE_DISABLED"


def test_missing_permission_is_checked_last(gate_urls: DummyRuntime) -> None:
    gate_urls(enabled_modules=("dummy_a",), enabled_features=("dummy_a.beta",))
    response = client(FakeUser()).get("/t/a/beta")
    assert response.status_code == 403
    assert code(response) == "PERMISSION_DENIED"


def test_all_checks_pass(gate_urls: DummyRuntime) -> None:
    gate_urls(
        enabled_modules=("dummy_a",),
        enabled_features=("dummy_a.beta",),
        permissions=ALL_PERMISSIONS,
    )
    for path in ("/t/a/public", "/t/a/authenticated", "/t/a/permission", "/t/a/beta"):
        assert client(FakeUser()).get(path).status_code == 200, path
    assert client().get("/t/a/public").status_code == 200


def test_permission_routes_fail_closed_without_a_role_model(gate_urls: DummyRuntime) -> None:
    from orgflow.modules.modules.runtime import DenyAllPermissionChecker, override

    gate_urls(enabled_modules=("dummy_a",))
    with override(permissions=DenyAllPermissionChecker()):
        assert code(client(FakeUser()).get("/t/a/permission")) == "PERMISSION_DENIED"


def test_enabling_dummy_a_does_not_enable_dummy_b(gate_urls: DummyRuntime) -> None:
    gate_urls(enabled_modules=("dummy_a",), permissions=ALL_PERMISSIONS)
    assert client().get("/t/a/public").status_code == 200
    response = client().get("/t/b/public")
    assert response.status_code == 403
    assert code(response) == "MODULE_DISABLED"
    with pytest.raises(ModuleDisabled):
        b_service()
    assert isinstance(b_job(), JobSkipped)
    with pytest.raises(ModuleDisabled):
        check_consumer("dummy_platform", Consumer("dummy_b", purpose="dummy_b.attachment"))
    check_consumer("dummy_platform", Consumer("dummy_a", purpose="dummy_a.attachment"))


# --- Service gate ---------------------------------------------------------------------------


@requires_module("dummy_b")
def b_service() -> str:
    return "ran"


@requires_module("dummy_a", feature="dummy_a.beta")
def a_beta_service() -> str:
    return "ran"


def test_service_gate(dummy_runtime: DummyRuntime) -> None:
    with pytest.raises(ModuleDisabled):
        b_service()
    dummy_runtime(enabled_modules=("dummy_a", "dummy_b"))
    assert b_service() == "ran"
    with pytest.raises(FeatureDisabled):
        a_beta_service()
    dummy_runtime(enabled_modules=("dummy_a",), enabled_features=("dummy_a.beta",))
    assert a_beta_service() == "ran"


# --- Job gate -------------------------------------------------------------------------------

calls: list[str] = []


@module_task("dummy_b")
def b_job() -> str:
    calls.append("b")
    return "done"


@module_task("dummy_a", feature="dummy_a.beta")
def a_beta_job() -> str:
    return "done"


def test_job_gate_skips_with_a_recorded_reason(
    dummy_runtime: DummyRuntime, caplog: pytest.LogCaptureFixture
) -> None:
    calls.clear()
    with caplog.at_level(logging.WARNING, logger="orgflow.jobs"):
        result = b_job()
    assert result == JobSkipped(module="dummy_b", feature=None, reason="MODULE_DISABLED")
    assert calls == []
    record = next(r for r in caplog.records if r.name == "orgflow.jobs")
    assert record.getMessage() == "job skipped" and record.__dict__["reason"] == "MODULE_DISABLED"
    dummy_runtime(enabled_modules=("dummy_a",))
    assert a_beta_job() == JobSkipped(
        module="dummy_a", feature="dummy_a.beta", reason="FEATURE_DISABLED"
    )
    dummy_runtime(enabled_modules=("dummy_b",))
    assert b_job() == "done" and calls == ["b"]


# --- Consumer gate --------------------------------------------------------------------------


def test_consumer_gate(dummy_runtime: DummyRuntime) -> None:
    with pytest.raises(ModuleDisabled):
        check_consumer("dummy_platform", Consumer("dummy_a", purpose="dummy_a.attachment"))
    dummy_runtime(enabled_modules=("dummy_a",))
    check_consumer("dummy_platform", Consumer("dummy_a", purpose="dummy_a.attachment"))
    with pytest.raises(FeatureDisabled):
        check_consumer("dummy_platform", Consumer("dummy_a", feature="dummy_a.beta"))
    check_consumer("dummy_platform", Consumer("dummy_a", feature="dummy_a.alpha"))


@pytest.mark.parametrize(
    ("service", "consumer"),
    [
        ("dummy_a", Consumer("dummy_a")),  # not a platform service
        ("ghost", Consumer("dummy_a")),
        ("dummy_platform", Consumer("ghost")),
        ("modules", Consumer("dummy_a")),  # dummy_a does not declare it consumes modules
        (
            "dummy_platform",
            Consumer("dummy_a", purpose="dummy_b.attachment"),
        ),  # someone else's purpose
        ("dummy_platform", Consumer("dummy_a", purpose="dummy_a.unregistered")),
        ("dummy_platform", Consumer("dummy_a", feature="dummy_b.anything")),
    ],
)
def test_undeclared_consumption_is_a_programming_error(
    dummy_runtime: DummyRuntime, service: str, consumer: Consumer
) -> None:
    dummy_runtime(enabled_modules=("dummy_a", "dummy_b"))
    with pytest.raises(ConsumerNotDeclared):
        check_consumer(service, consumer)


def test_production_notifications_push_consumer_gate() -> None:
    # Consumer gate against the production registry: core capabilities are always enabled.
    check_consumer("audit", Consumer("people"))
