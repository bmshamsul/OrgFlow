"""The Android menu test reads mobile/test-support/roleFixtures.json. It must follow the demo access
levels and the Administrator baseline: regenerate it with scripts/export_role_fixtures.py (see the
docstring there) when this test fails."""

import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]

pytestmark = pytest.mark.django_db


def test_the_committed_role_fixtures_match_the_demo_levels() -> None:
    spec = importlib.util.spec_from_file_location(
        "export_role_fixtures", ROOT / "scripts" / "export_role_fixtures.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    built = json.loads(json.dumps(module.build(), sort_keys=True))
    committed = json.loads((ROOT / "mobile" / "test-support" / "roleFixtures.json").read_text())
    assert built["roles"] == committed["roles"], "roles changed: regenerate roleFixtures.json"
    real = {m["key"] for m in committed["modules"]}
    assert {m["key"]: m["features"] for m in built["modules"] if m["key"] in real} == {
        m["key"]: m["features"] for m in committed["modules"]
    }, "modules changed: regenerate roleFixtures.json"
