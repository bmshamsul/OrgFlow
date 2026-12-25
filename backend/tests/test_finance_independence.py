"""Payroll and Finance know nothing of each other (DR-31): Payroll imports nothing of Finance and
Finance only registers a provider through payroll.interface, no relation
between their tables, and an advance never changes what Payroll calculates."""

import ast
from decimal import Decimal
from pathlib import Path

from orgflow.modules.finance import advances
from orgflow.modules.modules.interface import current
from tests.fin_world import FinWorld
from tests.pay_world import PayWorld

ROOT = Path(__file__).resolve().parents[1] / "orgflow" / "modules"


def imported_modules(package: str) -> set[str]:
    found: set[str] = set()
    for path in (ROOT / package).rglob("*.py"):
        if "migrations" in path.parts:
            continue
        for node in ast.walk(ast.parse(path.read_text())):
            if isinstance(node, ast.Import):
                found.update(alias.name for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.module:
                found.add(node.module)
                found.update(f"{node.module}.{alias.name}" for alias in node.names)
    return found


def test_neither_module_imports_the_other() -> None:
    assert not [m for m in imported_modules("payroll") if m.startswith("orgflow.modules.finance")]
    # Finance registers its advance balances as a provider through the interface and nothing else.
    assert not [
        m
        for m in imported_modules("finance")
        if m.startswith("orgflow.modules.payroll")
        and not m.startswith("orgflow.modules.payroll.interface")
    ]


def test_the_manifests_do_not_mention_each_other() -> None:
    registry = current().registry
    finance, payroll = registry.get("finance"), registry.get("payroll")
    for manifest, other in ((finance, "payroll"), (payroll, "finance")):
        assert other not in manifest.requires and other not in manifest.optional
        assert other not in manifest.consumes
        assert all(not p.code.startswith(f"{other}.") for p in manifest.permissions)


def test_no_table_points_at_the_other_module() -> None:
    from django.apps import apps

    for owner, other in (("finance", "payroll"), ("payroll", "finance")):
        for model in apps.get_app_config(owner).get_models():
            for field in model._meta.get_fields():
                related = getattr(field, "related_model", None)
                assert related is None or related._meta.app_label != other, (model, field)


def test_an_advance_changes_nothing_in_a_payroll_run(fw: FinWorld) -> None:
    pw = PayWorld(fw.lw)
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services
    from orgflow.modules.payroll import config

    module_services.set_module("payroll", True, actor=SYSTEM_ACTOR)
    structure = config.create_structure({"name": "Plain", "lines": []})
    config.assign_salary(
        fw.emp("dina"),
        {"structure_id": str(structure.pk), "basic": "40000", "effective_from": "2030-01-01"},
    )
    before = pw.new_run(2031, 2)
    line = before.lines.get(employee_id=fw.emp("dina"))
    paid = fw.paid_advance("dina", "10000")
    assert advances.outstanding_of(paid) == Decimal("10000.00")
    from orgflow.modules.payroll import runs

    runs.discard_run(before.pk)
    after = pw.new_run(2031, 2)
    again = after.lines.get(employee_id=fw.emp("dina"))
    assert (again.gross, again.deductions, again.net) == (line.gross, line.deductions, line.net)
    assert not again.items.filter(code__icontains="advance").exists()
