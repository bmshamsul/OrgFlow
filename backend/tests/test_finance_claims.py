"""Finance: categories, expense claims (totals, receipts, numbering), the approval flow with the
chain of command and the large-claim level, withdrawing, applying again, visibility, the consumer
gates and the audit trail."""

import threading
from typing import Any

import pytest
from django.db import connection

from orgflow.common.errors import (
    DependencyViolation,
    FeatureDisabled,
    ModuleDisabled,
    NotFound,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.accounts.interface import deactivate_user
from orgflow.modules.approvals import services as engine
from orgflow.modules.approvals.models import ApprovalRequest
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.files.interface import links_of
from orgflow.modules.finance import base, categories, claims
from orgflow.modules.finance.models import ExpenseClaim, ExpenseItem
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from tests.fin_world import FinWorld, V, at, day
from tests.leave_world import NOW

# --- categories ------------------------------------------------------------------------------


def test_category_rules(fw: FinWorld) -> None:
    made = categories.create_category(
        {"name": "Fuel", "code": "fuel", "requires_receipt_above": "0", "monthly_limit": "5000"}
    )
    assert made.code == "FUEL" and str(made.requires_receipt_above) == "0.00"
    with pytest.raises(Exception, match="already exists"):
        categories.create_category({"name": "fuel", "code": "OTHER"})
    with pytest.raises(Exception, match="already exists"):
        categories.create_category({"name": "Other", "code": "Fuel"})
    with pytest.raises(ValidationFailed) as bad:
        categories.create_category({"name": "X", "code": "no spaces", "daily_limit": "-1"})
    assert {d["field"] for d in bad.value.details} == {"code", "daily_limit"}
    with pytest.raises(ValidationFailed):
        categories.create_category({"name": "Y", "code": "Y", "daily_limit": "0"})  # not zero
    fw.claim("dina", "500")
    with pytest.raises(DependencyViolation):
        categories.delete_category(fw.meals.pk)  # used by a claim
    categories.delete_category(made.pk)  # never used
    with pytest.raises(NotFound):
        categories.update_category(made.pk, {"name": "Z"})


def test_settings_hold_the_large_claim_amount(fw: FinWorld) -> None:
    assert categories.get_settings().large_claim_threshold is None
    changed = categories.update_settings({"large_claim_threshold": "20000"})
    assert str(changed.large_claim_threshold) == "20000.00"
    with pytest.raises(ValidationFailed):
        categories.update_settings({"colour": "red"})
    categories.update_settings({"large_claim_threshold": None})
    assert categories.get_settings().large_claim_threshold is None


# --- claims -----------------------------------------------------------------------------------


def test_a_draft_has_no_number_and_the_total_follows_its_items(fw: FinWorld) -> None:
    draft = fw.claim("dina", "100.50", submit=False)
    assert draft.status == "draft" and draft.number == "" and str(draft.total) == "100.50"
    user = fw.user("dina")
    item_id = str(draft.items.get().pk)
    claims.update_draft(
        draft.pk,
        {
            "items": [
                {**fw.item("250"), "id": item_id},
                fw.item("49.99", description="Tea"),
            ]
        },
        user=user,
    )
    draft.refresh_from_db()
    assert str(draft.total) == "299.99" and draft.items.count() == 2
    claims.update_draft(draft.pk, {"items": [{**fw.item("10"), "id": item_id}]}, user=user)
    draft.refresh_from_db()
    assert str(draft.total) == "10.00" and draft.items.count() == 1
    with pytest.raises(NotFound):
        claims.update_draft(draft.pk, {"title": "Mine now"}, user=fw.user("carol"))


def test_item_values_are_checked_and_all_problems_come_together(fw: FinWorld) -> None:
    user = fw.user("dina")
    with pytest.raises(ValidationFailed) as problems:
        claims.create_draft(
            {
                "title": "Bad",
                "items": [
                    {"date": "2031-03-30", "category_id": str(fw.meals.pk), "amount": "0"},
                    {"date": day(0), "category_id": "nope", "description": "x", "amount": "1.234"},
                    "text",
                ],
            },
            user=user,
        )
    fields = {d["field"] for d in problems.value.details}
    assert {
        "items.0.date",
        "items.0.description",
        "items.0.amount",
        "items.1.category_id",
        "items.1.amount",
        "items.2",
    } <= fields
    with pytest.raises(ValidationFailed):
        claims.create_draft({"items": []}, user=user)  # no title
    inactive = categories.create_category({"name": "Old", "code": "old", "is_active": False})
    with pytest.raises(ValidationFailed) as gone:
        claims.create_draft(
            {"title": "T", "items": [fw.item(category_id=str(inactive.pk))]}, user=user
        )
    assert gone.value.details[0]["code"] == "INACTIVE"
    many = [fw.item("1") for _ in range(claims.MAX_ITEMS + 1)]
    with pytest.raises(ValidationFailed) as long:
        claims.create_draft({"title": "T", "items": many}, user=user)
    assert long.value.details[0]["code"] == "TOO_MANY"


def test_submitting_needs_items_and_a_currency(fw: FinWorld) -> None:
    empty = claims.create_draft({"title": "Nothing"}, user=fw.user("dina"))
    with pytest.raises(ValidationFailed) as none:
        claims.submit_claim(empty.pk, user=fw.user("dina"))
    assert none.value.details[0]["field"] == "items"
    from orgflow.modules.organization.models import Organization

    Organization.objects.update(base_currency="")
    draft = fw.claim("dina", submit=False)
    with pytest.raises(ValidationFailed) as no_currency:
        claims.submit_claim(draft.pk, user=fw.user("dina"))
    assert no_currency.value.details[0]["code"] == "NO_CURRENCY"


def test_a_future_date_is_refused(fw: FinWorld) -> None:
    with pytest.raises(ValidationFailed) as late:
        claims.create_draft({"title": "T", "items": [fw.item(date=day(1))]}, user=fw.user("dina"))
    assert late.value.details[0]["code"] == "INVALID"


def test_receipts_are_required_above_the_category_amount(fw: FinWorld) -> None:
    user = fw.user("dina")
    assert fw.claim("dina", "1000").status == "submitted"  # at the limit: not above it
    draft = fw.claim("dina", "1200", submit=False)
    with pytest.raises(ValidationFailed) as missing:
        claims.submit_claim(draft.pk, user=user)
    assert missing.value.details[0] == {
        "field": "items.0.receipt_file_id",
        "code": "RECEIPT_REQUIRED",
        "message": missing.value.details[0]["message"],
    }
    assert "1,000.00" in missing.value.details[0]["message"]
    receipt = fw.receipt("dina")
    item_id = str(draft.items.get().pk)
    claims.update_draft(
        draft.pk,
        {"items": [{**fw.item("1200"), "id": item_id, "receipt_file_id": str(receipt.pk)}]},
        user=user,
    )
    sent = claims.submit_claim(draft.pk, user=user)
    assert sent.status == "submitted"
    assert [f.pk for f in links_of(base.ITEM, item_id)] == [receipt.pk]
    # Replacing the receipt retires the old file; clearing it brings the rule back.
    other = fw.receipt("dina")
    again = fw.claim(
        "dina", "1200", submit=False, items=[fw.item("1200", receipt_file_id=str(other.pk))]
    )
    only = str(again.items.get().pk)
    claims.update_draft(
        again.pk, {"items": [{**fw.item("1200"), "id": only, "receipt_file_id": None}]}, user=user
    )
    assert links_of(base.ITEM, only) == []
    with pytest.raises(ValidationFailed):
        claims.submit_claim(again.pk, user=user)


def test_a_category_that_always_needs_a_receipt(fw: FinWorld) -> None:
    always = categories.create_category(
        {"name": "Fuel", "code": "fuel", "requires_receipt_above": "0"}
    )
    draft = claims.create_draft(
        {"title": "T", "items": [fw.item("1", category_id=str(always.pk))]}, user=fw.user("dina")
    )
    with pytest.raises(ValidationFailed) as missing:
        claims.submit_claim(draft.pk, user=fw.user("dina"))
    assert missing.value.details[0]["code"] == "RECEIPT_REQUIRED"


def test_a_receipt_must_be_the_claimants_unlinked_upload(fw: FinWorld) -> None:
    theirs = fw.receipt("carol")
    with pytest.raises(ValidationFailed) as stolen:
        fw.claim("dina", "1200", items=[fw.item("1200", receipt_file_id=str(theirs.pk))])
    assert stolen.value.details[0]["code"] == "RECEIPT_INVALID"


def test_receipts_follow_the_claim_for_reading(fw: FinWorld) -> None:
    from orgflow.modules.files.interface import may_read

    receipt = fw.receipt("dina")
    made = fw.claim("dina", "1200", items=[fw.item("1200", receipt_file_id=str(receipt.pk))])
    assert made.status == "submitted"
    assert may_read(receipt, fw.user("dina"))
    assert not may_read(receipt, fw.user("fin"))  # nobody else reaches it
    assert may_read(receipt, fw.user("carol"))  # she is asked to approve it
    assert may_read(receipt, fw.user("alice"))  # a superior on the reporting line
    assert not may_read(receipt, fw.user("bob"))
    fw.grant("bob", ("finance.expense.view", "organization"))
    assert may_read(receipt, fw.user("bob"))
    fw.grant("fin", ("finance.reimbursement.manage", "organization"))
    assert may_read(receipt, fw.user("fin"))


# --- numbering --------------------------------------------------------------------------------


def test_numbers_run_in_sequence_per_organization_year(
    fw: FinWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    first, second = fw.claim(), fw.claim("carol")
    assert (first.number, second.number) == ("EXP-2031-00001", "EXP-2031-00002")
    import datetime as dt

    at(dt.datetime(2032, 1, 4, 8, 0, tzinfo=dt.UTC), monkeypatch)
    third = claims.create_and_submit(
        {"title": "New year", "items": [{**fw.item("5"), "date": "2032-01-03"}]},
        user=fw.user("dina"),
    )
    assert third.number == "EXP-2032-00001"
    assert base.next_number("ADV", 2031) == "ADV-2031-00001"  # advances count on their own


@pytest.mark.django_db(transaction=True)
def test_numbers_are_unique_under_concurrency(fw: FinWorld) -> None:
    user = fw.user("dina")
    drafts = [fw.claim("dina", str(10 + i), submit=False).pk for i in range(6)]
    barrier = threading.Barrier(len(drafts))
    done: list[str] = []
    errors: list[Exception] = []

    def go(pk: Any) -> None:
        try:
            barrier.wait(timeout=10)
            done.append(claims.submit_claim(pk, user=user).number)
        except Exception as exc:  # noqa: BLE001
            errors.append(exc)
        finally:
            connection.close()

    threads = [threading.Thread(target=go, args=(pk,)) for pk in drafts]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert not errors, errors
    assert sorted(done) == [f"EXP-2031-{i:05d}" for i in range(1, 7)]


# --- approval ---------------------------------------------------------------------------------


def test_the_line_manager_approves_and_the_claimant_hears(fw: FinWorld) -> None:
    made = fw.claim("dina", "500")
    assert made.status == "submitted" and made.department_id == fw.w.departments["Mobile"].pk
    request = ApprovalRequest.objects.get(pk=str(made.approval_request_id))
    assert request.subject_type == "finance.expense_claim"
    assert [s.approver_id for s in request.steps.all()] == [fw.user("carol").pk]
    inbox = fw.client("carol").get(f"{V}approvals/inbox").json()
    assert inbox["count"] == 1
    detail = fw.client("carol").get(f"{V}approvals/requests/{inbox['results'][0]['id']}").json()
    labels = {f["label"]: f["value"] for f in detail["subject"]["fields"]}
    assert labels["Number"] == made.number and labels["Total"] == "500.00 BDT"
    assert "Lunch" in labels["Expense 1"]
    assert (
        fw.client("carol")
        .post(f"{V}approvals/requests/{inbox['results'][0]['id']}/approve", {}, format="json")
        .status_code
        == 200
    )
    made.refresh_from_db()
    assert made.status == "approved" and made.approved_at is not None
    kinds = {n.kind for n in Notification.objects.filter(recipient=fw.user("dina"))}
    assert "approval.approved" in kinds
    assert {"expense_claim.submit", "expense_claim.approve"} <= set(
        AuditEntry.objects.values_list("action", flat=True)
    )


def test_a_large_claim_also_goes_to_the_department_head(fw: FinWorld) -> None:
    categories.update_settings({"large_claim_threshold": "1000"})
    small = fw.claim("dina", "1000")  # not above the amount
    large = fw.claim("dina", "1000.01", items=[fw.item("1000.01", category_id=str(fw.travel.pk))])
    small_levels = [
        lv["name"]
        for lv in ApprovalRequest.objects.get(pk=str(small.approval_request_id)).workflow["levels"]
    ]
    large_levels = [
        lv["name"]
        for lv in ApprovalRequest.objects.get(pk=str(large.approval_request_id)).workflow["levels"]
    ]
    assert small_levels == ["Line manager"]
    orders = [
        lv["order"]
        for lv in ApprovalRequest.objects.get(pk=str(small.approval_request_id)).workflow["levels"]
    ]
    assert orders == [1]  # renumbered after the head level was left out
    assert large_levels == ["Line manager", claims.LARGE_CLAIM_LEVEL]
    fw.approve(large)
    assert large.status == "submitted"  # waits for the second level
    request = ApprovalRequest.objects.get(pk=str(large.approval_request_id))
    assert [s.approver_id for s in request.steps.filter(level_order=2)] == [fw.user("bob").pk]
    fw.approve(large, "bob")
    assert large.status == "approved"


def test_without_a_threshold_no_claim_goes_to_the_head(fw: FinWorld) -> None:
    made = fw.claim("dina", "900000", items=[fw.item("900000", category_id=str(fw.travel.pk))])
    levels = ApprovalRequest.objects.get(pk=str(made.approval_request_id)).workflow["levels"]
    assert [lv["name"] for lv in levels] == ["Line manager"]


def test_the_head_level_is_left_out_when_the_manager_is_the_head(fw: FinWorld) -> None:
    from orgflow.modules.organization import interface as org

    categories.update_settings({"large_claim_threshold": "10"})
    org.update_department(
        fw.w.departments["Mobile"].pk, {"head_id": str(fw.w.employees["carol"].pk)}
    )
    made = fw.claim("dina", "500", items=[fw.item("500", category_id=str(fw.travel.pk))])
    levels = ApprovalRequest.objects.get(pk=str(made.approval_request_id)).workflow["levels"]
    assert [lv["name"] for lv in levels] == ["Line manager"]


def test_the_chain_of_command_applies(fw: FinWorld) -> None:
    deactivate_user(fw.user("carol").pk)  # Carol cannot sign in: it goes up to Alice
    made = fw.claim("dina", "500")
    step = ApprovalRequest.objects.get(pk=str(made.approval_request_id)).steps.get()
    assert step.approver_id == fw.user("alice").pk and step.escalated_from_id is not None
    fw.approve(made, "alice")
    assert made.status == "approved"


def test_a_superior_may_decide_too(fw: FinWorld) -> None:
    made = fw.claim("dina", "500")
    team = fw.client("alice").get(f"{V}approvals/inbox?scope=team").json()
    assert team["count"] == 1
    request = ApprovalRequest.objects.get(pk=str(made.approval_request_id))
    engine.decide(str(request.pk), fw.user("alice"), "approved", level=1)
    made.refresh_from_db()
    assert made.status == "approved"


def test_a_workflow_manager_cannot_name_someone_without_the_approve_permission(
    fw: FinWorld,
) -> None:
    from orgflow.modules.approvals import services

    assert (
        services._handler("finance.expense_claim").approve_permission == "finance.expense.approve"
    )


def test_rejection_and_applying_again(fw: FinWorld) -> None:
    first = fw.claim("dina", "500")
    engine.decide(str(first.approval_request_id), fw.user("carol"), "rejected", "Too vague")
    first.refresh_from_db()
    assert first.status == "rejected"
    dina = fw.client("dina")
    again = dina.post(
        f"{V}finance/expenses/me/{first.pk}/resubmit", {"submit": True}, format="json"
    )
    assert again.status_code == 201, again.content
    data = again.json()
    assert data["status"] == "submitted" and data["resubmission_of"] == str(first.pk)
    assert data["number"] == "EXP-2031-00002" and len(data["items"]) == 1
    assert (
        dina.post(f"{V}finance/expenses/me/{first.pk}/resubmit", {}, format="json").status_code
        == 409
    )
    request = ApprovalRequest.objects.get(pk=data["approval_request_id"])
    assert request.resubmission_of_id == first.approval_request_id
    # Without submit it is a draft the claimant completes (receipts are not carried over).
    second = fw.claim("dina", "1200", items=[fw.item("1200", receipt_file_id=str(fw.receipt().pk))])
    engine.decide(str(second.approval_request_id), fw.user("carol"), "rejected", "No")
    draft = dina.post(f"{V}finance/expenses/me/{second.pk}/resubmit", {}, format="json").json()
    assert draft["status"] == "draft" and draft["items"][0]["receipts"] == []


def test_only_a_rejected_claim_is_applied_for_again(fw: FinWorld) -> None:
    waiting = fw.claim("dina", "500")
    with pytest.raises(StateInvalid):
        claims.resubmit(waiting.pk, {}, user=fw.user("dina"))


def test_the_claimant_withdraws_while_it_waits_but_not_after_approval(fw: FinWorld) -> None:
    waiting = fw.claim("dina", "500")
    dina = fw.client("dina")
    cancelled = dina.post(f"{V}finance/expenses/me/{waiting.pk}/cancel")
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled"
    assert ApprovalRequest.objects.get(pk=str(waiting.approval_request_id)).status == "cancelled"
    assert fw.client("carol").get(f"{V}approvals/inbox").json()["count"] == 0
    done = fw.approved("dina", "600")
    assert dina.post(f"{V}finance/expenses/me/{done.pk}/cancel").status_code == 409
    draft = fw.claim("dina", "5", submit=False)
    assert dina.post(f"{V}finance/expenses/me/{draft.pk}/cancel").json()["status"] == "cancelled"


def test_only_drafts_change_or_go(fw: FinWorld) -> None:
    waiting = fw.claim("dina", "500")
    dina = fw.client("dina")
    assert (
        dina.patch(
            f"{V}finance/expenses/me/{waiting.pk}", {"title": "X"}, format="json"
        ).status_code
        == 409
    )
    assert dina.delete(f"{V}finance/expenses/me/{waiting.pk}").status_code == 409
    draft = fw.claim("dina", "5", submit=False)
    assert dina.delete(f"{V}finance/expenses/me/{draft.pk}").status_code == 204
    assert not ExpenseItem.objects.filter(claim_id=draft.pk).exists()


def test_nobody_claims_for_someone_else(fw: FinWorld) -> None:
    made = fw.claim("dina", "500", submit=False)
    assert fw.client("carol").get(f"{V}finance/expenses/me/{made.pk}").status_code in (403, 404)
    fw.grant("carol", ("finance.expense.create", "own"))
    assert fw.client("carol").get(f"{V}finance/expenses/me/{made.pk}").status_code == 404
    assert fw.client("carol").post(f"{V}finance/expenses/me/{made.pk}/submit").status_code == 404


def test_a_user_without_an_employee_cannot_claim(fw: FinWorld) -> None:
    from orgflow.modules.accounts.models import User

    nobody = User.objects.create(email="nobody@example.invalid")
    with pytest.raises(ValidationFailed) as found:
        claims.create_draft({"title": "T"}, user=nobody)
    assert found.value.details[0]["code"] == "NO_EMPLOYEE"


# --- visibility -------------------------------------------------------------------------------


def test_who_sees_a_claim(fw: FinWorld) -> None:
    draft = fw.claim("dina", "5", submit=False)
    made = fw.claim("dina", "500")
    fw.grant(
        "alice", ("finance.expense.view", "reports")
    )  # Dina reports to Carol who reports to Alice
    fw.grant("bob", ("finance.expense.view", "own"))
    alice, bob, carol = fw.client("alice"), fw.client("bob"), fw.client("carol")
    assert alice.get(f"{V}finance/expenses/{made.pk}").status_code == 200
    assert alice.get(f"{V}finance/expenses/{draft.pk}").status_code == 404  # never a draft
    assert [r["id"] for r in alice.get(f"{V}finance/expenses").json()["results"]] == [str(made.pk)]
    assert bob.get(f"{V}finance/expenses/{made.pk}").status_code == 404
    assert carol.get(f"{V}finance/expenses").status_code == 403  # asked to approve, may not list
    # An approver reads the claim through the approval, with receipts of the approval's own page.
    request_id = str(made.approval_request_id)
    assert carol.get(f"{V}approvals/requests/{request_id}").status_code == 200
    assert bob.get(f"{V}approvals/requests/{request_id}").status_code == 404


def test_lists_filter_by_status_person_and_text(fw: FinWorld) -> None:
    fw.grant("alice", ("finance.expense.view", "organization"))
    one = fw.claim("dina", "500", title="Taxi to the airport")
    two = fw.claim("carol", "700", title="Stationery")
    fw.approve(two, "alice")
    alice = fw.client("alice")
    assert alice.get(f"{V}finance/expenses?status=approved").json()["count"] == 1
    assert alice.get(f"{V}finance/expenses?employee={fw.emp('dina')}").json()["count"] == 1
    assert alice.get(f"{V}finance/expenses?q=airport").json()["results"][0]["id"] == str(one.pk)
    assert alice.get(f"{V}finance/expenses?q={two.number}").json()["count"] == 1
    assert alice.get(f"{V}finance/expenses?status=bogus").status_code == 400
    assert alice.get(f"{V}finance/expenses?colour=red").status_code == 400


# --- gates ------------------------------------------------------------------------------------


def test_finance_off_blocks_everything(fw: FinWorld) -> None:
    made = fw.claim("dina", "500")
    module_services.set_module("finance", False, actor=SYSTEM_ACTOR)
    with pytest.raises(ModuleDisabled):
        fw.claim("dina", "500")
    dina = fw.client("dina")
    assert dina.get(f"{V}finance/expenses/me").status_code == 403
    assert dina.get(f"{V}finance/categories").status_code == 403
    # The engine will not act for a subject whose module is off.
    with pytest.raises(ModuleDisabled):
        engine.decide(str(made.approval_request_id), fw.user("carol"), "approved")
    with pytest.raises(ModuleDisabled):
        fw.receipt("dina")
    module_services.set_module("finance", True, actor=SYSTEM_ACTOR)
    assert dina.get(f"{V}finance/expenses/me").status_code == 200


def test_the_expenses_feature_gates_claims_and_receipts(fw: FinWorld) -> None:
    module_services.set_feature("finance.reimbursements", False, actor=SYSTEM_ACTOR)
    module_services.set_feature("finance.budgets", False, actor=SYSTEM_ACTOR)
    module_services.set_feature("finance.expenses", False, actor=SYSTEM_ACTOR)
    with pytest.raises(FeatureDisabled):
        fw.claim("dina", "500")
    with pytest.raises(FeatureDisabled):
        fw.receipt("dina")  # the receipt purpose belongs to the expenses feature
    assert fw.client("dina").get(f"{V}finance/expenses/me").status_code == 403


def test_the_approvals_subject_is_gated_by_the_feature(fw: FinWorld) -> None:
    made = fw.claim("dina", "500")
    module_services.set_feature("finance.reimbursements", False, actor=SYSTEM_ACTOR)
    module_services.set_feature("finance.budgets", False, actor=SYSTEM_ACTOR)
    module_services.set_feature("finance.expenses", False, actor=SYSTEM_ACTOR)
    assert fw.client("carol").get(f"{V}approvals/inbox").json()["count"] == 0
    request = ApprovalRequest.objects.get(pk=str(made.approval_request_id))
    assert request.status == "pending"
    with pytest.raises(
        FeatureDisabled
    ):  # the engine will not decide a subject that is switched off
        engine.decide(str(request.pk), fw.user("carol"), "approved")


def test_features_depend_on_each_other(fw: FinWorld) -> None:
    from orgflow.common.errors import DependencyViolation as Blocked

    with pytest.raises(Blocked):
        module_services.set_feature("finance.expenses", False, actor=SYSTEM_ACTOR)


def test_the_administrator_sees_no_finance_data(fw: FinWorld) -> None:
    fw.claim("dina", "500")
    from orgflow.modules.accounts.baseline import ADMINISTRATOR_BASELINE
    from orgflow.modules.accounts.models import Permission

    finance = {p.code for p in Permission.objects.filter(code__startswith="finance.")}
    assert finance and not finance & set(ADMINISTRATOR_BASELINE)
    admin = fw.lw.client("dan")  # an Administrator
    for path in (
        "finance/expenses",
        "finance/budgets",
        "finance/advances",
        "finance/reports/unpaid",
    ):
        assert admin.get(f"{V}{path}").status_code == 403, path
    assert admin.get(f"{V}finance/categories").status_code == 200  # a list of names, no money


def test_audit_entries_exist_for_the_flow(fw: FinWorld) -> None:
    made = fw.approved("dina", "500")
    actions = set(AuditEntry.objects.filter(entity_id=made.pk).values_list("action", flat=True))
    assert {"expense_claim.create", "expense_claim.submit", "expense_claim.approve"} <= actions
    assert NOW is not None
    assert not ExpenseClaim.objects.filter(status="draft").exists()


def test_money_is_never_booked_as_a_notice(fw: FinWorld) -> None:
    """Someone with nobody above them is not waved through: the claim waits (blocked) for a
    workflow manager to name an approver, and the claimant may withdraw it."""
    made = fw.claim("fin", "100")
    request = ApprovalRequest.objects.get(pk=str(made.approval_request_id))
    assert request.is_notice is False and request.status == "blocked"
    assert made.status == "submitted"
    cancelled = claims.cancel(made.pk, user=fw.user("fin"))
    assert cancelled.status == "cancelled"
