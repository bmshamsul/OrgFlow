"""docs/product/permission-catalogue.md is generated; it must follow the manifests and the demo
levels. Regenerate it with scripts/export_permission_catalogue.py (see the docstring there)."""

import importlib.util
from pathlib import Path
from typing import Any

from orgflow.modules.modules import interface as registry

ROOT = Path(__file__).resolve().parents[2]


def _module() -> Any:
    spec = importlib.util.spec_from_file_location(
        "export_permission_catalogue", ROOT / "scripts" / "export_permission_catalogue.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_the_committed_catalogue_is_current() -> None:
    built = _module().build()
    committed = (ROOT / "docs" / "product" / "permission-catalogue.md").read_text()
    assert built.rstrip("\n") == committed.rstrip("\n"), "regenerate permission-catalogue.md"


def test_every_permission_has_a_label_and_a_plain_description() -> None:
    specs = [s for m in registry.current().registry for s in m.permissions]
    assert len(specs) >= 130
    for spec in specs:
        assert spec.label, spec.code
        assert len(spec.description) >= 20, spec.code
        assert spec.description.endswith("."), spec.code
        assert len(spec.label) <= 40, spec.code
