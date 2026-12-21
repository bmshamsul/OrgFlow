"""Finance review fixes: the large-claim level on retry and for a department head, budget alerts
(one message, no figures for an owner who may not see budgets), upper-case ids, categories without
a query per row, bounded limit warnings, currencies when netting, organization-time-zone dates,
applying again with stale links, double payment from two threads, the number year at midnight."""

import datetime as dt
import threading
from typing import Any

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from orgflow.common.errors import Conflict, StateInvalid, ValidationFailed
from orgflow.modules.approvals import services as engine
from orgflow.modules.approvals.models import ApprovalRequest
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.finance import (
    advances,
    base,
    budgets,
    categories,
    claims,
    payments,
    reminders,
    reports,
)
from orgflow.modules.finance.models import BudgetAlert, ExpenseClaim
from orgflow.modules.notifications.models import Notification
from orgflow.modules.organization import interface as org
from tests.fin_world import FinWorld, V, at
from tests.test_finance_budgets import claim_in, make_budget

SUBJECT = "finance.expense_claim"
PAY = (("finance.reimbursement.manage", "organization"),)


def levels_of(claim: Any) -> list[tuple[int, str]]:
    request = ApprovalRequest.objects.get(pk=str(claim.approval_request_id))
    return [(lv["order"], lv["name"]) for lv in request.workflow["levels"]]


def save_same_workflow() -> None:
    body = engine.workflow_body(SUBJECT)
    engine.put_workflow(SUBJECT, {"levels": body["levels"]}, actor=SYSTEM_ACTOR)


# --- B1, B2 ------------------------------------------------------------------------------------


def test_saving_the_workflow_does_not_bring_back_the_head_level_of_a_small_claim(
    fw: FinWorld,
) -> None:
    categories.update_settings({"large_claim_threshold": "1000"})
    small = fw.claim("fin", "100")  # nobody above: blocked at level 1
    large = fw.claim("fin", "1500", items=[fw.item("1500", category_id=str(fw.travel.pk))])
    assert ApprovalRequest.objects.get(pk=str(small.approval_request_id)).status == "blocked"
    assert levels_of(small) == [(1, "Line manager")]
    save_same_workflow()
    assert levels_of(small) == [(1, "Line manager")]
    assert [n for _, n in levels_of(large)] == ["Line manager", claims.LARGE_CLAIM_LEVEL]
    assert [o for o, _ in levels_of(large)] == [1, 2]


def test_a_retry_matches_the_renumbered_level_of_the_request(fw: FinWorld) -> None:
    """A small claim loses the head level, so the level after it moves up by one. A blocked
    request waiting there must still be at that level after the workflow is saved."""
    categories.update_settings({"large_claim_threshold": "1000"})
    body = engine.workflow_body(SUBJECT)
    head = dict(body["levels"][1])
    final = {**head, "order": 3, "name": "Final check"}
    engine.put_workflow(SUBJECT, {"levels": [body["levels"][0], head, final]}, actor=SYSTEM_ACTOR)
    made = fw.claim("dina", "500")  # small: line manager, then "Final check" (renumbered to 2)
    assert levels_of(made) == [(1, "Line manager"), (2, "Final check")]
    fw.approve(made)  # level 1 done
    request = ApprovalRequest.objects.get(pk=str(made.approval_request_id))
    assert request.current_level == 2
    request.status = ApprovalRequest.Status.BLOCKED
    request.save()
    save_same_workflow()  # the stored workflow still has three levels
    request.refresh_from_db()
    assert request.current_level == 2
    assert [(lv["order"], lv["name"]) for lv in request.workflow["levels"]] == [
        (1, "Line manager"),
        (2, "Final check"),
    ]


def test_a_large_claim_of_the_department_head_goes_to_the_line_manager_only(
    fw: FinWorld,
) -> None:
    categories.update_settings({"large_claim_threshold": "10"})
    own = fw.w.employees["carol"].department
    org.update_department(own.pk, {"head_id": str(fw.emp("carol"))})  # Carol heads her own
    made = fw.claim("carol", "500", items=[fw.item("500", category_id=str(fw.travel.pk))])
    assert levels_of(made) == [(1, "Line manager")]
    request = ApprovalRequest.objects.get(pk=str(made.approval_request_id))
    assert request.status != "blocked"


# --- budget alerts -------------------------------------------------------------------------------


def test_a_jump_past_100_percent_is_one_message(fw: FinWorld) -> None:
    budget = make_budget(fw, owner_id=str(fw.emp("alice")))
    fw.approve(claim_in(fw, "1100"))
    assert reminders.check_budget_thresholds() == 1
    assert Notification.objects.filter(kind__startswith="finance.budget_").count() == 1
    assert Notification.objects.get(kind="finance.budget_over")
    assert BudgetAlert.objects.filter(line__budget=budget).count() == 2  # both remembered
    assert reminders.check_budget_thresholds() == 0


def test_an_owner_who_may_not_see_budgets_gets_no_figures(fw: FinWorld) -> None:
    make_budget(fw, owner_id=str(fw.emp("alice")))
    fw.approve(claim_in(fw, "900"))
    reminders.check_budget_thresholds()
    note = Notification.objects.get(kind="finance.budget_warning")
    assert note.link == "" and "900" not in note.body and "1,000" not in note.body
    assert "Mobile 2031" in note.body


# --- payments ------------------------------------------------------------------------------------


def test_upper_case_and_repeated_ids_are_handled_when_paying(fw: FinWorld) -> None:
    fw.grant("bob", *PAY)
    made = fw.approved("dina", "500")
    shouting = str(made.pk).upper()
    with pytest.raises(ValidationFailed):
        payments.pay_claims([shouting, str(made.pk)], {"method": "cash"}, user=fw.user("bob"))
    with pytest.raises(ValidationFailed):
        payments.pay_claims(["not-an-id"], {"method": "cash"}, user=fw.user("bob"))
    paid = payments.pay_claims([shouting], {"method": "cash"}, user=fw.user("bob"))
    assert paid.total == made.total
    made.refresh_from_db()
    assert made.status == "reimbursed"


def test_the_api_pays_an_upper_case_id_instead_of_failing(fw: FinWorld) -> None:
    fw.grant("bob", *PAY)
    made = fw.approved("dina", "500")
    done = fw.client("bob").post(
        f"{V}finance/reimbursements",
        {"claim_ids": [str(made.pk).upper()], "method": "cash"},
        format="json",
    )
    assert done.status_code == 201, done.content
    nope = fw.client("bob").post(
        f"{V}finance/reimbursements", {"claim_ids": ["nope"], "method": "cash"}, format="json"
    )
    assert nope.status_code in (400, 404)


def test_the_api_refuses_an_oversized_batch_before_loading_any_claim(fw: FinWorld) -> None:
    fw.grant("bob", *PAY)
    ids = [str(i) for i in range(payments.MAX_BATCH + 1)]
    with CaptureQueriesContext(connection) as seen:
        done = fw.client("bob").post(
            f"{V}finance/reimbursements", {"claim_ids": ids, "method": "cash"}, format="json"
        )
    assert done.status_code == 400
    assert not [q for q in seen if "finance_expenseclaim" in q["sql"]]


def test_a_category_used_only_by_a_budget_is_listed_as_in_use(fw: FinWorld) -> None:
    unused = fw.category("lonely")
    fw.budget()  # its line uses Meals; no claim item does
    rows = fw.client("dina").get(f"{V}finance/categories").json()
    rows = rows["results"] if isinstance(rows, dict) else rows
    by_name = {r["name"]: r for r in rows}
    assert by_name[fw.meals.name]["in_use"] is True
    assert by_name[unused.name]["in_use"] is False


@pytest.mark.django_db(transaction=True)
def test_two_payers_cannot_pay_one_claim_twice(fw: FinWorld) -> None:
    fw.grant("bob", *PAY)
    fw.grant("alice", *PAY)
    made = fw.approved("dina", "500")
    barrier = threading.Barrier(2)
    outcomes: list[str] = []

    def go(who: str) -> None:
        try:
            barrier.wait(timeout=10)
            payments.pay_claims([made.pk], {"method": "cash"}, user=fw.user(who))
            outcomes.append("paid")
        except (StateInvalid, Conflict):
            outcomes.append("refused")
        except Exception as exc:  # noqa: BLE001
            outcomes.append(f"error {exc!r}")
        finally:
            connection.close()

    threads = [threading.Thread(target=go, args=(w,)) for w in ("bob", "alice")]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(outcomes) == ["paid", "refused"], outcomes
    from orgflow.modules.finance.models import ReimbursementLine

    assert ReimbursementLine.objects.filter(claim_id=made.pk).count() == 1


# --- lists and limits --------------------------------------------------------------------------


def test_the_category_list_does_not_query_per_category(fw: FinWorld) -> None:
    client = fw.client("dina")
    client.get(f"{V}finance/categories")  # warm caches
    with CaptureQueriesContext(connection) as few:
        assert client.get(f"{V}finance/categories").status_code == 200
    for i in range(8):
        fw.category(f"extra{i}")
    with CaptureQueriesContext(connection) as many:
        body = client.get(f"{V}finance/categories").json()
    assert len(many) == len(few)
    assert len(body["results"] if isinstance(body, dict) else body) >= 10


def test_limit_warnings_count_the_month_of_the_claim_only(fw: FinWorld) -> None:
    capped = fw.category("capped", monthly_limit="1000")

    def spend(amount: str, when: str) -> Any:
        return fw.claim(
            "dina", amount, items=[fw.item(amount, category_id=str(capped.pk), date=when)]
        )

    spend("900", "2031-02-10")  # another month: never counts
    inside = spend("600", "2031-03-01")
    over = spend("600", "2031-03-02")
    detail = claims.limit_warnings(over, list(over.items.select_related("category")))
    assert [w["kind"] for w in detail] == ["monthly"] and detail[0]["total"] == "1200.00"
    assert inside.pk != over.pk


# --- netting, report dates, apply again, numbers ----------------------------------------------


def test_netting_needs_the_same_currency(fw: FinWorld) -> None:
    fw.grant("bob", ("finance.advance.manage", "organization"))
    advance = fw.paid_advance("dina", "5000")
    org.update_organization({"base_currency": "USD"})
    foreign = fw.approved("dina", "500")
    assert foreign.currency == "USD" and advance.currency == "BDT"
    with pytest.raises(StateInvalid):
        advances.settle_with_claim(advance.pk, foreign.pk, user=fw.user("bob"))


def test_the_unpaid_report_uses_the_organization_day(fw: FinWorld) -> None:
    org.update_organization({"timezone": "Asia/Dhaka"})
    made = fw.approved("dina", "500")
    made.approved_at = dt.datetime(2031, 12, 31, 20, 0, tzinfo=dt.UTC)  # 1 Jan in Dhaka
    row = reports.unpaid_row(made, dt.date(2032, 1, 2))
    assert row["days_waiting"] == 1
    assert base.local_date(made.approved_at) == dt.date(2032, 1, 1)


def test_applying_again_survives_an_inactive_category_and_a_closed_budget(
    fw: FinWorld,
) -> None:
    budget = make_budget(fw)
    first = fw.claim("dina", "500", items=[fw.item("500", budget_id=str(budget.pk))])
    engine.decide(str(first.approval_request_id), fw.user("carol"), "rejected", "No")
    budgets.update_budget(budget.pk, {"status": "closed"}, user=fw.user("bob"))
    categories.update_category(fw.meals.pk, {"is_active": False})
    made = claims.resubmit(first.pk, {}, user=fw.user("dina"))
    assert made.status == "draft"
    item = made.items.get()
    assert item.category_id == fw.meals.pk and item.budget_id is None
    with pytest.raises(ValidationFailed):  # sending still refuses the inactive category
        claims.submit_claim(made.pk, user=fw.user("dina"))


def test_the_number_year_follows_the_organization_time_zone(
    fw: FinWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    org.update_organization({"timezone": "Asia/Dhaka"})
    at(dt.datetime(2031, 12, 31, 18, 30, tzinfo=dt.UTC), monkeypatch)  # 1 Jan 2032 in Dhaka
    made = claims.create_and_submit(
        {"title": "Midnight", "items": [{**fw.item("5"), "date": "2031-12-31"}]},
        user=fw.user("dina"),
    )
    assert made.number == "EXP-2032-00001"
    assert ExpenseClaim.objects.filter(number="EXP-2031-00001").count() == 0
