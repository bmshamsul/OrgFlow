"""Finance: paying claims (batches, double payment, own claims, scope), advances (request,
approval, payment, repayments), netting an advance against a claim and the overdue reminders."""

import datetime as dt

import pytest
from django.db import IntegrityError, transaction

from orgflow.common.errors import PermissionDenied, StateInvalid, ValidationFailed
from orgflow.modules.approvals import services as engine
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.finance import advances, jobs, payments, reminders
from orgflow.modules.finance.models import (
    Advance,
    AdvanceRepayment,
    ExpenseClaim,
    Reimbursement,
    ReimbursementLine,
)
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from tests.fin_world import FinWorld, V, at, day
from tests.leave_world import NOW

PAY = (("finance.reimbursement.manage", "organization"),)


def kinds(user: str, fw: FinWorld) -> list[str]:
    return [n.kind for n in Notification.objects.filter(recipient=fw.user(user))]


# --- reimbursement ----------------------------------------------------------------------------


def test_approving_tells_the_payers_and_paying_tells_the_claimant(fw: FinWorld) -> None:
    fw.grant("bob", *PAY)
    made = fw.approved("dina", "500")
    # Only the claimant is told about the approval (PO 2026-12-21 22:26); the payer finds the
    # claim in the payable list.
    assert "finance.claim_to_pay" not in kinds("bob", fw)
    bob = fw.client("bob")
    payable = bob.get(f"{V}finance/reimbursements/payable").json()
    assert payable["count"] == 1 and payable["results"][0]["can_pay"] is True
    paid = bob.post(
        f"{V}finance/reimbursements",
        {
            "claim_ids": [str(made.pk)],
            "method": "mobile",
            "reference": "bKash 123",
            "note": "March",
        },
        format="json",
    )
    assert paid.status_code == 201, paid.content
    body = paid.json()
    assert body["total"] == "500.00" and body["lines"][0]["number"] == made.number
    assert body["paid_on"] == day(0) and body["method"] == "mobile"
    made.refresh_from_db()
    assert made.status == "reimbursed" and made.reimbursed_at is not None
    assert "finance.claim_paid" in kinds("dina", fw)
    assert bob.get(f"{V}finance/reimbursements/payable").json()["count"] == 0
    detail = fw.client("dina").get(f"{V}finance/expenses/me/{made.pk}").json()
    assert detail["status"] == "reimbursed" and detail["payment"]["reference"] == "bKash 123"
    assert "reimbursed" in [h["to_status"] for h in detail["history"]]
    assert {"reimbursement.pay"} <= set(AuditEntry.objects.values_list("action", flat=True))


def test_one_payment_can_cover_several_claims(fw: FinWorld) -> None:
    fw.grant("bob", *PAY)
    first = fw.approved("dina", "500")
    second = fw.approve(fw.claim("carol", "700"), "alice")
    payment = payments.pay_claims(
        [first.pk, second.pk], {"method": "bank", "paid_on": day(-1)}, user=fw.user("bob")
    )
    assert str(payment.total) == "1200.00" and payment.lines.count() == 2
    assert str(payment.paid_on) == day(-1)
    assert ExpenseClaim.objects.filter(status="reimbursed").count() == 2


def test_a_claim_is_paid_once(fw: FinWorld) -> None:
    fw.grant("bob", *PAY)
    made = fw.approved("dina", "500")
    payments.pay_claims([made.pk], {"method": "cash"}, user=fw.user("bob"))
    with pytest.raises(StateInvalid, match="already paid"):
        payments.pay_claims([made.pk], {"method": "cash"}, user=fw.user("bob"))
    assert Reimbursement.objects.count() == 1
    # The database refuses a second line for the same claim even if the check were bypassed.
    payment = Reimbursement.objects.get()
    with pytest.raises(IntegrityError), transaction.atomic():
        ReimbursementLine.objects.create(reimbursement=payment, claim=made, amount=1)
    api = fw.client("bob").post(
        f"{V}finance/reimbursements", {"claim_ids": [str(made.pk)], "method": "cash"}, format="json"
    )
    assert api.status_code == 409


def test_only_approved_claims_are_paid(fw: FinWorld) -> None:
    fw.grant("bob", *PAY)
    waiting = fw.claim("dina", "500")
    with pytest.raises(StateInvalid, match="not approved"):
        payments.pay_claims([waiting.pk], {"method": "cash"}, user=fw.user("bob"))
    assert (
        fw.client("bob")
        .post(
            f"{V}finance/reimbursements",
            {"claim_ids": [str(waiting.pk)], "method": "cash"},
            format="json",
        )
        .status_code
        == 409
    )


def test_nobody_pays_their_own_claim(fw: FinWorld) -> None:
    fw.grant("dina", *PAY)
    mine = fw.approved("dina", "500")
    with pytest.raises(PermissionDenied):
        payments.pay_claims([mine.pk], {"method": "cash"}, user=fw.user("dina"))
    payable = fw.client("dina").get(f"{V}finance/reimbursements/payable").json()
    assert payable["results"][0]["can_pay"] is False
    assert "finance.claim_to_pay" not in kinds("dina", fw)  # not told to pay their own
    other = fw.approve(fw.claim("carol", "100"), "alice")
    with pytest.raises(PermissionDenied):  # one own claim spoils the whole batch
        payments.pay_claims([other.pk, mine.pk], {"method": "cash"}, user=fw.user("dina"))
    other.refresh_from_db()
    assert other.status == "approved"


def test_payment_details_are_checked(fw: FinWorld) -> None:
    fw.grant("bob", *PAY)
    made = fw.approved("dina", "500")
    user = fw.user("bob")
    for bad in (
        {"method": "cheque"},
        {},
        {"method": "cash", "paid_on": day(1)},
        {"method": "cash", "paid_on": "yesterday"},
        {"method": "cash", "reference": "x" * 101},
    ):
        with pytest.raises(ValidationFailed):
            payments.pay_claims([made.pk], bad, user=user)
    with pytest.raises(ValidationFailed):
        payments.pay_claims([], {"method": "cash"}, user=user)
    with pytest.raises(ValidationFailed):
        payments.pay_claims([made.pk, made.pk], {"method": "cash"}, user=user)
    made.refresh_from_db()
    assert made.status == "approved"


def test_payers_reach_only_claims_in_their_scope(fw: FinWorld) -> None:
    fw.grant("bob", ("finance.reimbursement.manage", "department"))  # HR: Dina is not there
    fw.grant("alice", ("finance.reimbursement.manage", "reports"))  # Carol and Dina report to her
    made = fw.approved("dina", "500")
    bob, alice = fw.client("bob"), fw.client("alice")
    assert bob.get(f"{V}finance/reimbursements/payable").json()["count"] == 0
    denied = bob.post(
        f"{V}finance/reimbursements", {"claim_ids": [str(made.pk)], "method": "cash"}, format="json"
    )
    assert denied.status_code == 404
    assert alice.get(f"{V}finance/reimbursements/payable").json()["count"] == 1
    assert kinds("bob", fw).count("finance.claim_to_pay") == 0
    assert "finance.claim_to_pay" not in kinds("alice", fw)
    paid = alice.post(
        f"{V}finance/reimbursements", {"claim_ids": [str(made.pk)], "method": "cash"}, format="json"
    )
    assert paid.status_code == 201


def test_the_payment_history_shows_only_what_the_caller_reaches(fw: FinWorld) -> None:
    fw.grant("bob", *PAY)
    first = fw.approved("dina", "500")
    second = fw.approve(fw.claim("carol", "700"), "alice")
    payment = payments.pay_claims([first.pk, second.pk], {"method": "bank"}, user=fw.user("bob"))
    fw.grant("alice", ("finance.reimbursement.manage", "reports"))
    fw.grant("dina", ("finance.reimbursement.manage", "own"))
    alice = fw.client("alice")
    seen = alice.get(f"{V}finance/reimbursements/{payment.pk}").json()
    assert seen["partial"] is False and seen["total"] == "1200.00"
    fw.grant("fin", ("finance.reimbursement.manage", "department"))  # Finance: neither is there
    assert fw.client("fin").get(f"{V}finance/reimbursements/{payment.pk}").status_code == 404
    assert fw.client("fin").get(f"{V}finance/reimbursements").json()["count"] == 0
    # A payer who reaches only one of the two sees that line and its part of the total.
    from orgflow.modules.accounts.models import User

    only_carol = fw.user("carol")
    fw.grant("carol", ("finance.reimbursement.manage", "reports"))  # Dina reports to Carol
    part = fw.client("carol").get(f"{V}finance/reimbursements/{payment.pk}").json()
    assert part["partial"] is True and part["total"] == "500.00" and len(part["lines"]) == 1
    assert User.objects.filter(pk=only_carol.pk).exists()
    assert len(alice.get(f"{V}finance/reimbursements").json()["results"]) == 1


def test_paying_needs_the_reimbursements_feature(fw: FinWorld) -> None:
    fw.grant("bob", *PAY)
    made = fw.approved("dina", "500")
    module_services.set_feature("finance.reimbursements", False, actor=SYSTEM_ACTOR)
    with pytest.raises(Exception, match="(?i)disabled|switched off|not enabled"):
        payments.pay_claims([made.pk], {"method": "cash"}, user=fw.user("bob"))
    assert fw.client("bob").get(f"{V}finance/reimbursements/payable").status_code == 403


# --- advances: request and approval -----------------------------------------------------------


def test_an_advance_is_asked_for_approved_and_paid(fw: FinWorld) -> None:
    fw.grant(
        "bob", ("finance.advance.manage", "organization"), ("finance.advance.view", "organization")
    )
    dina = fw.client("dina")
    asked = dina.post(
        f"{V}finance/advances/me",
        {"purpose": "Trade fair", "amount": "10000", "expected_settlement_on": day(20)},
        format="json",
    )
    assert asked.status_code == 201, asked.content
    body = asked.json()
    assert body["status"] == "requested" and body["number"] == "ADV-2031-00001"
    assert body["amount"] == "10000.00" and body["outstanding"] == "0.00"
    inbox = fw.client("carol").get(f"{V}approvals/inbox").json()
    assert inbox["results"][0]["subject_type"] == "finance.advance"
    request = fw.client("carol").get(f"{V}approvals/requests/{inbox['results'][0]['id']}").json()
    labels = {f["label"]: f["value"] for f in request["subject"]["fields"]}
    assert labels["Amount"] == "10,000.00 BDT" and labels["To be settled by"] == day(20)
    engine.decide(inbox["results"][0]["id"], fw.user("carol"), "approved")
    advance = Advance.objects.get(pk=body["id"])
    assert advance.status == "approved"
    assert "finance.advance_to_pay" not in kinds("bob", fw)  # only the requester is told
    paid = fw.client("bob").post(
        f"{V}finance/advances/{advance.pk}/pay",
        {"method": "bank", "reference": "TRX 9", "paid_on": day(0)},
        format="json",
    )
    assert paid.status_code == 200, paid.content
    assert paid.json()["status"] == "paid" and paid.json()["outstanding"] == "10000.00"
    assert "finance.advance_paid" in kinds("dina", fw)
    assert paid.json()["paid_by"]["name"] and paid.json()["reference"] == "TRX 9"
    assert (
        fw.client("bob")
        .post(f"{V}finance/advances/{advance.pk}/pay", {"method": "cash"}, format="json")
        .status_code
        == 409
    )


def test_an_advance_needs_a_purpose_an_amount_and_a_date(fw: FinWorld) -> None:
    user = fw.user("dina")
    base_data = {"purpose": "P", "amount": "100", "expected_settlement_on": day(5)}
    for change in (
        {"purpose": ""},
        {"amount": "0"},
        {"amount": "-5"},
        {"amount": "1.234"},
        {"expected_settlement_on": day(-1)},
        {"expected_settlement_on": None},
    ):
        with pytest.raises(ValidationFailed):
            advances.request_advance({**base_data, **change}, user=user)
    assert advances.request_advance(base_data, user=user).number == "ADV-2031-00001"


def test_rejection_cancellation_and_applying_again(fw: FinWorld) -> None:
    first = fw.advance("dina")
    engine.decide(str(first.approval_request_id), fw.user("carol"), "rejected", "Not now")
    first.refresh_from_db()
    assert first.status == "rejected"
    dina = fw.client("dina")
    again = dina.post(
        f"{V}finance/advances/me/{first.pk}/resubmit", {"amount": "5000"}, format="json"
    )
    assert again.status_code == 201, again.content
    assert again.json()["resubmission_of"] == str(first.pk) and again.json()["amount"] == "5000.00"
    assert (
        dina.post(f"{V}finance/advances/me/{first.pk}/resubmit", {}, format="json").status_code
        == 409
    )
    waiting = Advance.objects.get(pk=again.json()["id"])
    assert dina.post(f"{V}finance/advances/me/{waiting.pk}/cancel").json()["status"] == "cancelled"
    third = fw.advance("dina")
    engine.decide(str(third.approval_request_id), fw.user("carol"), "approved")
    assert dina.post(f"{V}finance/advances/me/{third.pk}/cancel").json()["status"] == "cancelled"
    paid = fw.paid_advance("dina")
    assert dina.post(f"{V}finance/advances/me/{paid.pk}/cancel").status_code == 409


def test_nobody_pays_or_settles_their_own_advance(fw: FinWorld) -> None:
    made = fw.advance("dina")
    engine.decide(str(made.approval_request_id), fw.user("carol"), "approved")
    fw.grant("dina", ("finance.advance.manage", "own"))
    with pytest.raises(PermissionDenied):
        advances.pay_advance(made.pk, {"method": "cash"}, user=fw.user("dina"))
    paid = fw.paid_advance("carol")
    fw.grant("carol", ("finance.advance.manage", "own"))
    with pytest.raises(PermissionDenied):
        advances.record_repayment(paid.pk, {"amount": "1", "method": "cash"}, user=fw.user("carol"))
    with pytest.raises(PermissionDenied):
        advances.settle_with_claim(paid.pk, "x", user=fw.user("carol"))


# --- advances: repayments ---------------------------------------------------------------------


def test_repayments_move_the_advance_to_partly_repaid_and_settled(fw: FinWorld) -> None:
    advance = fw.paid_advance("dina", "10000")
    bob = fw.client("bob")
    first = bob.post(
        f"{V}finance/advances/{advance.pk}/repayments",
        {"amount": "4000", "method": "cash", "note": "Unspent cash"},
        format="json",
    )
    assert first.status_code == 201, first.content
    body = first.json()
    assert body["status"] == "partly_repaid" and body["outstanding"] == "6000.00"
    assert body["repaid"] == "4000.00" and body["repayments"][0]["note"] == "Unspent cash"
    too_much = bob.post(
        f"{V}finance/advances/{advance.pk}/repayments",
        {"amount": "6000.01", "method": "cash"},
        format="json",
    )
    assert (
        too_much.status_code == 400 and too_much.json()["error"]["details"][0]["code"] == "TOO_MUCH"
    )
    last = bob.post(
        f"{V}finance/advances/{advance.pk}/repayments",
        {"amount": "6000", "method": "bank", "date": day(-1)},
        format="json",
    )
    assert last.json()["status"] == "settled" and last.json()["outstanding"] == "0.00"
    advance.refresh_from_db()
    assert advance.settled_at is not None
    assert (
        bob.post(
            f"{V}finance/advances/{advance.pk}/repayments",
            {"amount": "1", "method": "cash"},
            format="json",
        ).status_code
        == 409
    )
    assert AdvanceRepayment.objects.filter(advance=advance).count() == 2
    assert "advance.repay" in set(AuditEntry.objects.values_list("action", flat=True))


def test_repayments_are_checked(fw: FinWorld) -> None:
    advance = fw.paid_advance("dina", "100")
    user = fw.user("bob")
    for bad in (
        {"amount": "0", "method": "cash"},
        {"amount": "x", "method": "cash"},
        {"amount": "10", "method": "claim"},  # only the system records that one
        {"amount": "10", "method": "cash", "date": day(2)},
        {"method": "cash"},
    ):
        with pytest.raises(ValidationFailed):
            advances.record_repayment(advance.pk, bad, user=user)
    approved_only = fw.advance("carol")
    engine.decide(str(approved_only.approval_request_id), fw.user("alice"), "approved")
    with pytest.raises(StateInvalid):
        advances.record_repayment(approved_only.pk, {"amount": "1", "method": "cash"}, user=user)


def test_advances_follow_the_scope_of_the_caller(fw: FinWorld) -> None:
    advance = fw.paid_advance("dina", "100")
    fw.grant("alice", ("finance.advance.view", "reports"), ("finance.advance.manage", "reports"))
    fw.grant(
        "fin", ("finance.advance.view", "department"), ("finance.advance.manage", "department")
    )
    assert fw.client("alice").get(f"{V}finance/advances/{advance.pk}").status_code == 200
    assert fw.client("fin").get(f"{V}finance/advances/{advance.pk}").status_code == 404
    assert (
        fw.client("fin")
        .post(
            f"{V}finance/advances/{advance.pk}/repayments",
            {"amount": "1", "method": "cash"},
            format="json",
        )
        .status_code
        == 404
    )
    assert fw.client("dina").get(f"{V}finance/advances/me/{advance.pk}").status_code == 200
    assert fw.client("carol").get(f"{V}finance/advances/me/{advance.pk}").status_code == 404
    listed = fw.client("alice").get(f"{V}finance/advances?status=paid").json()
    assert listed["count"] == 1 and listed["results"][0]["can_repay"] is True
    assert fw.client("alice").get(f"{V}finance/advances?overdue=true").json()["count"] == 0


# --- netting ----------------------------------------------------------------------------------


def test_an_advance_covers_a_claim_in_full(fw: FinWorld) -> None:
    advance = fw.paid_advance("dina", "10000")
    claim = fw.approved("dina", "400")
    bob = fw.client("bob")
    done = bob.post(
        f"{V}finance/advances/{advance.pk}/settle", {"claim_id": str(claim.pk)}, format="json"
    )
    assert done.status_code == 200, done.content
    body = done.json()
    assert body["status"] == "partly_repaid" and body["outstanding"] == "9600.00"
    assert (
        body["repayments"][0]["claim_number"] == claim.number
        and body["repayments"][0]["method"] == "claim"
    )
    claim.refresh_from_db()
    assert str(claim.netted_amount) == "400.00" and claim.status == "reimbursed"
    payment = ReimbursementLine.objects.get(claim=claim).reimbursement
    assert payment.method == "settlement" and str(payment.total) == "0.00"
    assert "finance.claim_paid" in kinds("dina", fw)
    with pytest.raises(StateInvalid):  # nothing left to pay out for it
        payments.pay_claims([claim.pk], {"method": "cash"}, user=fw.user("bob"))
    assert "expense_claim.net" in set(AuditEntry.objects.values_list("action", flat=True))


def test_an_advance_covers_part_of_a_claim(fw: FinWorld) -> None:
    advance = fw.paid_advance("dina", "300")
    claim = fw.approved("dina", "500")
    advances.settle_with_claim(advance.pk, claim.pk, user=fw.user("bob"))
    advance.refresh_from_db()
    claim.refresh_from_db()
    assert advance.status == "settled" and str(claim.netted_amount) == "300.00"
    assert claim.status == "approved"
    fw.grant("bob", *PAY)
    payment = payments.pay_claims([claim.pk], {"method": "cash"}, user=fw.user("bob"))
    assert str(payment.total) == "200.00"  # the claim's total less the advance


def test_one_claim_can_be_covered_by_two_advances(fw: FinWorld) -> None:
    first = fw.paid_advance("dina", "150")
    second = fw.paid_advance("dina", "100")
    claim = fw.approved("dina", "500")
    user = fw.user("bob")
    advances.settle_with_claim(first.pk, claim.pk, user=user)
    advances.settle_with_claim(second.pk, claim.pk, user=user)
    claim.refresh_from_db()
    assert str(claim.netted_amount) == "250.00" and claim.status == "approved"
    assert str(payments.due(claim)) == "250.00"


def test_settling_needs_the_same_person_an_approved_claim_and_an_open_advance(fw: FinWorld) -> None:
    advance = fw.paid_advance("dina", "1000")
    user = fw.user("bob")
    someone_else = fw.approve(fw.claim("carol", "100"), "alice")
    with pytest.raises(Exception, match="not found"):
        advances.settle_with_claim(advance.pk, someone_else.pk, user=user)
    waiting = fw.claim("dina", "100")
    with pytest.raises(StateInvalid):
        advances.settle_with_claim(advance.pk, waiting.pk, user=user)
    fw.approve(waiting)
    advances.settle_with_claim(advance.pk, waiting.pk, user=user)
    settled = fw.paid_advance("dina", "50")
    advances.record_repayment(settled.pk, {"amount": "50", "method": "cash"}, user=user)
    other = fw.approved("dina", "10")
    with pytest.raises(StateInvalid):
        advances.settle_with_claim(settled.pk, other.pk, user=user)
    with pytest.raises(Exception, match="not found"):
        advances.settle_with_claim(advance.pk, "not-an-id", user=user)


def test_settling_needs_the_expenses_feature(fw: FinWorld) -> None:
    advance = fw.paid_advance("dina", "1000")
    claim = fw.approved("dina", "100")
    module_services.set_feature("finance.reimbursements", False, actor=SYSTEM_ACTOR)
    module_services.set_feature("finance.budgets", False, actor=SYSTEM_ACTOR)
    module_services.set_feature("finance.expenses", False, actor=SYSTEM_ACTOR)
    with pytest.raises(StateInvalid):
        advances.settle_with_claim(advance.pk, claim.pk, user=fw.user("bob"))


# --- overdue reminders ------------------------------------------------------------------------


def overdue_count() -> int:
    return Notification.objects.filter(kind="finance.advance_overdue").count()


def test_overdue_reminders_come_weekly_and_stop_after_four(
    fw: FinWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    fw.paid_advance("dina", "1000", settle_in=5)
    at(NOW + dt.timedelta(days=5), monkeypatch)
    assert reminders.remind_overdue_advances() == 0  # due today is not late yet
    for week in range(6):
        at(NOW + dt.timedelta(days=6 + 7 * week), monkeypatch)
        sent = reminders.remind_overdue_advances()
        assert sent == (1 if week < 4 else 0), week
        assert reminders.remind_overdue_advances() == 0  # not twice in a run
        at(NOW + dt.timedelta(days=9 + 7 * week), monkeypatch)
        assert reminders.remind_overdue_advances() == 0  # a week has not passed
    assert overdue_count() == 4
    note = Notification.objects.filter(kind="finance.advance_overdue").first()
    assert note is not None and note.recipient_id == fw.user("dina").pk
    assert "1,000.00 BDT outstanding" in note.body


def test_a_settled_advance_is_not_reminded(fw: FinWorld, monkeypatch: pytest.MonkeyPatch) -> None:
    advance = fw.paid_advance("dina", "1000", settle_in=2)
    advances.record_repayment(advance.pk, {"amount": "1000", "method": "cash"}, user=fw.user("bob"))
    at(NOW + dt.timedelta(days=10), monkeypatch)
    assert reminders.remind_overdue_advances() == 0


def test_only_the_outstanding_amount_is_named_and_unpaid_advances_are_skipped(
    fw: FinWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    advance = fw.paid_advance("dina", "1000", settle_in=2)
    advances.record_repayment(advance.pk, {"amount": "400", "method": "cash"}, user=fw.user("bob"))
    approved = fw.advance("carol", settle_in=2)
    engine.decide(str(approved.approval_request_id), fw.user("alice"), "approved")
    at(NOW + dt.timedelta(days=10), monkeypatch)
    assert reminders.remind_overdue_advances() == 1  # Carol's was never paid
    assert "600.00 BDT outstanding" in Notification.objects.get(kind="finance.advance_overdue").body


def test_the_reminder_job_is_consumer_gated(fw: FinWorld, monkeypatch: pytest.MonkeyPatch) -> None:
    fw.paid_advance("dina", "1000", settle_in=2)
    at(NOW + dt.timedelta(days=10), monkeypatch)
    module_services.set_feature("finance.advances", False, actor=SYSTEM_ACTOR)
    result = jobs.remind_advances()
    assert getattr(result, "reason", "") or result == 0
    assert overdue_count() == 0
    module_services.set_feature("finance.advances", True, actor=SYSTEM_ACTOR)
    assert jobs.remind_advances() == 1
