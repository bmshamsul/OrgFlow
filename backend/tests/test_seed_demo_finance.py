"""The Finance demo seed (development and test databases only) and the demo grants."""

import datetime as dt
from pathlib import Path

import pytest
from django.core.management import call_command

from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.authorization import resolve
from orgflow.modules.accounts.models import User
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.finance import advances
from orgflow.modules.finance.models import (
    Advance,
    Budget,
    ExpenseCategory,
    ExpenseClaim,
    FinanceSettings,
)
from orgflow.modules.modules import services as module_services
from orgflow.modules.modules.interface import current
from orgflow.modules.organization.models import Department
from orgflow.modules.people.models import Employee

pytestmark = pytest.mark.django_db


def seeded(tmp_path: Path) -> None:
    call_command("seed_demo_company", passwords_file=str(tmp_path / "accounts.txt"))


def test_the_demo_company_gets_categories_budgets_claims_and_advances(tmp_path: Path) -> None:
    seeded(tmp_path)
    assert {c.name for c in ExpenseCategory.objects.all()} == {
        "Travel",
        "Meals",
        "Office supplies",
        "Fuel",
        "Training",
        "Communication",
    }
    assert FinanceSettings.objects.get().large_claim_threshold is not None
    year = dt.date.today().year
    assert Budget.objects.count() == Department.objects.count() == 6
    for budget in Budget.objects.all():
        assert budget.lines.count() == 2 and budget.status == "active"
        assert (budget.start_date, budget.end_date) == (dt.date(year, 1, 1), dt.date(year, 12, 31))
        assert budget.owner_id == budget.department.head_id
    states = {c.status for c in ExpenseClaim.objects.all()}
    assert {"draft", "approved", "reimbursed", "rejected"} <= states
    unpaid = ExpenseClaim.objects.filter(status="approved")
    assert unpaid.count() == 2 and all(c.number.startswith(f"EXP-{year}-") for c in unpaid)
    assert len({c.branch_id for c in ExpenseClaim.objects.exclude(status="draft")}) == 2  # CTG, SYL
    partly = Advance.objects.get(status="partly_repaid")
    assert partly.employee.full_name == "Shirin Akter"
    assert advances.outstanding_of(partly) > 0
    assert Advance.objects.filter(
        status="paid", expected_settlement_on__lt=dt.date.today()
    ).exists()
    assert Advance.objects.filter(status="approved").count() == 1
    # Everyone with a seeded record can sign in, so they can test (and be reminded).
    with_accounts = set(User.objects.exclude(employee=None).values_list("employee_id", flat=True))
    owners = set(ExpenseClaim.objects.values_list("employee_id", flat=True))
    owners |= set(Advance.objects.values_list("employee_id", flat=True))
    assert owners <= with_accounts
    # Nothing is switched on by the seed, and the seed does not run twice.
    assert not current().state.is_module_enabled("finance")
    call_command("seed_demo_finance")
    assert ExpenseCategory.objects.count() == 6 and Budget.objects.count() == 6


def test_the_demo_access_levels(tmp_path: Path) -> None:
    seeded(tmp_path)
    module_services.set_module("finance", True, actor=SYSTEM_ACTOR)  # access follows the module

    def holds(email: str, code: str) -> str:
        scope = resolve(User.objects.get(email=email), code)
        if scope.all:
            return "organization"
        return "scoped" if not scope.empty else "none"

    for email in ("payroll@meghna.test", "finance@meghna.test"):
        for code in (
            "finance.reimbursement.manage",
            "finance.advance.manage",
            "finance.category.manage",
            "finance.budget.manage",
            "finance.report.view",
        ):
            assert holds(email, code) == "organization", (email, code)
    names = {e.pk: e.full_name for e in Employee.objects.all()}
    by_email = {u.email: u.employee_id and names[u.employee_id] for u in User.objects.all()}
    assert by_email["finance@meghna.test"] == "Jahid Hasan"
    assert by_email["payroll@meghna.test"] == "Ruma Begum"
    assert holds("ctg.sales@meghna.test", "finance.expense.create") == "scoped"
    assert holds("ctg.sales@meghna.test", "finance.advance.create") == "scoped"
    assert holds("ctg.sales@meghna.test", "finance.expense.view") == "none"
    assert holds("ctg.salesmanager@meghna.test", "finance.expense.approve") == "scoped"
    assert holds("ctg.manager@meghna.test", "finance.expense.approve") == "scoped"
    assert holds("sales.head@meghna.test", "finance.expense.approve") == "scoped"
    assert holds("sales.head@meghna.test", "finance.budget.view") == "scoped"
    assert holds("ctg.manager@meghna.test", "finance.budget.manage") == "none"
    assert holds("md@meghna.test", "finance.report.view") == "organization"
    assert holds("md@meghna.test", "finance.expense.view") == "organization"
    assert holds("md@meghna.test", "finance.reimbursement.manage") == "none"
    assert holds("hr.officer@meghna.test", "finance.reimbursement.manage") == "none"
    assert holds("admin@meghna.test", "finance.report.view") == "none"
    assert holds("admin@meghna.test", "finance.expense.create") == "none"


def test_the_finance_officer_can_work_the_seeded_records(tmp_path: Path) -> None:
    seeded(tmp_path)
    module_services.set_module("finance", True, actor=SYSTEM_ACTOR)
    from rest_framework.test import APIClient

    def client(email: str) -> APIClient:
        found = APIClient()
        pair = sessions.start_token_family(User.objects.get(email=email))
        found.credentials(HTTP_AUTHORIZATION=f"Bearer {pair.access_token}")
        return found

    officer = client("finance@meghna.test")
    payable = officer.get("/api/v1/finance/reimbursements/payable").json()
    assert payable["count"] == 2
    advance = Advance.objects.get(status="partly_repaid")
    claim = ExpenseClaim.objects.get(employee=advance.employee, status="approved")
    netted = officer.post(
        f"/api/v1/finance/advances/{advance.pk}/settle", {"claim_id": str(claim.pk)}, format="json"
    )
    assert netted.status_code == 200, netted.content
    claim.refresh_from_db()
    assert claim.status == "reimbursed" and claim.netted_amount == claim.total
    other = ExpenseClaim.objects.get(status="approved")
    paid = officer.post(
        "/api/v1/finance/reimbursements",
        {"claim_ids": [str(other.pk)], "method": "bank"},
        format="json",
    )
    assert paid.status_code == 201, paid.content
    assert officer.get("/api/v1/finance/reports/unpaid").json()["count"] == 0
    budgets = officer.get("/api/v1/finance/budgets?page_size=100").json()
    assert budgets["count"] == 6
    sales = next(b for b in budgets["results"] if b["department"]["name"] == "Sales")
    assert {x["category_name"] for x in sales["lines"]} == {"Travel", "Meals"}
    assert sales["spent"] != "0.00"  # the seeded approved claims count
    employee = client("ctg.sales@meghna.test")
    mine = employee.get("/api/v1/finance/expenses/me").json()
    assert mine["count"] == 1 and mine["results"][0]["status"] == "reimbursed"  # netted above


def test_the_seed_refuses_to_run_in_production(settings: object) -> None:
    from django.core.management.base import CommandError

    settings.ORGFLOW_ENV = "production"  # type: ignore[attr-defined]
    with pytest.raises(CommandError, match="development or test"):
        call_command("seed_demo_finance")
