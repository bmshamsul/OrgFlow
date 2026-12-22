"""Shared setup for the payroll tests: the leave world (Alice manages Carol, Carol manages Dina,
Bob works in HR, Fin in Finance; Leave on; clock fixed at Monday 2031-03-03) with Payroll enabled,
a currency, components, a structure and a salary for everyone.

February 2031 is the month the tests pay: 28 calendar days, 20 working days (Saturday and Sunday
are off, 1 February is a Saturday). Dina's basic is 40000, so one working day is 2000.
"""

from collections.abc import Iterator
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

import pytest

from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from orgflow.modules.organization import interface as org
from orgflow.modules.payroll import config, overtime, runs
from orgflow.modules.payroll.models import PayrollRun
from tests.leave_world import LeaveWorld

V = "/api/v1/"
YEAR, MONTH = 2031, 2
FEB = "2031-02"

BASICS = {"dina": "40000", "carol": "60000", "alice": "100000", "bob": "30000", "fin": "20000"}

# Everything a payroll officer holds, organization wide.
OFFICER: tuple[tuple[str, str], ...] = tuple(
    (f"payroll.{code}", "organization")
    for code in (
        "component.manage",
        "structure.manage",
        "salary.view",
        "salary.manage",
        "input.manage",
        "import.manage",
        "run.view",
        "run.process",
        "run.finalize",
        "payslip.view",
        "report.view",
    )
)


@dataclass
class PayWorld:
    lw: LeaveWorld
    components: dict[str, Any] = field(default_factory=dict)
    structure: Any = None

    def emp(self, name: str) -> Any:
        return self.lw.w.employees[name]

    def user(self, name: str) -> Any:
        return self.lw.user(name)

    def client(self, name: str, *grants: tuple[str, str]) -> Any:
        if grants:
            self.lw.grant(name, *grants)
        return self.lw.client(name)

    def officer(self, name: str = "bob") -> Any:
        """A client for ``name`` holding every payroll permission organization wide."""
        return self.client(name, *OFFICER)

    def new_run(
        self, year: int = YEAR, month: int = MONTH, *, calculate: bool = True
    ) -> PayrollRun:
        run = runs.create_run(year, month)
        return runs.calculate_now(run.pk) if calculate else run

    def line(self, run: PayrollRun, name: str) -> Any:
        return run.lines.select_related("employee").get(employee=self.emp(name))

    def items(self, run: PayrollRun, name: str) -> dict[str, Decimal]:
        return {i.code: i.amount for i in self.line(run, name).items.all()}


@pytest.fixture
def pw(lw: LeaveWorld) -> Iterator[PayWorld]:
    org.update_organization({"base_currency": "BDT"})
    module_services.set_module("payroll", True, actor=SYSTEM_ACTOR)
    world = PayWorld(lw)
    specs = (
        ("HRA", "House rent", "earning", "percent_of_basic", None, "50", 10),
        ("MED", "Medical", "earning", "fixed", "1500", None, 20),
        ("CONV", "Conveyance", "earning", "fixed", "1000", None, 30),
        ("OT", "Overtime", "earning", "per_overtime_hour", "150", None, 40),
        ("PF", "Provident fund", "deduction", "percent_of_basic", None, "10", 100),
        ("UNPAID", "Unpaid leave", "deduction", "per_unpaid_day", None, None, 110),
        ("ABSENT", "Absence", "deduction", "per_absent_day", None, None, 120),
    )
    for code, name, kind, calculation, amount, percent, order in specs:
        world.components[code] = config.create_component(
            {
                "code": code,
                "name": name,
                "kind": kind,
                "calculation": calculation,
                "default_amount": amount,
                "default_percent": percent,
                "order": order,
            }
        )
    # Overtime is paid at the company's fixed rate (the "OT" component only names the pay item).
    overtime.update_settings({"overtime_method": "fixed", "overtime_rate": "150"})
    world.structure = config.create_structure(
        {
            "name": "Standard",
            "lines": [{"component_id": str(c.pk)} for c in world.components.values()],
        }
    )
    for name, basic in BASICS.items():
        config.assign_salary(
            world.emp(name).pk,
            {
                "structure_id": str(world.structure.pk),
                "basic": basic,
                "effective_from": "2030-01-01",
            },
        )
    yield world
