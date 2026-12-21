"""Invoices: issue, immutability, void, payments and their status (SAL-06..09)."""

import datetime as dt
from decimal import Decimal as D
from typing import Any

import pytest
from django.db import IntegrityError, connection, transaction

from orgflow.common import clock
from orgflow.common.errors import NotFound, StateInvalid, ValidationFailed
from orgflow.modules.sales import invoices
from orgflow.modules.sales.models import Invoice, InvoiceLine, InvoicePayment
from tests.sales_world import SalesWorld, day, effective, fetch_invoice

pytestmark = pytest.mark.django_db
ALL = (
    ("sales.invoice.issue", "own"),
    ("sales.invoice.void", "own"),
    ("sales.payment.record", "own"),
)


def pay(sw: SalesWorld, inv: Invoice, amount: str, **extra: str) -> InvoicePayment:
    data = {"amount": amount, "method": "bank", **extra}
    return invoices.record_payment(inv.pk, data, user=sw.user("dina"))


def fresh(inv: Invoice) -> Invoice:
    return Invoice.objects.get(pk=inv.pk)


@pytest.fixture
def issued(sw: SalesWorld) -> Invoice:
    sw.exec()
    sw.grant("dina", *ALL)
    made: Invoice = sw.issued()  # 2 x 1000 + VAT 15% = 2300.00, terms 30 days
    return made


def test_issue_gives_number_dates_and_status(issued: Invoice) -> None:
    assert issued.number == "INV-2031-00001" and issued.status == "issued"
    assert issued.issue_date == dt.date(2031, 3, 3) and issued.due_date == dt.date(2031, 4, 2)
    assert issued.total == D("2300.00") and issued.paid_total == 0


def test_payment_terms_come_from_the_customer_and_can_be_changed_on_the_draft(
    sw: SalesWorld,
) -> None:
    sw.exec()
    sw.grant("dina", *ALL)
    made = sw.draft(payment_terms_days=10)
    assert invoices.issue(made.pk, user=sw.user("dina")).due_date == dt.date(2031, 3, 13)


def test_a_draft_can_be_edited_and_deleted_only_while_a_draft(sw: SalesWorld) -> None:
    sw.exec()
    sw.grant("dina", *ALL)
    made = sw.draft()
    changed = invoices.update_invoice(
        made.pk,
        {"notes": "Hello", "lines": [{"item_id": str(sw.laptop.pk), "quantity": "2"}]},
        user=sw.user("dina"),
    )
    assert changed.total == D("120000.00") and changed.notes == "Hello"
    invoices.issue(made.pk, user=sw.user("dina"))
    with pytest.raises(StateInvalid):
        invoices.update_invoice(made.pk, {"notes": "Again"}, user=sw.user("dina"))
    with pytest.raises(StateInvalid):
        invoices.delete_draft(made.pk, user=sw.user("dina"))


def test_an_invoice_needs_a_total_above_zero(sw: SalesWorld) -> None:
    sw.exec()
    sw.grant("dina", *ALL)
    free = sw.draft(lines=[{"description": "Gift", "quantity": "1", "unit_price": "0"}])
    with pytest.raises(ValidationFailed):
        invoices.issue(free.pk, user=sw.user("dina"))


# --- immutability (BR-81), also in the database ------------------------------------------------


def test_the_database_refuses_changes_to_an_issued_invoice(issued: Invoice) -> None:
    for change in (
        {"total": D("1.00")},
        {"notes": "x"},
        {"number": "INV-X"},
        {"due_date": dt.date(2032, 1, 1)},
    ):
        with pytest.raises(IntegrityError), transaction.atomic():
            Invoice.objects.filter(pk=issued.pk).update(**change)
    with pytest.raises(IntegrityError), transaction.atomic():
        Invoice.objects.filter(pk=issued.pk).delete()
    with pytest.raises(IntegrityError), transaction.atomic():
        Invoice.objects.filter(pk=issued.pk).update(status="draft")
    line = InvoiceLine.objects.get(invoice=issued)
    with pytest.raises(IntegrityError), transaction.atomic():
        InvoiceLine.objects.filter(pk=line.pk).update(quantity=D("9"))
    with pytest.raises(IntegrityError), transaction.atomic():
        InvoiceLine.objects.filter(pk=line.pk).delete()
    with pytest.raises(IntegrityError), transaction.atomic():
        InvoiceLine.objects.create(
            invoice=issued, position=2, description="x", quantity=1, unit_price=1
        )
    # Only the payment state may change.
    Invoice.objects.filter(pk=issued.pk).update(paid_total=D("0.00"), status="issued")
    assert fresh(issued).number == "INV-2031-00001"


def test_a_void_invoice_cannot_come_back(issued: Invoice, sw: SalesWorld) -> None:
    invoices.void(issued.pk, {"reason": "Mistake"}, user=sw.user("dina"))
    with pytest.raises(IntegrityError), transaction.atomic():
        Invoice.objects.filter(pk=issued.pk).update(status="issued")


def test_payments_are_append_only_for_the_runtime_role(
    issued: Invoice, sw: SalesWorld, settings: Any
) -> None:
    made = pay(sw, issued, "100")
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_user")
        role = cursor.fetchone()[0]
    # The test connection may be the owner role; the rule is the REVOKE of migration 0002.
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT has_table_privilege(%s, 'sales_invoicepayment', 'UPDATE'), "
            "has_table_privilege(%s, 'sales_invoicepayment', 'DELETE')",
            [settings.ORGFLOW_DB_APP_ROLE, settings.ORGFLOW_DB_APP_ROLE],
        )
        can_update, can_delete = cursor.fetchone()
    assert (can_update, can_delete) == (False, False), role
    assert made.amount == D("100.00")


# --- void -------------------------------------------------------------------------------------


def test_void_needs_a_reason_and_keeps_the_number(issued: Invoice, sw: SalesWorld) -> None:
    with pytest.raises(ValidationFailed):
        invoices.void(issued.pk, {}, user=sw.user("dina"))
    voided = invoices.void(issued.pk, {"reason": "Wrong amount"}, user=sw.user("dina"))
    assert voided.status == "void" and voided.number == "INV-2031-00001"
    assert voided.void_reason == "Wrong amount" and voided.voided_by_id == sw.user("dina").pk
    with pytest.raises(StateInvalid):
        invoices.void(issued.pk, {"reason": "Again"}, user=sw.user("dina"))
    with pytest.raises(StateInvalid):
        pay(sw, issued, "10")


def test_an_invoice_with_payments_must_be_reversed_before_voiding(
    issued: Invoice, sw: SalesWorld
) -> None:
    made = pay(sw, issued, "500")
    with pytest.raises(StateInvalid):
        invoices.void(issued.pk, {"reason": "Oops"}, user=sw.user("dina"))
    invoices.reverse_payment(issued.pk, made.pk, {"reason": "Bounced"}, user=sw.user("dina"))
    assert invoices.void(issued.pk, {"reason": "Oops"}, user=sw.user("dina")).status == "void"


def test_a_draft_is_deleted_not_voided(sw: SalesWorld) -> None:
    sw.exec()
    sw.grant("dina", *ALL)
    with pytest.raises(StateInvalid):
        invoices.void(sw.draft().pk, {"reason": "x"}, user=sw.user("dina"))


# --- payments ---------------------------------------------------------------------------------


def test_partial_then_full_payment_sets_the_status(issued: Invoice, sw: SalesWorld) -> None:
    pay(sw, issued, "1000", reference="TT-1")
    part = fetch_invoice(issued.pk)
    assert part.status == "partly_paid" and part.paid_total == D("1000.00")
    pay(sw, issued, "1300")
    done = fetch_invoice(issued.pk)
    assert done.status == "paid" and done.paid_total == D("2300.00")
    with pytest.raises(StateInvalid):
        pay(sw, issued, "1")


def test_overpayment_is_refused_and_the_balance_is_reported(
    issued: Invoice, sw: SalesWorld
) -> None:
    pay(sw, issued, "2000")
    with pytest.raises(ValidationFailed) as caught:
        pay(sw, issued, "300.01")
    detail = caught.value.details[0]
    assert detail["code"] == "OVERPAYMENT" and "300.00" in detail["message"]
    assert fresh(issued).paid_total == D("2000.00") and InvoicePayment.objects.count() == 1


@pytest.mark.parametrize(
    ("data", "field"),
    [
        ({"amount": "0", "method": "cash"}, "amount"),
        ({"amount": "-5", "method": "cash"}, "amount"),
        ({"amount": "1.234", "method": "cash"}, "amount"),
        ({"amount": "10", "method": "bitcoin"}, "method"),
        ({"amount": "10", "method": "cash", "paid_on": "2031-03-04"}, "paid_on"),
        ({"amount": "10", "method": "cash", "paid_on": "2031-03-02"}, "paid_on"),
        ({"amount": "10", "method": "cash", "extra": 1}, "extra"),
    ],
)
def test_bad_payments_are_refused(
    issued: Invoice, sw: SalesWorld, data: dict[str, Any], field: str
) -> None:
    with pytest.raises(ValidationFailed) as caught:
        invoices.record_payment(issued.pk, data, user=sw.user("dina"))
    assert caught.value.details[0]["field"] == field
    assert InvoicePayment.objects.count() == 0


def test_a_payment_is_undone_by_a_reversing_entry_only_once(
    issued: Invoice, sw: SalesWorld
) -> None:
    made = pay(sw, issued, "2300")
    assert fetch_invoice(issued.pk).status == "paid"
    undo = invoices.reverse_payment(
        issued.pk, made.pk, {"reason": "Cheque bounced"}, user=sw.user("dina")
    )
    assert undo.amount == D("-2300.00") and undo.reverses_id == made.pk
    assert undo.note == "Reversal: Cheque bounced"
    back = fetch_invoice(issued.pk)
    assert back.status == "issued" and back.paid_total == 0
    assert InvoicePayment.objects.count() == 2  # the payment itself was never touched
    with pytest.raises(StateInvalid):
        invoices.reverse_payment(issued.pk, made.pk, {"reason": "Again"}, user=sw.user("dina"))
    with pytest.raises(StateInvalid):
        invoices.reverse_payment(
            issued.pk, undo.pk, {"reason": "Undo the undo"}, user=sw.user("dina")
        )
    with pytest.raises(ValidationFailed):
        invoices.reverse_payment(issued.pk, pay(sw, issued, "10").pk, {}, user=sw.user("dina"))
    # The 10 paid while building the last call stays; the rest can be paid in full.
    assert fetch_invoice(issued.pk).paid_total == D("10.00")
    pay(sw, issued, "2290")
    assert fetch_invoice(issued.pk).status == "paid"


def test_a_payment_of_another_invoice_is_not_found(issued: Invoice, sw: SalesWorld) -> None:
    other = sw.issued()
    made = pay(sw, other, "10")
    with pytest.raises(NotFound):
        invoices.reverse_payment(issued.pk, made.pk, {"reason": "x"}, user=sw.user("dina"))


def test_the_database_sign_rules_hold(issued: Invoice, sw: SalesWorld) -> None:
    with pytest.raises(IntegrityError), transaction.atomic():
        InvoicePayment.objects.create(
            invoice=issued,
            paid_on=dt.date(2031, 3, 3),
            amount=D("-5"),
            method="cash",
            recorded_by=sw.user("dina"),
        )
    with pytest.raises(IntegrityError), transaction.atomic():
        InvoicePayment.objects.create(
            invoice=issued,
            paid_on=dt.date(2031, 3, 3),
            amount=D("0"),
            method="cash",
            recorded_by=sw.user("dina"),
        )


# --- overdue and aging ------------------------------------------------------------------------


def test_overdue_is_computed_from_the_due_date_and_cleared_by_payment(
    issued: Invoice, sw: SalesWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert effective(issued.pk) == "issued"
    monkeypatch.setattr(clock, "now", lambda: dt.datetime(2031, 4, 3, 8, tzinfo=dt.UTC))
    assert effective(issued.pk) == "overdue"
    assert effective(issued.pk, dt.date(2031, 4, 2)) == "issued"
    pay(sw, issued, "2300", paid_on="2031-04-03")
    assert effective(issued.pk) == "paid"


def test_a_partly_paid_invoice_past_due_is_overdue_and_a_void_one_never(
    issued: Invoice, sw: SalesWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    pay(sw, issued, "100")
    other = sw.issued()
    invoices.void(other.pk, {"reason": "x"}, user=sw.user("dina"))
    monkeypatch.setattr(clock, "now", lambda: dt.datetime(2031, 6, 1, 8, tzinfo=dt.UTC))
    assert effective(issued.pk) == "overdue" and effective(other.pk) == "void"


def test_invoice_dates_follow_the_organization_zone(
    sw: SalesWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    from orgflow.modules.organization import interface as org

    org.update_organization({"timezone": "Asia/Dhaka"})
    sw.exec()
    sw.grant("dina", *ALL)
    monkeypatch.setattr(clock, "now", lambda: dt.datetime(2031, 3, 3, 20, 0, tzinfo=dt.UTC))
    made = invoices.issue(sw.draft().pk, user=sw.user("dina"))
    assert made.issue_date == dt.date(2031, 3, 4) and day(0) == "2031-03-03"


def test_scopes_decide_who_can_issue_void_and_pay(sw: SalesWorld) -> None:
    sw.exec("dina")
    sw.exec("carol")
    sw.grant("carol", *ALL)
    made = sw.draft("dina")
    with pytest.raises(NotFound):
        invoices.issue(made.pk, user=sw.user("carol"))  # not Carol's, and she holds own scope only
    with pytest.raises(NotFound):
        invoices.update_invoice(made.pk, {"notes": "x"}, user=sw.user("carol"))
    with pytest.raises(NotFound):
        invoices.delete_draft(made.pk, user=sw.user("carol"))
    with pytest.raises(NotFound):
        invoices.copy_invoice(made.pk, user=sw.user("carol"))
    # Dina manages but may not issue: she lacks the issue permission.
    with pytest.raises(NotFound):
        invoices.issue(made.pk, user=sw.user("dina"))


def test_a_finance_officer_records_payments_organization_wide(
    issued: Invoice, sw: SalesWorld
) -> None:
    sw.grant(
        "bob", ("sales.payment.record", "organization"), ("sales.invoice.view", "organization")
    )
    made = invoices.record_payment(
        issued.pk, {"amount": "300", "method": "cash"}, user=sw.user("bob")
    )
    assert made.recorded_by_id == sw.user("bob").pk
    with pytest.raises(NotFound):  # but cannot void: the permission was not given
        invoices.void(issued.pk, {"reason": "x"}, user=sw.user("bob"))
