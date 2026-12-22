"""The demo company has payroll data: components, a structure, salaries by job level and a
Payroll Officer access level (development and test databases only)."""

import datetime as dt
from decimal import Decimal
from io import StringIO
from pathlib import Path

import pytest
from django.core.management import call_command
from django.core.management.base import CommandError
from rest_framework.test import APIClient

from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.models import Role, User
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from orgflow.modules.modules.interface import current
from orgflow.modules.payroll import runs
from orgflow.modules.payroll.models import (
    EmployeeSalary,
    PayrollRun,
    SalaryComponent,
    SalaryStructure,
)
from orgflow.modules.people.models import Employee

pytestmark = pytest.mark.django_db


def seeded(tmp_path: Path) -> None:
    call_command("seed_demo_company", passwords_file=str(tmp_path / "accounts.txt"))


def test_the_demo_company_has_payroll_components_a_structure_and_salaries(tmp_path: Path) -> None:
    seeded(tmp_path)
    assert set(SalaryComponent.objects.values_list("code", flat=True)) == {
        "HRENT",
        "MEDICAL",
        "CONVEY",
        "OT",
        "PF",
        "UNPAID",
        "ABSENT",
    }
    kinds = dict(SalaryComponent.objects.values_list("code", "calculation"))
    assert kinds["UNPAID"] == "per_unpaid_day" and kinds["ABSENT"] == "per_absent_day"
    assert kinds["OT"] == "per_overtime_hour" and kinds["PF"] == "percent_of_basic"
    assert SalaryComponent.objects.get(code="PF").kind == "deduction"
    assert SalaryStructure.objects.count() == 1
    bangladesh = Employee.objects.filter(branch__country="BD")
    assert EmployeeSalary.objects.count() == bangladesh.count() > 0
    # The China Head Office staff are not on the Bangladesh payroll.
    assert not EmployeeSalary.objects.filter(employee__branch__country="CN").exists()
    assert Employee.objects.filter(branch__country="CN").exists()
    by_title = {
        s.employee.job_title: s.basic for s in EmployeeSalary.objects.select_related("employee")
    }
    assert "Chairman" not in by_title and "Managing Director" not in by_title
    assert by_title["Country Manager Bangladesh"] == Decimal("180000")
    assert by_title["Country Manager Bangladesh"] > by_title["Finance Manager"]
    assert by_title["Finance Manager"] > by_title["Sales Executive"] > by_title["Storekeeper"]
    # Nothing is switched on or run for the tester.
    assert not current().state.is_module_enabled("payroll")
    assert not PayrollRun.objects.exists()


def test_the_payroll_officer_account_and_level(tmp_path: Path) -> None:
    seeded(tmp_path)
    officer = User.objects.get(email="accounts@zoje.test")
    assert officer.employee is not None and officer.employee.full_name == "Ruma Begum"
    assert officer.employee.department is not None
    assert officer.employee.department.name == "Finance & Accounts"
    assert set(officer.role_assignments.values_list("role__name", flat=True)) == {
        "Employee",
        "Payroll Officer",
    }
    head = User.objects.get(email="hr.head@zoje.test")
    assert "Payroll Officer" not in head.role_assignments.values_list("role__name", flat=True)
    level = Role.objects.get(name="Payroll Officer")
    granted = {g.permission.code: g.scope for g in level.grants.select_related("permission")}
    assert {c for c in granted if c.startswith("payroll.")} == {
        f"payroll.{c}"
        for c in (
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
    }
    assert set(granted.values()) == {"organization"}
    # Ordinary levels hold nothing of payroll; the Administrator neither.
    from orgflow.modules.accounts.management.commands.seed_demo_company import LEVELS

    for name in sorted(set(LEVELS) - {"Payroll Officer"}):
        codes = Role.objects.get(name=name).grants.values_list("permission__code", flat=True)
        held = [c for c in codes if c.startswith("payroll.")]
        assert held == (["payroll.cost.view"] if name == "Management" else []), name


def test_the_seeded_company_can_run_payroll_end_to_end(tmp_path: Path) -> None:
    seeded(tmp_path)
    module_services.set_module("payroll", True, actor=SYSTEM_ACTOR)
    today = dt.date.today()
    last = today.replace(day=1) - dt.timedelta(days=1)
    run = runs.create_run(last.year, last.month)
    run = runs.calculate_now(run.pk)
    assert run.employee_count == EmployeeSalary.objects.count() and run.currency == "BDT"
    assert run.total_net > 0
    # Only the China Head Office staff are left out (they have no salary here).
    skipped = {s["employee_id"] for s in run.snapshot["skipped"]}
    assert skipped == {str(e.pk) for e in Employee.objects.filter(branch__country="CN")}
    client = APIClient()
    officer = User.objects.get(email="accounts@zoje.test")
    client.credentials(
        HTTP_AUTHORIZATION=f"Bearer {sessions.start_token_family(officer).access_token}"
    )
    body = client.get("/api/v1/payroll/runs").json()
    assert body["results"][0]["employee_count"] == run.employee_count
    admin = User.objects.get(email="admin@zoje.test")
    other = APIClient()
    other.credentials(
        HTTP_AUTHORIZATION=f"Bearer {sessions.start_token_family(admin).access_token}"
    )
    assert other.get("/api/v1/payroll/runs").status_code == 403


def test_the_seed_runs_once_and_only_in_development(tmp_path: Path, settings: object) -> None:
    seeded(tmp_path)
    out = StringIO()
    call_command("seed_demo_payroll", stdout=out)
    assert "nothing created" in out.getvalue()
    assert SalaryStructure.objects.count() == 1
    settings.ORGFLOW_ENV = "production"  # type: ignore[attr-defined]
    with pytest.raises(CommandError, match="development or test"):
        call_command("seed_demo_payroll")
