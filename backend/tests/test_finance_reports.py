"""Finance reports (RPT-05): grouping, bases, filters, scope, the unpaid and outstanding lists,
budget against actual and the CSV exports."""

import csv
import datetime as dt
import io
from typing import Any

import pytest

from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.finance import advances, categories, payments
from orgflow.modules.modules import services as module_services
from tests.fin_world import FinWorld, V, at, day
from tests.leave_world import NOW

REPORT = (("finance.report.view", "organization"),)


def rows(response: Any) -> list[dict[str, Any]]:
    assert response.status_code == 200, response.content
    found: list[dict[str, Any]] = response.json()["rows"]
    return found


def seed_claims(fw: FinWorld) -> dict[str, Any]:
    """Dina (Mobile, HQ): 300 meals approved yesterday-ish, 200 travel approved, 100 meals waiting.
    Carol (Backend, Plant): 700 travel approved. Also a 50 meals claim of Dina's that was
    rejected."""
    travel = str(fw.travel.pk)
    made = {
        "dina_meals": fw.approved("dina", "300"),
        "dina_travel": fw.approve(
            fw.claim("dina", "200", items=[fw.item("200", category_id=travel)])
        ),
        "dina_waiting": fw.claim("dina", "100"),
        "carol_travel": fw.approve(
            fw.claim("carol", "700", items=[fw.item("700", category_id=travel)]), "alice"
        ),
    }
    rejected = fw.claim("dina", "50")
    fw.decide(rejected.approval_request_id, "rejected", "No")
    made["fin_rejected"] = rejected
    return made


def test_expenses_by_category(fw: FinWorld) -> None:
    seed_claims(fw)
    client = fw.officer("bob")
    by_name = {
        r["label"]: r for r in rows(client.get(f"{V}finance/reports/expenses?to=2031-12-31"))
    }
    assert set(by_name) == {"Meals", "Travel"}
    assert by_name["Meals"]["amount"] == "300.00" and by_name["Meals"]["items"] == 1
    assert by_name["Travel"]["amount"] == "900.00" and by_name["Travel"]["claims"] == 2
    body = client.get(f"{V}finance/reports/expenses?to=2031-12-31").json()
    assert (
        body["total_amount"] == "1200.00"
        and body["total_claims"] == 3
        and body["basis"] == "approved"
    )
    waiting = client.get(f"{V}finance/reports/expenses?basis=all&to=2031-12-31").json()
    assert waiting["total_amount"] == "1300.00"  # the waiting claim counts with basis all


def test_the_other_groupings(fw: FinWorld) -> None:
    seed_claims(fw)
    client = fw.officer("bob")

    def grouped(group: str) -> dict[str, str]:
        found = rows(client.get(f"{V}finance/reports/expenses?group={group}&to=2031-12-31"))
        return {r["label"]: r["amount"] for r in found}

    assert grouped("department") == {"Mobile": "500.00", "Backend": "700.00"}
    assert grouped("branch") == {"HQ": "500.00", "Plant": "700.00"}
    assert grouped("employee") == {"Dina (E4)": "500.00", "Carol (E3)": "700.00"}
    assert grouped("month") == {"2031-03": "1200.00"}
    assert client.get(f"{V}finance/reports/expenses?group=colour").status_code == 400


def test_filters_period_and_limits(fw: FinWorld) -> None:
    made = seed_claims(fw)
    client = fw.officer("bob")
    only = rows(client.get(f"{V}finance/reports/expenses?employee={fw.emp('dina')}&to=2031-12-31"))
    assert sum(float(r["amount"]) for r in only) == 500.0
    cat = rows(client.get(f"{V}finance/reports/expenses?category={fw.travel.pk}&to=2031-12-31"))
    assert [r["label"] for r in cat] == ["Travel"]
    dept = fw.w.departments["Backend"].pk
    assert (
        rows(client.get(f"{V}finance/reports/expenses?department={dept}&to=2031-12-31"))[0][
            "amount"
        ]
        == "700.00"
    )
    assert (
        rows(client.get(f"{V}finance/reports/expenses?from=2031-03-03&to=2031-12-31")) == []
    )  # items are dated yesterday
    assert (
        client.get(f"{V}finance/reports/expenses?from=2031-05-01&to=2031-04-01").status_code == 400
    )
    assert (
        client.get(f"{V}finance/reports/expenses?from=2020-01-01&to=2031-04-01").status_code == 400
    )
    assert client.get(f"{V}finance/reports/expenses?from=nope").status_code == 400
    assert client.get(f"{V}finance/reports/expenses?colour=red").status_code == 400
    assert made["dina_waiting"].status == "submitted"


def test_a_report_covers_only_the_scope(fw: FinWorld) -> None:
    seed_claims(fw)
    fw.grant("alice", ("finance.report.view", "reports"))  # Carol and Dina
    fw.grant("bob", ("finance.report.view", "department"))  # HR only
    alice, bob = fw.client("alice"), fw.client("bob")
    assert rows(alice.get(f"{V}finance/reports/expenses?group=employee&to=2031-12-31")) != []
    assert {
        r["label"]
        for r in rows(alice.get(f"{V}finance/reports/expenses?group=employee&to=2031-12-31"))
    } == {"Dina (E4)", "Carol (E3)"}
    assert rows(bob.get(f"{V}finance/reports/expenses?to=2031-12-31")) == []
    assert alice.get(f"{V}finance/reports/unpaid").json()["count"] == 3
    assert bob.get(f"{V}finance/reports/unpaid").json()["count"] == 0


def test_the_unpaid_report_lists_approved_claims_only(
    fw: FinWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    made = seed_claims(fw)
    fw.grant("bob", ("finance.reimbursement.manage", "organization"), *REPORT)
    payments.pay_claims([made["carol_travel"].pk], {"method": "bank"}, user=fw.user("bob"))
    at(NOW + dt.timedelta(days=5), monkeypatch)
    body = fw.client("bob").get(f"{V}finance/reports/unpaid").json()
    assert body["count"] == 2
    numbers = [r["number"] for r in body["results"]]
    assert numbers == sorted(numbers) or len(numbers) == 2
    assert {r["employee_name"] for r in body["results"]} == {"Dina"}
    assert body["results"][0]["days_waiting"] == 5 and body["results"][0]["due"] in (
        "300.00",
        "200.00",
    )
    # Netting an advance lowers what is still to be paid.
    advance = fw.paid_advance("dina", "1000")
    advances.settle_with_claim(advance.pk, made["dina_meals"].pk, user=fw.user("bob"))
    after = fw.client("bob").get(f"{V}finance/reports/unpaid").json()
    assert after["count"] == 1 and after["results"][0]["total"] == "200.00"


def test_the_budget_report_compares_allocation_and_actual(fw: FinWorld) -> None:
    fw.budget()  # Mobile 2031: Meals 1000
    fw.approve(fw.claim("dina", "800"))
    fw.claim("dina", "100")
    client = fw.officer("bob")
    body = client.get(f"{V}finance/reports/budgets?year=2031").json()
    row = body["budgets"][0]
    assert (row["spent"], row["committed"], row["remaining"]) == ("800.00", "100.00", "200.00")
    assert (
        row["percent"] == "80.0"
        and row["state"] == "warning"
        and row["department_name"] == "Mobile"
    )
    assert body["departments"][0]["allocated"] == "1000.00"
    assert client.get(f"{V}finance/reports/budgets?year=2030").json()["budgets"] == []
    assert client.get(f"{V}finance/reports/budgets?year=abc").status_code == 400
    assert client.get(f"{V}finance/reports/budgets?status=active").json()["budgets"]
    fw.grant("alice", ("finance.report.view", "department"))
    fw.grant("fin", ("finance.report.view", "department"))
    assert fw.client("alice").get(f"{V}finance/reports/budgets").json()["budgets"]
    assert fw.client("fin").get(f"{V}finance/reports/budgets").json()["budgets"] == []


def test_outstanding_advances(fw: FinWorld, monkeypatch: pytest.MonkeyPatch) -> None:
    open_one = fw.paid_advance("dina", "1000", settle_in=2)
    done = fw.paid_advance("carol", "500", settle_in=2)
    advances.record_repayment(done.pk, {"amount": "500", "method": "cash"}, user=fw.user("bob"))
    advances.record_repayment(open_one.pk, {"amount": "250", "method": "cash"}, user=fw.user("bob"))
    fw.advance("fin")  # still waiting for approval: not outstanding
    at(NOW + dt.timedelta(days=5), monkeypatch)
    client = fw.officer("bob")
    body = client.get(f"{V}finance/reports/advances").json()
    assert body["count"] == 1
    row = body["results"][0]
    assert row["outstanding"] == "750.00" and row["repaid"] == "250.00" and row["days_overdue"] == 3
    assert client.get(f"{V}finance/reports/advances?overdue=true").json()["count"] == 1
    at(NOW, monkeypatch)
    assert client.get(f"{V}finance/reports/advances?overdue=true").json()["count"] == 0


# --- CSV --------------------------------------------------------------------------------------


def parse(response: Any) -> list[list[str]]:
    assert response.status_code == 200, response.content
    assert response["Content-Type"].startswith("text/csv")
    assert response["Content-Disposition"].startswith("attachment;")
    return list(csv.reader(io.StringIO(response.content.decode())))


def test_every_report_has_a_csv(fw: FinWorld) -> None:
    seed_claims(fw)
    fw.budget()
    fw.paid_advance("dina", "1000")
    client = fw.officer("bob")
    expenses = parse(
        client.get(f"{V}finance/reports/export?report=expenses&group=department&to=2031-12-31")
    )
    assert expenses[0][:2] == ["Department", "Items"] and expenses[-1][0] == "Total"
    unpaid = parse(client.get(f"{V}finance/reports/export?report=unpaid"))
    assert unpaid[0][0] == "Number" and len(unpaid) == 4
    budgets_csv = parse(client.get(f"{V}finance/reports/export?report=budgets&year=2031"))
    assert budgets_csv[1][0] == "Mobile" and budgets_csv[1][5] == "Meals"
    advances_csv = parse(client.get(f"{V}finance/reports/export?report=advances"))
    assert advances_csv[1][6] == "1000.00"
    assert client.get(f"{V}finance/reports/export").status_code == 400
    assert client.get(f"{V}finance/reports/export?report=payslips").status_code == 400
    assert client.get(f"{V}finance/reports/export?report=unpaid&colour=1").status_code == 400


def test_csv_cells_cannot_run_as_formulas(fw: FinWorld) -> None:
    from orgflow.modules.finance.models import ExpenseClaim

    evil = categories.create_category({"name": "=SUM(A1)", "code": "evil"})
    claim = fw.approve(
        fw.claim(
            "dina",
            "10",
            title='=HYPERLINK("http://x")',
            items=[fw.item("10", category_id=str(evil.pk))],
        )
    )
    assert ExpenseClaim.objects.get(pk=claim.pk).title.startswith("=")
    from orgflow.modules.people.models import Employee

    Employee.objects.filter(pk=fw.emp("dina")).update(first_name="@cmd")
    advance = fw.paid_advance("carol", "10")
    from orgflow.modules.finance.models import Advance

    Advance.objects.filter(pk=advance.pk).update(purpose="+1+1")
    client = fw.officer("bob")
    for url in (
        "report=expenses&to=2031-12-31",
        "report=expenses&group=employee&to=2031-12-31",
        "report=unpaid",
        "report=advances",
    ):
        text = client.get(f"{V}finance/reports/export?{url}").content.decode()
        for cell in (c for row in csv.reader(io.StringIO(text)) for c in row):
            assert not cell.startswith(("=", "+", "-", "@")), (url, cell)
    assert (
        "'=SUM(A1)"
        in client.get(f"{V}finance/reports/export?report=expenses&to=2031-12-31").content.decode()
    )
    assert "'+1+1" in client.get(f"{V}finance/reports/export?report=advances").content.decode()
    assert "'=HYPERLINK" in client.get(f"{V}finance/reports/export?report=unpaid").content.decode()


def test_the_reports_feature_gates_them(fw: FinWorld) -> None:
    client = fw.officer("bob")
    module_services.set_feature("finance.reports", False, actor=SYSTEM_ACTOR)
    assert client.get(f"{V}finance/reports/expenses").status_code == 403
    assert client.get(f"{V}finance/reports/export?report=unpaid").status_code == 403
    assert fw.client("dina").get(f"{V}finance/reports/expenses").status_code == 403
    module_services.set_feature("finance.reports", True, actor=SYSTEM_ACTOR)
    assert client.get(f"{V}finance/reports/expenses").status_code == 200
    assert day(0) is not None
