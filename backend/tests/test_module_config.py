"""Module and feature configuration (P1-G; testing-strategy.md section 4; BR-10 to BR-18;
acceptance criterion 6)."""

import json
import logging
import os
import subprocess
import sys
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from django.db import connection
from rest_framework.test import APIClient

from orgflow.common.errors import DependencyViolation, FeatureDisabled, ModuleDisabled, StateInvalid
from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.authorization import sync_permissions
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules import services
from orgflow.modules.modules.interface import (
    Consumer,
    DatabaseModuleStateProvider,
    JobSkipped,
    ModuleRegistry,
    check_consumer,
    current,
    dispatch,
    module_task,
    override,
    publish,
    requires_module,
    subscribe,
    unsubscribe,
)
from orgflow.modules.modules.models import FeatureState, ModuleState, StateVersion
from orgflow.modules.organization import interface as org
from tests.authz_world import World, build_world, give, make_role
from tests.dummy_modules.manifests import AUTHZ_MANIFESTS

pytestmark = pytest.mark.django_db
OPTIONAL_DUMMIES = ("dummy_a", "dummy_b", "dummy_c", "dummy_pay")
FULL = ("dummy_a.item.view", "dummy_a.item.create", "dummy_b.item.view", "dummy_pay.run.view")


@pytest.fixture
def db_state(settings: Any) -> Iterator[DatabaseModuleStateProvider]:
    registry = ModuleRegistry([*current().registry, *AUTHZ_MANIFESTS])
    provider = DatabaseModuleStateProvider(registry, ttl=0)
    with override(registry=registry, state=provider):
        sync_permissions(registry)
        settings.ROOT_URLCONF = "tests.urls_dummy_app"
        yield provider


def enable(*keys: str) -> None:
    for key in keys:
        services.set_module(key, True, actor=SYSTEM_ACTOR)


def disable(*keys: str) -> None:
    for key in keys:
        services.set_module(key, False, actor=SYSTEM_ACTOR)


@pytest.fixture
def w(db_state: DatabaseModuleStateProvider) -> World:
    org.create_organization({"name": "Example"})
    world = build_world()
    give(world.users["bob"], make_role("Everything", *[(c, "organization") for c in FULL]))
    return world


def bearer(user: Any) -> APIClient:
    client = APIClient()
    client.credentials(
        HTTP_AUTHORIZATION=f"Bearer {sessions.start_token_family(user).access_token}"
    )
    return client


def code(response: Any) -> str:
    return str(response.json()["error"]["code"])


ROUTES: list[tuple[str, str, Any]] = [
    ("get", "/t/a/items", None),
    ("get", "/t/a/items/x", None),
    ("post", "/t/a/items", {}),
    ("patch", "/t/a/items/x", {}),
    ("post", "/t/a/items/x/approve", {}),
    ("get", "/t/a/items/x/download", None),
]


# 2 and 3: per-module disabled test, direct URL and API client, administrator blocked identically --


def test_every_route_shape_is_blocked_while_disabled_and_allowed_when_enabled(w: World) -> None:
    client = bearer(w.users["bob"])
    for method, path, data in ROUTES:
        response = getattr(client, method)(path, data, format="json")
        assert response.status_code == 403 and code(response) == "MODULE_DISABLED", (method, path)
    enable("dummy_a")
    for method, path, data in ROUTES:
        assert getattr(client, method)(path, data, format="json").status_code in (200, 201), (
            method,
            path,
        )


def test_session_and_csrf_clients_are_blocked_identically(w: World) -> None:
    from django.conf import settings as dj

    login = sessions.start_web_session(w.users["bob"])
    client = APIClient(enforce_csrf_checks=True)
    client.cookies[dj.ORGFLOW_SESSION_COOKIE] = login.cookie_value
    token = client.get("/api/v1/auth/csrf").json()["csrf_token"]
    response = client.post("/t/a/items", {}, format="json", HTTP_X_CSRFTOKEN=token)
    assert response.status_code == 403 and code(response) == "MODULE_DISABLED"
    assert code(client.get("/t/a/items/x/download")) == "MODULE_DISABLED"


def test_administrator_is_blocked_like_everyone_else(w: World) -> None:
    give(w.users["dan"], make_role("Full A", *[(c, "organization") for c in FULL]))
    enable("dummy_a")
    disable("dummy_a")
    response = bearer(w.users["dan"]).get("/t/a/items")
    assert response.status_code == 403 and code(response) == "MODULE_DISABLED"


def test_disabled_feature_while_module_is_on(w: World) -> None:
    enable("dummy_a")
    client = bearer(w.users["bob"])
    assert code(client.get("/t/a/beta")) == "FEATURE_DISABLED"  # beta is off by default
    services.set_feature("dummy_a.beta", True, actor=SYSTEM_ACTOR)
    assert client.get("/t/a/beta").status_code == 200
    services.set_feature("dummy_a.gamma", False, actor=SYSTEM_ACTOR)  # gamma requires beta
    services.set_feature("dummy_a.beta", False, actor=SYSTEM_ACTOR)
    assert code(client.get("/t/a/beta")) == "FEATURE_DISABLED"


# Availability and permission are independent; each alone is insufficient ------------------------


def test_permission_without_availability_is_insufficient(w: World) -> None:
    assert code(bearer(w.users["bob"]).get("/t/a/items")) == "MODULE_DISABLED"


def test_availability_without_permission_is_insufficient(w: World) -> None:
    enable("dummy_a")
    assert code(bearer(w.users["carol"]).get("/t/a/items")) == "PERMISSION_DENIED"


# 4: background work and events --------------------------------------------------------------------

ran: list[str] = []


@module_task("dummy_a")
def a_job() -> str:
    ran.append("job")
    return "done"


@requires_module("dummy_a")
def a_service() -> str:
    return "ok"


def test_job_and_service_gates_follow_database_state(
    w: World, caplog: pytest.LogCaptureFixture
) -> None:
    ran.clear()
    with caplog.at_level(logging.WARNING, logger="orgflow.jobs"):
        assert isinstance(a_job(), JobSkipped)
    assert ran == [] and any(r.getMessage() == "job skipped" for r in caplog.records)
    with pytest.raises(ModuleDisabled):
        a_service()
    enable("dummy_a")
    assert a_job() == "done" and a_service() == "ok"


def test_event_handlers_of_a_disabled_module_are_skipped(
    w: World, django_capture_on_commit_callbacks: Any
) -> None:
    received: list[Any] = []

    @subscribe("dummy_a.item_created", module="dummy_b")
    def on_created(payload: Any) -> None:
        received.append(payload["id"])

    try:
        enable("dummy_a")
        with django_capture_on_commit_callbacks(execute=True):
            publish("dummy_a.item_created", {"id": 1}, module="dummy_a")
        assert received == []  # dummy_b is off: skipped
        assert dispatch("dummy_a.item_created", {"id": 9}) == ["dummy_b:skipped"]
        enable("dummy_b")
        with django_capture_on_commit_callbacks(execute=True):
            publish("dummy_a.item_created", {"id": 2}, module="dummy_a")
        assert received == [2]
        disable("dummy_b", "dummy_a")
        with django_capture_on_commit_callbacks(execute=True):
            publish("dummy_a.item_created", {"id": 3}, module="dummy_a")  # publisher off: nothing
        assert received == [2]
    finally:
        unsubscribe("dummy_a.item_created", on_created)


def test_events_must_be_declared(w: World) -> None:
    from orgflow.modules.modules.interface import ConsumerNotDeclared

    with pytest.raises(ConsumerNotDeclared):
        publish("dummy_b.unknown", {}, module="dummy_b")


# 5: isolation matrix -----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "off",
    [*([k] for k in OPTIONAL_DUMMIES), list(OPTIONAL_DUMMIES)],
    ids=[*OPTIONAL_DUMMIES, "all"],
)
def test_isolation_each_module_disabled_alone_and_all(w: World, off: list[str]) -> None:
    enable("dummy_a", "dummy_b", "dummy_c", "dummy_pay")
    # Disabling a module first requires disabling the modules that hard-depend on it (BR-14).
    off = sorted({*off, *(["dummy_c"] if "dummy_a" in off else [])})
    for key in ("dummy_c", "dummy_b", "dummy_pay", "dummy_a"):
        if key in off:
            disable(key)
    client = bearer(w.users["bob"])
    expected_a = "dummy_a" not in off
    assert (client.get("/t/a/items").status_code == 200) == expected_a
    b = client.get("/t/b/items")
    if "dummy_b" in off:
        assert code(b) == "MODULE_DISABLED"
    else:
        assert b.status_code == 200 and b.json()["with_a"] is expected_a
    # Core capabilities keep working whatever is disabled.
    assert client.get("/api/v1/me").status_code == 200
    assert bearer(w.users["dan"]).get("/api/v1/employees").status_code == 200


# 6: dependency rules, soft dependencies -----------------------------------------------------------


def test_hard_dependency_rules(w: World) -> None:
    with pytest.raises(DependencyViolation) as exc:
        enable("dummy_c")
    assert "Requires Dummy A (dummy_a)." in exc.value.message
    enable("dummy_a", "dummy_c")
    with pytest.raises(DependencyViolation) as exc:
        disable("dummy_a")
    assert "Dummy C (dummy_c) requires it." in exc.value.message
    disable("dummy_c", "dummy_a")
    assert not current().state.is_module_enabled("dummy_a")


def test_soft_dependency_never_blocks(w: World) -> None:
    enable("dummy_b")  # dummy_a (optional for dummy_b) is off
    enable("dummy_a")
    disable("dummy_a")  # dummy_b stays on
    assert current().state.is_module_enabled("dummy_b")


def test_core_platform_and_unavailable_modules_cannot_change(w: World) -> None:
    for key in ("people", "audit"):
        with pytest.raises(StateInvalid):
            enable(key)
        with pytest.raises(StateInvalid):
            disable(key)
    with pytest.raises(StateInvalid, match="not available in this release"):
        enable("dummy_future")  # metadata only: its phase is not built
    with pytest.raises(StateInvalid):
        services.set_feature("people.directory", False, actor=SYSTEM_ACTOR)
    with pytest.raises(StateInvalid, match="already"):
        disable("dummy_a")


def test_feature_dependencies(w: World) -> None:
    enable("dummy_a")
    # gamma's own setting is on by default but it is effective only while beta is on.
    assert not current().state.is_feature_enabled("dummy_a.gamma")
    services.set_feature("dummy_a.gamma", False, actor=SYSTEM_ACTOR)
    with pytest.raises(DependencyViolation, match="Requires dummy_a.beta"):
        services.set_feature("dummy_a.gamma", True, actor=SYSTEM_ACTOR)
    services.set_feature("dummy_a.beta", True, actor=SYSTEM_ACTOR)
    services.set_feature("dummy_a.gamma", True, actor=SYSTEM_ACTOR)
    assert current().state.is_feature_enabled("dummy_a.gamma")
    with pytest.raises(DependencyViolation, match="requires it"):
        services.set_feature("dummy_a.beta", False, actor=SYSTEM_ACTOR)


# 8: re-enable restores access and settings --------------------------------------------------------


def test_disabling_keeps_state_and_reenabling_restores_access(w: World) -> None:
    enable("dummy_a")
    services.set_feature("dummy_a.beta", True, actor=SYSTEM_ACTOR)
    client = bearer(w.users["bob"])
    assert client.get("/t/a/beta").status_code == 200
    disable("dummy_a")
    assert code(client.get("/t/a/beta")) == "MODULE_DISABLED"
    assert FeatureState.objects.get(feature_key="dummy_a.beta").enabled is True  # setting kept
    enable("dummy_a")
    assert client.get("/t/a/beta").status_code == 200


# 11: consumer gate with database state ------------------------------------------------------------


def test_consumer_gate_follows_database_state(w: World) -> None:
    with pytest.raises(ModuleDisabled):
        check_consumer("dummy_platform", Consumer("dummy_a", purpose="dummy_a.attachment"))
    enable("dummy_a")
    check_consumer("dummy_platform", Consumer("dummy_a", purpose="dummy_a.attachment"))
    with pytest.raises(FeatureDisabled):
        check_consumer("dummy_platform", Consumer("dummy_a", feature="dummy_a.beta"))
    with pytest.raises(ModuleDisabled):
        check_consumer(
            "dummy_platform", Consumer("dummy_b", purpose="dummy_b.attachment")
        )  # A on, B off


def test_notifications_push_is_configurable_through_the_api(w: World) -> None:
    client = bearer(w.users["dan"])
    off = client.post("/api/v1/features/notifications.push/disable")
    assert off.status_code == 200
    push = next(f for f in off.json()["features"] if f["key"] == "notifications.push")
    assert push["enabled"] is False and push["setting"] is False
    assert not current().state.is_feature_enabled("notifications.push")
    assert current().state.is_feature_enabled("notifications.in-app")
    assert client.post("/api/v1/features/notifications.in-app/disable").status_code == 409
    assert client.post("/api/v1/features/notifications.push/enable").status_code == 200


# 12: platform services stay available with every optional module disabled -------------------------


def test_application_works_with_every_optional_module_disabled(w: World) -> None:
    assert not any(
        current().state.is_module_enabled(m.key) for m in current().registry if m.kind == "optional"
    )
    from orgflow.modules.accounts.models import User
    from orgflow.modules.accounts.passwords import hash_password

    User.objects.filter(pk=w.users["dan"].pk).update(
        password=hash_password("long admin passphrase")
    )
    login = APIClient().post(
        "/api/v1/auth/token",
        {"email": "dan@example.invalid", "password": "long admin passphrase"},
        format="json",
    )
    assert login.status_code == 200
    client = bearer(w.users["dan"])
    created = client.post(
        "/api/v1/departments", {"name": "Still works", "parent_id": None}, format="json"
    )
    assert created.status_code == 201
    assert AuditEntry.objects.filter(
        action="department.create", entity_id=created.json()["id"]
    ).exists()


# API, audit, permission for toggles -------------------------------------------------------------


def test_admin_api_lists_modules_with_reasons(w: World) -> None:
    response = bearer(w.users["dan"]).get("/api/v1/modules")
    assert response.status_code == 200
    modules = {m["key"]: m for m in response.json()["results"]}
    assert modules["people"]["configurable"] is False and modules["people"]["enabled"] is True
    assert modules["dummy_future"]["available"] is False
    assert modules["dummy_future"]["enable_blockers"] == [
        "Dummy future is not available in this release."
    ]
    assert modules["messaging"]["available"] is True
    assert modules["finance"]["available"] is True
    assert modules["dummy_c"]["enable_blockers"] == ["Requires Dummy A (dummy_a)."]
    enable("dummy_a", "dummy_c")
    modules = {m["key"]: m for m in bearer(w.users["dan"]).get("/api/v1/modules").json()["results"]}
    assert modules["dummy_a"]["disable_blockers"] == ["Dummy C (dummy_c) requires it."]


def test_api_toggle_returns_reasons_and_audits(w: World) -> None:
    client = bearer(w.users["dan"])
    blocked = client.post("/api/v1/modules/dummy_c/enable")
    assert blocked.status_code == 409 and code(blocked) == "DEPENDENCY_VIOLATION"
    assert blocked.json()["error"]["details"][0]["message"] == "Requires Dummy A (dummy_a)."
    assert client.post("/api/v1/modules/dummy_a/enable").json()["enabled"] is True
    assert client.post("/api/v1/modules/dummy_a/disable").json()["enabled"] is False
    entries = AuditEntry.objects.filter(module="modules").order_by("at")
    assert [(e.action, e.entity_id, e.severity, e.actor_user_id) for e in entries] == [
        ("module.enable", "dummy_a", "security", w.users["dan"].pk),
        ("module.disable", "dummy_a", "security", w.users["dan"].pk),
    ]
    assert client.post("/api/v1/modules/nope/enable").status_code == 404


def test_only_modules_config_manage_can_toggle(w: World) -> None:
    response = bearer(w.users["bob"]).post("/api/v1/modules/dummy_a/enable")
    assert response.status_code == 403 and code(response) == "PERMISSION_DENIED"
    assert not ModuleState.objects.exists()


def test_toggle_decisions_ignore_a_stale_cached_snapshot(
    w: World, db_state: DatabaseModuleStateProvider, django_capture_on_commit_callbacks: Any
) -> None:
    """Regression (found in the two-worker demo): a worker whose cached snapshot is up to the TTL
    old must still decide on the committed state."""
    worker_1 = DatabaseModuleStateProvider(db_state.registry, ttl=60)
    worker_2 = DatabaseModuleStateProvider(db_state.registry, ttl=60)
    with override(state=worker_1):
        assert not worker_1.is_module_enabled("dummy_a")  # cached: off
    with override(state=worker_2):
        enable("dummy_a")  # another worker enables it
    with override(state=worker_1):
        assert not worker_1.is_module_enabled("dummy_a")  # still cached within the TTL (by design)
        with django_capture_on_commit_callbacks(execute=True):
            disable("dummy_a")  # the decision reads the committed state: allowed
        assert not current().state.is_module_enabled("dummy_a")  # refreshed on commit
    assert ModuleState.objects.get(module_key="dummy_a").enabled is False


def test_every_change_bumps_the_version_token(w: World) -> None:
    before = StateVersion.objects.get().token
    enable("dummy_a")
    middle = StateVersion.objects.get().token
    services.set_feature("dummy_a.beta", True, actor=Actor(user_id=w.users["dan"].pk))
    after = StateVersion.objects.get()
    assert len({before, middle, after.token}) == 3 and after.version >= 3


def test_me_reports_enabled_modules_and_effective_permissions(w: World) -> None:
    enable("dummy_a")
    give(
        w.users["carol"],
        make_role("Lead", ("people.employee.view", "reports"), ("dummy_a.item.view", "own")),
    )
    me = bearer(w.users["carol"]).get("/api/v1/me").json()
    keys = {m["key"] for m in me["modules"]}
    assert (
        {"people", "accounts", "dummy_a"} <= keys
        and "dummy_b" not in keys
        and "payroll" not in keys
    )
    a = next(m for m in me["modules"] if m["key"] == "dummy_a")
    assert "dummy_a.alpha" in a["features"] and "dummy_a.beta" not in a["features"]
    assert me["permissions"] == {"dummy_a.item.view": ["own"], "people.employee.view": ["reports"]}
    assert me["roles"] == [
        {
            "id": str(w.users["carol"].role_assignments.get().role_id),
            "name": "Lead",
            "is_system": False,
            "system_key": None,
        }
    ]
    assert me["organization"]["name"] == "Example"
    disable("dummy_a")
    me = bearer(w.users["carol"]).get("/api/v1/me").json()
    assert "dummy_a.item.view" not in me["permissions"]


# 10: a change is visible to a second process within the TTL ---------------------------------------


@pytest.mark.django_db(transaction=True)
def test_change_is_visible_to_another_process_within_the_ttl() -> None:
    registry = ModuleRegistry([*current().registry, *AUTHZ_MANIFESTS])
    with override(registry=registry, state=DatabaseModuleStateProvider(registry, ttl=0)):
        StateVersion.objects.get_or_create(singleton=True)
        ttl = 1.0
        script = (
            "import django, json, sys, time\n"
            "django.setup()\n"
            "from orgflow.modules.modules.interface import current\n"
            "state = current().state\n"
            "print(json.dumps({'initial': state.is_module_enabled('dummy_a')}), flush=True)\n"
            "sys.stdin.readline()\n"
            "start = time.time()\n"
            "while not state.is_module_enabled('dummy_a') and time.time() - start < 10:\n"
            "    time.sleep(0.05)\n"
            "elapsed = time.time() - start\n"
            "seen = {'seen_after': elapsed, 'enabled': state.is_module_enabled('dummy_a')}\n"
            "print(json.dumps(seen), flush=True)\n"
        )
        env = {
            **os.environ,
            "DJANGO_SETTINGS_MODULE": "tests.settings_with_dummies",
            "ORGFLOW_DB_NAME": connection.settings_dict["NAME"],
            "ORGFLOW_MODULE_STATE_TTL_SECONDS": str(ttl),
        }
        child = subprocess.Popen(  # noqa: S603
            [sys.executable, "-c", script],
            cwd=Path(__file__).resolve().parents[1],
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
        )
        assert child.stdout is not None and child.stdin is not None
        assert json.loads(child.stdout.readline()) == {"initial": False}
        enable("dummy_a")
        changed = time.time()
        child.stdin.write("go\n")
        child.stdin.flush()
        result = json.loads(child.stdout.readline())
        child.wait(timeout=10)
        assert result["enabled"] is True
        assert time.time() - changed <= ttl + 1.0
        assert result["seen_after"] <= ttl + 0.5
