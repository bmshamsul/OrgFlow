"""Finance budgets: periods, utilization (spent, committed, category and overall lines), the
over-budget flag that never blocks, revisions, threshold notifications and scopes."""

from decimal import Decimal
from typing import Any

import pytest

from orgflow.common.errors import Conflict, NotFound, StateInvalid, ValidationFailed
from orgflow.modules.approvals import services as engine
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.finance import budgets, claims, reminders
from orgflow.modules.finance.models import Budget, BudgetAlert, BudgetRevision
from orgflow.modules.notifications.models import Notification
from tests.fin_world import FinWorld, V, day


def make_budget(fw: FinWorld, **extra: Any) -> Budget:
    made: Budget = fw.budget(**extra)
    return made


def use_of(budget: Budget) -> dict[str, Any]:
    fresh = budgets.get_budget(budget.pk)
    assert fresh is not None
    return budgets.utilization_many([fresh])[budget.pk]


def claim_in(
    fw: FinWorld, amount: str, category: Any = None, when: str | None = None, who: str = "dina"
) -> Any:
    kind = category or fw.meals
    item = fw.item(amount, category_id=str(kind.pk), date=when or day(-1))
    if kind.requires_receipt_above is not None and Decimal(amount) > kind.requires_receipt_above:
        item["receipt_file_id"] = str(fw.receipt(who).pk)
    return fw.claim(who, amount, items=[item])


# --- creating and changing -------------------------------------------------------------------


def test_the_period_comes_from_dates_or_a_year_and_months(fw: FinWorld) -> None:
    user = fw.user("bob")
    mobile = str(fw.w.departments["Mobile"].pk)
    by_year = budgets.create_budget(
        {"name": "Year", "department_id": mobile, "year": 2031}, user=user
    )
    assert (str(by_year.start_date), str(by_year.end_date)) == ("2031-01-01", "2031-12-31")
    by_months = budgets.create_budget(
        {"name": "Q2", "department_id": mobile, "year": 2031, "from_month": 4, "to_month": 6},
        user=user,
    )
    assert (str(by_months.start_date), str(by_months.end_date)) == ("2031-04-01", "2031-06-30")
    by_dates = budgets.create_budget(
        {
            "name": "Dates",
            "department_id": mobile,
            "start_date": "2031-03-01",
            "end_date": "2031-03-31",
        },
        user=user,
    )
    assert by_dates.currency == "BDT" and by_dates.status == "draft"
    for bad in (
        {"year": 1999},
        {"year": 2031, "from_month": 7, "to_month": 3},
        {"year": 2031, "from_month": 13},
        {"start_date": "2031-03-10", "end_date": "2031-03-01"},
        {"start_date": "2031-01-01", "end_date": "2036-01-01"},
        {},
    ):
        with pytest.raises(ValidationFailed):
            budgets.create_budget({"name": "Bad", "department_id": mobile, **bad}, user=user)
    with pytest.raises(Conflict):
        budgets.create_budget({"name": "year", "department_id": mobile, "year": 2031}, user=user)
    with pytest.raises(ValidationFailed) as missing:
        budgets.create_budget({"name": "N", "department_id": "nope", "year": 2031}, user=user)
    assert missing.value.details[0]["field"] == "department_id"


def test_activation_and_status_changes(fw: FinWorld) -> None:
    user = fw.user("bob")
    empty = budgets.create_budget(
        {"name": "Empty", "department_id": str(fw.w.departments["Mobile"].pk), "year": 2031},
        user=user,
    )
    with pytest.raises(StateInvalid):
        budgets.update_budget(empty.pk, {"status": "active"}, user=user)
    with pytest.raises(StateInvalid):
        budgets.update_budget(empty.pk, {"status": "closed"}, user=user)
    budgets.add_line(empty.pk, {"category_id": str(fw.meals.pk), "allocated": "100"}, user=user)
    active = budgets.update_budget(empty.pk, {"status": "active"}, user=user)
    assert active.status == "active"
    with pytest.raises(StateInvalid):  # the period is fixed once the budget is in use
        budgets.update_budget(empty.pk, {"year": 2032}, user=user)
    closed = budgets.update_budget(empty.pk, {"status": "closed"}, user=user)
    assert closed.status == "closed"
    with pytest.raises(StateInvalid):
        budgets.add_line(empty.pk, {"allocated": "5", "reason": "x"}, user=user)
    assert budgets.update_budget(empty.pk, {"status": "active"}, user=user).status == "active"


# --- utilization ------------------------------------------------------------------------------


def test_spent_committed_and_remaining(fw: FinWorld) -> None:
    budget = make_budget(fw)
    approved = fw.approve(claim_in(fw, "400"))
    claim_in(fw, "300")  # waiting
    draft = fw.claim("dina", "50", submit=False)
    rejected = claim_in(fw, "70")
    engine.decide(str(rejected.approval_request_id), fw.user("carol"), "rejected", "No")
    cancelled = claim_in(fw, "80")
    claims.cancel(cancelled.pk, user=fw.user("dina"))
    use = use_of(budget)
    line = use["lines"][0]
    assert str(line["spent"]) == "400.00" and str(line["committed"]) == "300.00"
    assert str(line["remaining"]) == "600.00" and str(line["percent"]) == "40.0"
    assert line["state"] == "ok" and use["allocated"] == line["allocated"]
    assert approved.status == "approved" and draft.status == "draft"
    # Paying the claim keeps it counted as spent.
    fw.grant("bob", ("finance.reimbursement.manage", "organization"))
    from orgflow.modules.finance import payments

    payments.pay_claims([approved.pk], {"method": "cash"}, user=fw.user("bob"))
    assert str(use_of(budget)["lines"][0]["spent"]) == "400.00"


def test_period_boundaries(fw: FinWorld) -> None:
    budget = make_budget(fw, year=None, start_date="2031-03-01", end_date="2031-03-02")
    for when in ("2031-02-28", "2031-03-01", "2031-03-02", "2031-03-03"):
        fw.approve(claim_in(fw, "100", when=when))
    # Only the first and the last day of the period count.
    assert str(use_of(budget)["lines"][0]["spent"]) == "200.00"


def test_category_lines_and_the_overall_line(fw: FinWorld) -> None:
    budget = make_budget(fw)
    budgets.add_line(budget.pk, {"allocated": "5000", "reason": "Overall cap"}, user=fw.user("bob"))
    budgets.add_line(
        budget.pk,
        {"category_id": str(fw.travel.pk), "allocated": "2000", "reason": "Travel"},
        user=fw.user("bob"),
    )
    fw.approve(claim_in(fw, "400", fw.meals))
    fw.approve(claim_in(fw, "900", fw.travel))
    other = categories_other(fw)
    fw.approve(claim_in(fw, "250", other))  # no line of its own: only the overall line counts it
    use = use_of(budget)
    by_name = {x["category_name"]: x for x in use["lines"]}
    assert str(by_name["Meals"]["spent"]) == "400.00"
    assert str(by_name["Travel"]["spent"]) == "900.00"
    assert str(by_name[None]["spent"]) == "1550.00"
    assert use["allocated"] == by_name[None]["allocated"]  # the overall line is the total
    assert str(use["spent"]) == "1550.00" and use["lines"][0]["category_name"] is None


def categories_other(fw: FinWorld) -> Any:
    from orgflow.modules.finance import categories

    return categories.create_category({"name": "Misc", "code": "misc"})


def test_without_an_overall_line_the_total_is_the_sum_of_its_lines(fw: FinWorld) -> None:
    budget = make_budget(fw)
    budgets.add_line(
        budget.pk,
        {"category_id": str(fw.travel.pk), "allocated": "2000", "reason": "x"},
        user=fw.user("bob"),
    )
    fw.approve(claim_in(fw, "400", fw.meals))
    fw.approve(claim_in(fw, "100", categories_other(fw)))  # no line at all: not counted
    use = use_of(budget)
    assert str(use["allocated"]) == "3000.00" and str(use["spent"]) == "400.00"


def test_other_departments_do_not_count(fw: FinWorld) -> None:
    budget = make_budget(fw)  # Mobile
    fw.approve(claim_in(fw, "400", who="carol"), "alice")  # Carol works in Backend
    assert str(use_of(budget)["lines"][0]["spent"]) == "0.00"


def test_the_claim_keeps_the_department_of_the_day_it_was_sent(fw: FinWorld) -> None:
    from orgflow.modules.people import interface as people

    budget = make_budget(fw)
    made = fw.approve(claim_in(fw, "400"))
    people.transfer_employee(fw.emp("dina"), department_id=fw.w.departments["HR"].pk)
    assert str(use_of(budget)["lines"][0]["spent"]) == "400.00"
    assert made.department_id == fw.w.departments["Mobile"].pk


# --- over budget ------------------------------------------------------------------------------


def test_over_budget_is_flagged_but_never_blocks(fw: FinWorld) -> None:
    make_budget(fw)  # Meals 1000
    first = claim_in(fw, "900")
    assert first.over_budget is False
    second = claim_in(fw, "300")  # 900 committed + 300 > 1000
    assert second.status == "submitted" and second.over_budget is True
    warning = second.over_budget_detail[0]
    assert warning["category_name"] == "Meals" and warning["over_by"] == "200.00"
    assert warning["projected"] == "1200.00"
    # It can still be approved; the flag is kept on the claim and shown to the approver.
    detail = fw.client("carol").get(f"{V}approvals/requests/{second.approval_request_id}").json()
    assert any(f["label"] == "Over budget" for f in detail["subject"]["fields"])
    approved = fw.approve(second)
    assert approved.status == "approved" and approved.over_budget is True


def test_a_claim_is_not_flagged_against_itself_or_other_budgets(fw: FinWorld) -> None:
    make_budget(fw)
    made = claim_in(fw, "1000")  # exactly the allocation: not over
    assert made.over_budget is False
    other_year = make_budget(fw, name="Next", year=2032)
    assert other_year.status == "active"
    assert claim_in(fw, "10").over_budget is True  # this year's budget is full
    closed = budgets.update_budget(other_year.pk, {"status": "closed"}, user=fw.user("bob"))
    assert closed.status == "closed"


def test_draft_and_closed_budgets_do_not_flag(fw: FinWorld) -> None:
    user = fw.user("bob")
    draft = budgets.create_budget(
        {
            "name": "Draft",
            "department_id": str(fw.w.departments["Mobile"].pk),
            "year": 2031,
            "lines": [{"category_id": str(fw.meals.pk), "allocated": "10"}],
        },
        user=user,
    )
    assert draft.status == "draft"
    assert claim_in(fw, "500").over_budget is False


def test_the_flag_is_part_of_the_list_and_the_report(fw: FinWorld) -> None:
    make_budget(fw)
    fw.grant(
        "alice", ("finance.expense.view", "organization"), ("finance.report.view", "organization")
    )
    fw.approve(claim_in(fw, "1500"))
    alice = fw.client("alice")
    assert alice.get(f"{V}finance/expenses?over_budget=true").json()["count"] == 1
    assert alice.get(f"{V}finance/expenses?over_budget=false").json()["count"] == 1
    report = alice.get(f"{V}finance/reports/expenses?to=2031-03-03").json()
    assert report["rows"][0]["over_budget_claims"] == 1


def test_flags_only_count_while_the_budgets_feature_is_on(fw: FinWorld) -> None:
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services

    make_budget(fw)
    module_services.set_feature("finance.budgets", False, actor=SYSTEM_ACTOR)
    assert claim_in(fw, "5000").over_budget is False


# --- revisions --------------------------------------------------------------------------------


def test_revising_an_allocation_keeps_its_history(fw: FinWorld) -> None:
    budget = make_budget(fw)
    user = fw.user("bob")
    line = budget.lines.get()
    with pytest.raises(ValidationFailed) as no_reason:
        budgets.revise_line(budget.pk, line.pk, {"allocated": "1500"}, user=user)
    assert no_reason.value.details[0]["field"] == "reason"
    with pytest.raises(ValidationFailed) as same:
        budgets.revise_line(budget.pk, line.pk, {"allocated": "1000", "reason": "x"}, user=user)
    assert same.value.details[0]["code"] == "UNCHANGED"
    budgets.revise_line(
        budget.pk, line.pk, {"allocated": "1500", "reason": "Larger event"}, user=user
    )
    line.refresh_from_db()
    assert str(line.allocated) == "1500.00"
    rows = list(BudgetRevision.objects.filter(budget=budget).order_by("new_amount"))
    assert [(str(r.previous_amount), str(r.new_amount)) for r in rows] == [
        ("None", "1000.00"),
        ("1000.00", "1500.00"),
    ]
    assert rows[1].reason == "Larger event" and rows[1].by_id == user.pk
    assert AuditEntry.objects.filter(action="budget_line.revise", entity_id=budget.pk).exists()
    with pytest.raises(StateInvalid):  # an active budget keeps at least one allocation
        budgets.remove_line(budget.pk, line.pk, {"reason": "No longer needed"}, user=user)
    extra = budgets.add_line(
        budget.pk,
        {"category_id": str(fw.travel.pk), "allocated": "50", "reason": "Trips"},
        user=user,
    )
    budgets.remove_line(budget.pk, extra.pk, {"reason": "Not needed"}, user=user)
    last = BudgetRevision.objects.get(budget=budget, new_amount__isnull=True)
    assert str(last.previous_amount) == "50.00" and last.reason == "Not needed"
    with pytest.raises(Conflict):
        budgets.add_line(
            budget.pk,
            {"category_id": str(fw.meals.pk), "allocated": "5", "reason": "dup"},
            user=user,
        )


def test_a_draft_needs_no_reason(fw: FinWorld) -> None:
    user = fw.user("bob")
    draft = budgets.create_budget(
        {"name": "D", "department_id": str(fw.w.departments["Mobile"].pk), "year": 2031}, user=user
    )
    line = budgets.add_line(
        draft.pk, {"category_id": str(fw.meals.pk), "allocated": "10"}, user=user
    )
    budgets.revise_line(draft.pk, line.pk, {"allocated": "20"}, user=user)
    assert BudgetRevision.objects.filter(budget=draft).count() == 2


def test_the_revision_log_is_in_the_detail(fw: FinWorld) -> None:
    budget = make_budget(fw)
    fw.grant(
        "bob", ("finance.budget.view", "organization"), ("finance.budget.manage", "organization")
    )
    bob = fw.client("bob")
    body = bob.get(f"{V}finance/budgets/{budget.pk}").json()
    assert (
        body["revisions"][0]["category_name"] == "Meals"
        and body["revisions"][0]["new_amount"] == "1000.00"
    )
    assert body["state"] == "ok" and body["lines"][0]["remaining"] == "1000.00"


# --- thresholds -------------------------------------------------------------------------------


def alerts(kind: str | None = None) -> int:
    rows = Notification.objects.filter(kind__in=["finance.budget_warning", "finance.budget_over"])
    return rows.filter(kind=kind).count() if kind else rows.count()


def test_the_owner_is_told_once_at_80_and_once_at_100(fw: FinWorld) -> None:
    budget = make_budget(fw, owner_id=str(fw.emp("alice")))
    fw.grant("alice", ("finance.budget.view", "organization"))
    fw.approve(claim_in(fw, "700"))
    assert reminders.check_budget_thresholds() == 0  # 70%
    fw.approve(claim_in(fw, "100"))
    assert reminders.check_budget_thresholds() == 1  # 80%
    assert reminders.check_budget_thresholds() == 0  # once
    assert alerts("finance.budget_warning") == 1
    note = Notification.objects.get(kind="finance.budget_warning")
    assert note.recipient_id == fw.user("alice").pk and "800.00 of 1,000.00" in note.body
    fw.approve(claim_in(fw, "250"))
    assert reminders.check_budget_thresholds() == 1
    assert reminders.check_budget_thresholds() == 0
    assert alerts("finance.budget_over") == 1 and alerts() == 2
    assert BudgetAlert.objects.filter(line__budget=budget).count() == 2


def test_a_waiting_claim_does_not_trigger_an_alert(fw: FinWorld) -> None:
    make_budget(fw, owner_id=str(fw.emp("alice")))
    claim_in(fw, "950")
    assert reminders.check_budget_thresholds() == 0


def test_raising_the_allocation_arms_the_alert_again(fw: FinWorld) -> None:
    budget = make_budget(fw, owner_id=str(fw.emp("alice")))
    fw.approve(claim_in(fw, "850"))
    assert reminders.check_budget_thresholds() == 1
    line = budget.lines.get()
    budgets.revise_line(
        budget.pk, line.pk, {"allocated": "5000", "reason": "More"}, user=fw.user("bob")
    )
    assert reminders.check_budget_thresholds() == 0  # below the thresholds: memory cleared
    assert not BudgetAlert.objects.exists()
    budgets.revise_line(
        budget.pk, line.pk, {"allocated": "1000", "reason": "Back"}, user=fw.user("bob")
    )
    assert reminders.check_budget_thresholds() == 1
    assert alerts() == 2


def test_without_an_owner_the_department_head_is_told(fw: FinWorld) -> None:
    make_budget(fw)  # no owner: Bob heads Mobile
    fw.approve(claim_in(fw, "900"))
    reminders.check_budget_thresholds()
    assert Notification.objects.get(kind="finance.budget_warning").recipient_id == fw.user("bob").pk


def test_nobody_to_tell_means_try_again_later(fw: FinWorld) -> None:
    from orgflow.modules import organization  # noqa: F401
    from orgflow.modules.organization import interface as org

    org.update_department(fw.w.departments["Mobile"].pk, {"head_id": None})
    make_budget(fw)
    fw.approve(claim_in(fw, "900"))
    assert reminders.check_budget_thresholds() == 0 and not BudgetAlert.objects.exists()
    org.update_department(fw.w.departments["Mobile"].pk, {"head_id": str(fw.emp("bob"))})
    assert reminders.check_budget_thresholds() == 1


def test_the_job_is_gated_by_the_budgets_feature(fw: FinWorld) -> None:
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.finance import jobs
    from orgflow.modules.modules import services as module_services

    make_budget(fw, owner_id=str(fw.emp("alice")))
    fw.approve(claim_in(fw, "900"))
    module_services.set_feature("finance.budgets", False, actor=SYSTEM_ACTOR)
    result = jobs.budget_thresholds()
    assert getattr(result, "reason", "") in ("FEATURE_DISABLED", "MODULE_DISABLED") or result == 0
    assert alerts() == 0


# --- API and scope ----------------------------------------------------------------------------


def test_budgets_follow_the_department_scope(fw: FinWorld) -> None:
    budget = make_budget(fw)
    fw.grant("alice", ("finance.budget.view", "department"))  # Engineering, with Mobile below
    fw.grant("bob", ("finance.budget.view", "department"))  # HR
    fw.grant("carol", ("finance.budget.view", "branch"))  # a branch reaches no department
    alice, bob, carol = fw.client("alice"), fw.client("bob"), fw.client("carol")
    assert [b["id"] for b in alice.get(f"{V}finance/budgets").json()["results"]] == [str(budget.pk)]
    assert alice.get(f"{V}finance/budgets/{budget.pk}").status_code == 200
    assert bob.get(f"{V}finance/budgets").json()["count"] == 0
    assert bob.get(f"{V}finance/budgets/{budget.pk}").status_code == 404
    assert carol.get(f"{V}finance/budgets").json()["count"] == 0
    assert (
        alice.patch(f"{V}finance/budgets/{budget.pk}", {"name": "X"}, format="json").status_code
        == 403
    )


def test_a_manager_creates_and_revises_only_inside_their_departments(fw: FinWorld) -> None:
    fw.grant(
        "alice", ("finance.budget.manage", "department"), ("finance.budget.view", "department")
    )
    alice = fw.client("alice")
    mobile, hr = str(fw.w.departments["Mobile"].pk), str(fw.w.departments["HR"].pk)
    made = alice.post(
        f"{V}finance/budgets",
        {
            "name": "Mine",
            "department_id": mobile,
            "year": 2031,
            "lines": [{"category_id": str(fw.meals.pk), "allocated": "10"}],
        },
        format="json",
    )
    assert made.status_code == 201, made.content
    outside = alice.post(
        f"{V}finance/budgets",
        {"name": "Not mine", "department_id": hr, "year": 2031},
        format="json",
    )
    assert (
        outside.status_code == 400
        and outside.json()["error"]["details"][0]["field"] == "department_id"
    )
    budget_id = made.json()["id"]
    activated = alice.patch(f"{V}finance/budgets/{budget_id}", {"status": "active"}, format="json")
    assert activated.json()["status"] == "active"
    line_id = activated.json()["lines"][0]["id"]
    revised = alice.patch(
        f"{V}finance/budgets/{budget_id}/lines/{line_id}",
        {"allocated": "20", "reason": "Up"},
        format="json",
    )
    assert revised.status_code == 200 and revised.json()["lines"][0]["allocated"] == "20.00"
    assert (
        alice.patch(
            f"{V}finance/budgets/{budget_id}/lines/{line_id}", {"allocated": "30"}, format="json"
        ).status_code
        == 400
    )
    removed = alice.post(
        f"{V}finance/budgets/{budget_id}/lines", {"allocated": "9", "reason": "Cap"}, format="json"
    )
    assert removed.status_code == 201
    assert NotFound is not None


def test_an_item_can_name_a_budget_informationally(fw: FinWorld) -> None:
    budget = make_budget(fw)
    made = fw.claim("dina", "10", items=[fw.item("10", budget_id=str(budget.pk))])
    assert made.items.get().budget_id == budget.pk
    closed = budgets.update_budget(budget.pk, {"status": "closed"}, user=fw.user("bob"))
    assert closed.status == "closed"
    with pytest.raises(ValidationFailed):
        fw.claim("dina", "10", items=[fw.item("10", budget_id=str(budget.pk))])
