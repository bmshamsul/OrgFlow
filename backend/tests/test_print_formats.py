"""Printable business documents (print designs D2): expense claims, cash advances, payment
vouchers, requisitions and leave applications drawn through the company print design. What the
PDF says, who may print it, the status marks, the sample preview and the amount in words."""

from collections.abc import Iterator
from decimal import Decimal
from typing import Any

import pytest

from orgflow.modules.approvals import services as engine
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.finance import payments
from orgflow.modules.modules import services as module_services
from orgflow.modules.organization.models import Branch
from orgflow.modules.people.models import Employee
from orgflow.modules.printing import interface as printing
from orgflow.modules.requisitions import services as requisitions
from tests.fin_world import FinWorld, V, day
from tests.test_pdf import strings

pytestmark = pytest.mark.django_db
MARK = b"/ca 0.160"  # the opacity of a status watermark

# --- the amount in words ---------------------------------------------------------------------


@pytest.mark.parametrize(
    ("amount", "currency", "words"),
    [
        ("0", "BDT", "Taka Zero Only"),
        ("1", "BDT", "Taka One Only"),
        ("105", "BDT", "Taka One Hundred Five Only"),
        ("21", "BDT", "Taka Twenty-One Only"),
        ("1250000.50", "BDT", "Taka Twelve Lakh Fifty Thousand and Fifty Paisa Only"),
        (
            "12345678",
            "BDT",
            "Taka One Crore Twenty-Three Lakh Forty-Five Thousand Six Hundred Seventy-Eight Only",
        ),
        ("1250000.50", "USD", "USD One Million Two Hundred Fifty Thousand and Fifty Cents Only"),
        ("-3", "BDT", "Minus Taka Three Only"),
        ("0.05", "BDT", "Taka Zero and Five Paisa Only"),
    ],
)
def test_the_amount_in_words(amount: str, currency: str, words: str) -> None:
    assert printing.blocks.amount_in_words(Decimal(amount), currency) == words


# --- helpers ---------------------------------------------------------------------------------


def text_of(response: Any) -> str:
    assert response.status_code == 200, response.content
    assert response["Content-Type"] == "application/pdf"
    assert response["Content-Disposition"].startswith("inline; filename=")
    assert response.content.startswith(b"%PDF-1.4")
    assert response["X-Frame-Options"] == "SAMEORIGIN" and "no-store" in response["Cache-Control"]
    assert "frame-ancestors 'self'" in response["Content-Security-Policy"]
    return " | ".join(strings(response.content))


def code_of(response: Any) -> str:
    return str(response.json()["error"]["code"])


@pytest.fixture
def pw(fw: FinWorld) -> Iterator[FinWorld]:
    """The finance world with Requisitions on, the head office address set on Dina's branch, and
    titles for the people who decide."""
    module_services.set_module("requisitions", True, actor=SYSTEM_ACTOR)
    for name in ("alice", "bob", "carol", "dina", "fin"):
        fw.grant(name, ("requisitions.request.create", "own"), ("leave.application.apply", "own"))
    Branch.objects.filter(pk=fw.w.employees["dina"].branch_id).update(
        address="12 Dina Street, Dhaka", phone="+880 2 777"
    )
    Employee.objects.filter(pk=fw.emp("carol")).update(job_title="Head of Mobile")
    yield fw


def kind(**extra: Any) -> Any:
    return requisitions.create_type(
        {
            "name": "Purchase",
            "category": "purchase",
            "amount_required": True,
            "fields": [{"label": "Vendor", "type": "text", "required": True}],
            **extra,
        }
    )


def requisition(pw: FinWorld, who: str = "dina", *, submit: bool = True) -> Any:
    data = {
        "requisition_type_id": str(kind().pk),
        "title": "Laptops for the team",
        "description": "Two laptops.",
        "amount": "105000",
        "values": {"vendor": "Acme Traders"},
    }
    make = requisitions.create_and_submit if submit else requisitions.create_draft
    return make(data, user=pw.user(who))


# --- expense claims --------------------------------------------------------------------------


def test_an_expense_claim_says_who_what_how_much_and_who_approved(pw: FinWorld) -> None:
    made = pw.claim("dina", "900", title="Client visit")
    engine.decide(str(made.approval_request_id), pw.user("carol"), "approved", "Looks right")
    made.refresh_from_db()
    response = pw.client("dina").get(f"{V}finance/expenses/me/{made.pk}/pdf")
    text = text_of(response)
    assert response["Content-Disposition"] == f'inline; filename="expense-claim-{made.number}.pdf"'
    for expected in (
        "EXPENSE CLAIM",
        made.number,
        "Dina",
        "E4",
        "Mobile",
        "HQ",
        "Client visit",
        "Lunch",
        "900.00",
        "Taka Nine Hundred Only",
        "Approval trail",
        "Carol",
        "Head of Mobile",
        "Approved",
        "Looks right",
        "Prepared by",
        "Checked by",
        "Approved by",
    ):
        assert expected in text, expected
    assert "12 Dina Street, Dhaka" in text and "+880 2 777" in text
    assert MARK not in response.content  # approved: no watermark
    assert "No" in text  # the receipt column: this claim has none


def test_a_claim_lists_its_receipts_by_name(pw: FinWorld) -> None:
    from orgflow.modules.finance import claims

    receipt = pw.receipt()
    made = claims.create_and_submit(
        {"title": "Visit", "items": [pw.item("900", receipt_file_id=str(receipt.pk))]},
        user=pw.user("dina"),
    )
    text = text_of(pw.client("dina").get(f"{V}finance/expenses/me/{made.pk}/pdf"))
    assert "receipt.pdf" in text and "Attachments" in text and "Yes" in text


@pytest.mark.parametrize(
    ("setup", "label"),
    [("draft", "DRAFT"), ("rejected", "DECLINED"), ("cancelled", "CANCELLED"), ("paid", "PAID")],
)
def test_a_claim_carries_the_mark_of_its_state(pw: FinWorld, setup: str, label: str) -> None:
    from orgflow.modules.finance import claims

    if setup == "draft":
        made = pw.claim("dina", "100", submit=False)
    elif setup == "rejected":
        made = pw.claim("dina", "100")
        engine.decide(str(made.approval_request_id), pw.user("carol"), "rejected", "No")
    elif setup == "cancelled":
        made = pw.claim("dina", "100")
        claims.cancel(made.pk, user=pw.user("dina"))
    else:
        made = pw.approved("dina", "100")
        pw.grant("bob", ("finance.reimbursement.manage", "organization"))
        payments.pay_claims([made.pk], {"method": "cash"}, user=pw.user("bob"))
    response = pw.client("dina").get(f"{V}finance/expenses/me/{made.pk}/pdf")
    text = text_of(response)
    assert MARK in response.content and label in text
    if setup == "draft":
        assert 'filename="expense-claim-draft-' in response["Content-Disposition"]


def test_who_may_print_a_claim(pw: FinWorld) -> None:
    made = pw.approved("dina", "500")
    owner, officer = pw.client("dina"), pw.officer("bob")
    assert owner.get(f"{V}finance/expenses/me/{made.pk}/pdf").status_code == 200
    assert officer.get(f"{V}finance/expenses/{made.pk}/pdf").status_code == 200
    # A colleague cannot print it through the owner's route (404), and without the view right the
    # scoped route is closed (403); with the right but only for themselves it is not found.
    assert pw.client("carol").get(f"{V}finance/expenses/me/{made.pk}/pdf").status_code == 404
    assert pw.client("carol").get(f"{V}finance/expenses/{made.pk}/pdf").status_code == 403
    pw.grant("fin", ("finance.expense.view", "own"))
    assert pw.client("fin").get(f"{V}finance/expenses/{made.pk}/pdf").status_code == 404
    admin = pw.lw.client("dan")  # the Administrator holds no finance right
    assert admin.get(f"{V}finance/expenses/{made.pk}/pdf").status_code == 403
    assert admin.get(f"{V}finance/expenses/me/{made.pk}/pdf").status_code == 403
    # A draft is the owner's: a viewer in scope does not find it.
    draft = pw.claim("dina", "100", submit=False)
    assert officer.get(f"{V}finance/expenses/{draft.pk}/pdf").status_code == 404
    assert owner.get(f"{V}finance/expenses/me/{draft.pk}/pdf").status_code == 200
    assert officer.get(f"{V}finance/expenses/not-an-id/pdf").status_code == 404


def test_the_module_gate_blocks_printing(pw: FinWorld) -> None:
    made = pw.approved("dina", "500")
    module_services.set_module("finance", False, actor=SYSTEM_ACTOR)
    response = pw.client("dina").get(f"{V}finance/expenses/me/{made.pk}/pdf")
    assert response.status_code == 403 and code_of(response) == "MODULE_DISABLED"


# --- cash advances ---------------------------------------------------------------------------


def test_an_advance_shows_requested_approved_and_settled_amounts(pw: FinWorld) -> None:
    from orgflow.modules.finance import advances

    made = pw.paid_advance("dina", "10000")
    advances.record_repayment(
        made.pk, {"amount": "2500", "method": "cash", "date": day(0)}, user=pw.user("bob")
    )
    response = pw.client("dina").get(f"{V}finance/advances/me/{made.pk}/pdf")
    text = text_of(response)
    for expected in (
        "CASH ADVANCE",
        made.number,
        "Dina",
        "Trade fair",
        "Amount requested",
        "10,000.00",
        "Amount approved",
        "Amount settled",
        "2,500.00",
        "Still outstanding",
        "7,500.00",
        "Taka Ten Thousand Only",
        "Carol",
        "Approved",
        "12 Dina Street, Dhaka",
    ):
        assert expected in text, expected
    assert MARK in response.content and "PAID" in text


def test_an_advance_that_was_asked_for_has_no_mark_and_a_refused_one_says_declined(
    pw: FinWorld,
) -> None:
    waiting = pw.advance("dina")
    assert MARK not in pw.client("dina").get(f"{V}finance/advances/me/{waiting.pk}/pdf").content
    refused = pw.advance("dina")
    engine.decide(str(refused.approval_request_id), pw.user("carol"), "rejected", "Not now")
    response = pw.client("dina").get(f"{V}finance/advances/me/{refused.pk}/pdf")
    assert MARK in response.content and "DECLINED" in text_of(response)


def test_who_may_print_an_advance(pw: FinWorld) -> None:
    made = pw.advance("dina")
    officer = pw.officer("bob")
    assert officer.get(f"{V}finance/advances/{made.pk}/pdf").status_code == 200
    assert pw.client("carol").get(f"{V}finance/advances/me/{made.pk}/pdf").status_code == 404
    assert pw.client("carol").get(f"{V}finance/advances/{made.pk}/pdf").status_code == 403
    assert pw.lw.client("dan").get(f"{V}finance/advances/{made.pk}/pdf").status_code == 403
    pw.grant("fin", ("finance.advance.view", "own"))
    assert pw.client("fin").get(f"{V}finance/advances/{made.pk}/pdf").status_code == 404


# --- payment vouchers ------------------------------------------------------------------------


def test_a_payment_voucher_names_the_payee_the_method_and_the_amount_in_words(
    pw: FinWorld,
) -> None:
    made = pw.approved("dina", "950")
    officer = pw.officer("bob")
    paid = payments.pay_claims(
        [made.pk], {"method": "bank", "reference": "TRX-77"}, user=pw.user("bob")
    )
    response = officer.get(f"{V}finance/reimbursements/{paid.pk}/pdf")
    text = text_of(response)
    for expected in (
        "PAYMENT VOUCHER",
        "PV-",
        "Payee",
        "Dina",
        "Bank transfer",
        "TRX-77",
        "950.00",
        "Taka Nine Hundred Fifty Only",
        made.number,
        "Prepared by",
        "12 Dina Street, Dhaka",
    ):
        assert expected in text, expected
    assert MARK in response.content and "PAID" in text
    assert f"payment-voucher-PV-{paid.paid_on:%Y%m%d}-" in response["Content-Disposition"]


def test_who_may_print_a_payment_voucher(pw: FinWorld) -> None:
    made = pw.approved("dina", "300")
    pw.officer("bob")
    paid = payments.pay_claims([made.pk], {"method": "cash"}, user=pw.user("bob"))
    path = f"{V}finance/reimbursements/{paid.pk}/pdf"
    assert pw.client("dina").get(path).status_code == 403  # the claimant holds no payment right
    assert pw.lw.client("dan").get(path).status_code == 403
    pw.grant("fin", ("finance.reimbursement.manage", "own"))
    assert pw.client("fin").get(path).status_code == 404  # none of the paid claims is theirs
    assert pw.client("bob").get(f"{V}finance/reimbursements/nope/pdf").status_code == 404


# --- requisitions ----------------------------------------------------------------------------


def test_a_requisition_shows_the_answers_the_trail_and_the_attachments(pw: FinWorld) -> None:
    made = requisition(pw)
    engine.decide(str(made.approval_request_id), pw.user("carol"), "approved", "Go ahead")
    made.refresh_from_db()
    response = pw.client("dina").get(f"{V}requisitions/me/{made.pk}/pdf")
    text = text_of(response)
    for expected in (
        "REQUISITION",
        made.number,
        "Requested by",
        "Dina",
        "Laptops for the team",
        "Vendor",
        "Acme Traders",
        "105,000.00",
        "Taka One Lakh Five Thousand Only",
        "Carol",
        "Go ahead",
        "12 Dina Street, Dhaka",
    ):
        assert expected in text, expected
    assert MARK not in response.content


@pytest.mark.parametrize(
    ("state", "label"), [("draft", "DRAFT"), ("rejected", "DECLINED"), ("cancelled", "CANCELLED")]
)
def test_a_requisition_carries_the_mark_of_its_state(pw: FinWorld, state: str, label: str) -> None:
    made = requisition(pw, submit=state != "draft")
    if state == "rejected":
        engine.decide(str(made.approval_request_id), pw.user("carol"), "rejected", "No")
    if state == "cancelled":
        requisitions.cancel(made.pk, user=pw.user("dina"))
    response = pw.client("dina").get(f"{V}requisitions/me/{made.pk}/pdf")
    assert MARK in response.content and label in text_of(response)


def test_who_may_print_a_requisition(pw: FinWorld) -> None:
    made = requisition(pw)
    pw.grant("bob", ("requisitions.request.view", "organization"))
    assert pw.client("bob").get(f"{V}requisitions/{made.pk}/pdf").status_code == 200
    assert pw.client("carol").get(f"{V}requisitions/me/{made.pk}/pdf").status_code == 404
    assert pw.client("carol").get(f"{V}requisitions/{made.pk}/pdf").status_code == 403
    assert pw.lw.client("dan").get(f"{V}requisitions/{made.pk}/pdf").status_code == 403
    pw.grant("fin", ("requisitions.request.view", "own"))
    assert pw.client("fin").get(f"{V}requisitions/{made.pk}/pdf").status_code == 404
    module_services.set_module("requisitions", False, actor=SYSTEM_ACTOR)
    blocked = pw.client("dina").get(f"{V}requisitions/me/{made.pk}/pdf")
    assert blocked.status_code == 403 and code_of(blocked) == "MODULE_DISABLED"


# --- leave applications ----------------------------------------------------------------------


def test_a_leave_application_shows_dates_days_balance_and_the_approver(pw: FinWorld) -> None:
    made = pw.lw.apply("dina", 7, 9, reason="Family event")
    engine.decide(str(made.approval_request_id), pw.user("carol"), "approved", "Enjoy")
    response = pw.client("dina").get(f"{V}leave/me/applications/{made.pk}/pdf")
    text = text_of(response)
    for expected in (
        "LEAVE APPLICATION",
        "Dina",
        "Annual",
        f"{day(7)} to {day(9)}",
        "Days",
        "Family event",
        "Balance before (2031)",
        "Balance after (2031)",
        "Carol",
        "Head of Mobile",
        "Enjoy",
        "12 Dina Street, Dhaka",
    ):
        assert expected in text, expected
    assert "18" in text and "15" in text  # 18 days a year, three of them taken
    assert MARK not in response.content


@pytest.mark.parametrize(("state", "label"), [("rejected", "DECLINED"), ("cancelled", "CANCELLED")])
def test_a_leave_application_carries_the_mark_of_its_state(
    pw: FinWorld, state: str, label: str
) -> None:
    from orgflow.modules.leave import services as leave

    made = pw.lw.apply("dina", 7)
    if state == "rejected":
        engine.decide(str(made.approval_request_id), pw.user("carol"), "rejected", "No")
    else:
        leave.cancel(made.pk, user=pw.user("dina"), as_owner=True, as_manager=False)
    response = pw.client("dina").get(f"{V}leave/me/applications/{made.pk}/pdf")
    assert MARK in response.content and label in text_of(response)


def test_who_may_print_a_leave_application(pw: FinWorld) -> None:
    made = pw.lw.apply("dina", 7)
    pw.grant("bob", ("leave.application.view", "organization"))
    assert pw.client("bob").get(f"{V}leave/applications/{made.pk}/pdf").status_code == 200
    assert pw.client("carol").get(f"{V}leave/me/applications/{made.pk}/pdf").status_code == 404
    assert pw.client("carol").get(f"{V}leave/applications/{made.pk}/pdf").status_code == 403
    assert pw.lw.client("dan").get(f"{V}leave/applications/{made.pk}/pdf").status_code == 403
    pw.grant("fin", ("leave.application.view", "own"))
    assert pw.client("fin").get(f"{V}leave/applications/{made.pk}/pdf").status_code == 404
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    blocked = pw.client("dina").get(f"{V}leave/me/applications/{made.pk}/pdf")
    assert blocked.status_code == 403 and code_of(blocked) == "MODULE_DISABLED"


# --- the design preview ----------------------------------------------------------------------


def test_the_preview_offers_and_draws_all_five_sample_documents(pw: FinWorld) -> None:
    admin = pw.lw.client("dan")
    labels = {k["key"]: k["label"] for k in admin.get(V + "printing/kinds").json()}
    expected = {
        "finance.expense_claim_pdf": "EXPENSE CLAIM",
        "finance.advance_pdf": "CASH ADVANCE",
        "finance.payment_voucher_pdf": "PAYMENT VOUCHER",
        "requisitions.requisition_pdf": "REQUISITION",
        "leave.application_pdf": "LEAVE APPLICATION",
    }
    assert set(expected) <= set(labels)
    for key, title in expected.items():
        response = admin.post(V + "printing/preview", {"kind": key}, format="json")
        text = text_of(response)
        assert title in text and "Sample Employee" in text, key
        assert "Prepared by" in text and "Approved by" in text, key


def test_the_status_watermark_label_declined_is_known() -> None:
    assert "DECLINED" in printing.STATUS_LABELS
