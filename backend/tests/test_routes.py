"""Route-declaration enforcement: the meta-test fails on undeclared routes (P1-B exit criterion)."""

import importlib
import sys
from typing import Any

import pytest
from django.urls import get_resolver

from orgflow.modules.modules.apps import check_routes
from orgflow.modules.modules.interface import RouteDeclarationError
from orgflow.modules.modules.routes import route_problems
from tests.conftest import DummyRuntime


def test_every_production_route_is_declared() -> None:
    assert route_problems(get_resolver("orgflow.urls").url_patterns) == []


def test_meta_test_fails_on_undeclared_routes(dummy_runtime: DummyRuntime) -> None:
    sys.modules.pop("tests.urls_undeclared", None)
    with pytest.raises(RouteDeclarationError) as info:
        importlib.import_module("tests.urls_undeclared")
    problems = info.value.problems
    assert len(problems) == 5
    assert any(p.startswith("/t/function: not a DRF class-based view") for p in problems)
    assert any(
        p.startswith("/t/undeclared: Undeclared does not declare `module`") for p in problems
    )
    assert any("declares unknown module 'nope'" in p for p in problems)
    assert any("permission 'dummy_a.item.view' belongs to module 'dummy_a'" in p for p in problems)
    assert any("NoGate does not use GatePermission" in p for p in problems)


def test_system_check_reports_undeclared_routes(settings: Any, dummy_runtime: DummyRuntime) -> None:
    settings.ROOT_URLCONF = "tests.urls_unchecked"
    errors = check_routes()
    assert [e.id for e in errors] == ["orgflow.E001"]
    assert "/t/undeclared" in errors[0].msg


def test_system_check_passes_on_production_routes() -> None:
    assert check_routes() == []


def test_production_routes_in_the_openapi_document_carry_their_declaration() -> None:
    import json
    from pathlib import Path

    schema = json.loads(
        (Path(__file__).resolve().parents[2] / "packages/api-client/openapi.json").read_text()
    )
    for path_item in schema["paths"].values():
        for operation in path_item.values():
            assert operation["x-orgflow-module"]
            assert operation["x-orgflow-access"] in ("public", "authenticated") or operation[
                "x-orgflow-access"
            ].startswith("permission:")
