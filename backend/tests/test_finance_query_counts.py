"""The Finance lists and reports run the same number of queries however many rows they hold."""

from typing import Any

from django.db import connection
from django.test.utils import CaptureQueriesContext

from orgflow.modules.finance import advances, budgets, payments
from tests.fin_world import FinWorld, V, day


def _count(client: Any, path: str) -> int:
    with CaptureQueriesContext(connection) as queries:
        response = client.get(f"{V}{path}")
    assert response.status_code == 200, (path, response.content)
    return len(queries)


def _grow(fw: FinWorld, rounds: int, start: int) -> None:
    receipt_item = {"date": day(-1), "category_id": str(fw.meals.pk)}
    for i in range(rounds):
        who = ("dina", "carol")[i % 2]
        approver = {"dina": "carol", "carol": "alice"}[who]
        number = start + i
        made = fw.claim(
            who,
            "100",
            title=f"Claim {number}",
            items=[
                {**receipt_item, "description": "a", "amount": "100"},
                {**receipt_item, "description": "b", "amount": "50"},
            ],
        )
        fw.approve(made, approver)
        if i % 2 == 0:
            payments.pay_claims([made.pk], {"method": "cash"}, user=fw.user("bob"))
        advance = fw.paid_advance(who, "1000")
        advances.record_repayment(
            advance.pk, {"amount": "10", "method": "cash"}, user=fw.user("bob")
        )
        extra = budgets.create_budget(
            {
                "name": f"Budget {number}",
                "department_id": str(fw.w.departments["Mobile" if who == "dina" else "Backend"].pk),
                "year": 2031,
                "lines": [{"category_id": str(fw.meals.pk), "allocated": "500"}],
            },
            user=fw.user("bob"),
        )
        budgets.update_budget(extra.pk, {"status": "active"}, user=fw.user("bob"))
        fw.claim(who, "70")  # one more waiting


def test_lists_and_reports_do_not_grow_with_the_data(fw: FinWorld) -> None:
    fw.officer("bob")
    fw.grant("alice", ("finance.expense.view", "organization"))
    _grow(fw, 2, 0)
    bob, dina, alice = fw.client("bob"), fw.client("dina"), fw.client("alice")
    paths = [
        (dina, "finance/expenses/me?page_size=100"),
        (alice, "finance/expenses?page_size=100"),
        (bob, "finance/reimbursements/payable?page_size=100"),
        (bob, "finance/reimbursements?page_size=100"),
        (bob, "finance/budgets?page_size=100"),
        (dina, "finance/advances/me?page_size=100"),
        (bob, "finance/advances?page_size=100"),
        (bob, "finance/categories"),
        (bob, "finance/reports/expenses?group=employee&to=2031-12-31"),
        (bob, "finance/reports/expenses?group=month&to=2031-12-31"),
        (bob, "finance/reports/unpaid?page_size=100"),
        (bob, "finance/reports/budgets?year=2031"),
        (bob, "finance/reports/advances?page_size=100"),
        (bob, "finance/reports/export?report=unpaid"),
        (bob, "finance/reports/export?report=budgets"),
        (bob, "finance/reports/export?report=advances"),
    ]
    before = {path: _count(client, path) for client, path in paths}
    _grow(fw, 6, 10)
    for client, path in paths:
        assert _count(client, path) == before[path], path
