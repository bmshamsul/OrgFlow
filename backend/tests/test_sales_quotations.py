"""Quotation workflow, conversion to an invoice and expiry (SAL-01..05)."""

import datetime as dt
from decimal import Decimal as D
from typing import Any

import pytest

from orgflow.common import clock
from orgflow.common.errors import NotFound, PermissionDenied, StateInvalid, ValidationFailed
from orgflow.modules.notifications.models import Notification
from orgflow.modules.sales import invoices, quotations
from orgflow.modules.sales.models import History, Invoice, Quotation
from tests.sales_world import SalesWorld, day

pytestmark = pytest.mark.django_db


def test_a_quotation_is_made_with_lines_totals_and_defaults(sw: SalesWorld) -> None:
    sw.exec()
    q = sw.quote(
        lines=[
            {"item_id": str(sw.design.pk), "quantity": "2"},  # price, unit and tax from the item
            {"description": "Delivery", "quantity": "1", "unit_price": "500", "unit": "trip"},
        ]
    )
    assert q.status == "draft" and q.currency == "BDT"
    assert q.issue_date == dt.date(2031, 3, 3) and q.valid_until == dt.date(2031, 4, 2)
    first, second = list(q.lines.all())
    assert (first.description, first.unit, first.unit_price) == (
        "Design work",
        "hour",
        D("1000.00"),
    )
    assert (first.tax_name, first.tax_percent, first.tax_amount) == (
        "VAT 15%",
        D("15.00"),
        D("300.00"),
    )
    assert (second.tax_percent, second.total) == (D("0.00"), D("500.00"))
    assert (q.subtotal, q.tax_total, q.total) == (D("2500.00"), D("300.00"), D("2800.00"))
    assert q.owner_id == sw.emp("dina")
    assert (
        q.department_id == sw.w.departments["Mobile"].pk and q.branch_id == sw.w.branches["HQ"].pk
    )
    assert q.terms == "" and History.objects.filter(subject_id=q.pk, to_status="draft").exists()


def test_the_default_terms_come_from_the_settings(sw: SalesWorld) -> None:
    from orgflow.modules.sales import config

    config.update_settings({"quotation_terms": "Payment within 30 days.", "default_valid_days": 10})
    sw.exec()
    q = sw.quote()
    assert q.terms == "Payment within 30 days." and q.valid_until == dt.date(2031, 3, 13)


def test_a_draft_can_change_party_lines_and_dates(sw: SalesWorld) -> None:
    sw.exec()
    q = sw.quote()
    updated = quotations.update_quotation(
        q.pk,
        {
            "notes": "Rush",
            "valid_until": day(5),
            "discount_type": "percent",
            "discount_value": "10",
            "lines": [{"item_id": str(sw.laptop.pk), "quantity": "1"}],
        },
        user=sw.user("dina"),
    )
    assert updated.total == D("54000.00") and updated.notes == "Rush"
    assert updated.valid_until == dt.date(2031, 3, 8) and len(updated.lines.all()) == 1
    assert updated.number == q.number


def test_a_retired_item_cannot_be_added_but_stays_on_a_line(sw: SalesWorld) -> None:
    from orgflow.modules.sales import config

    sw.exec()
    q = sw.quote()
    config.update_item(sw.design.pk, {"is_active": False})
    # Unchanged lines keep the retired item and its tax ...
    again = quotations.update_quotation(
        q.pk,
        {
            "lines": [
                {"item_id": str(sw.design.pk), "quantity": "3", "tax_rate_id": str(sw.vat15.pk)}
            ]
        },
        user=sw.user("dina"),
    )
    assert again.total == D("3450.00")
    # ... but a new quotation cannot use it.
    with pytest.raises(ValidationFailed) as caught:
        sw.quote()
    assert caught.value.details[0]["field"] == "lines[0].item_id"


@pytest.mark.parametrize(
    ("data", "field"),
    [
        ({"lines": []}, "lines"),
        (
            {"lines": [{"description": "x", "quantity": "0", "unit_price": "1"}]},
            "lines[0].quantity",
        ),
        ({"lines": [{"description": "x", "quantity": "1"}]}, "lines[0].unit_price"),
        ({"lines": [{"quantity": "1", "unit_price": "1"}]}, "lines[0].description"),
        ({"lines": [{"description": "x", "unit_price": "1.234"}]}, "lines[0].unit_price"),
        ({"lines": [{"description": "x", "unit_price": "1", "bogus": 1}]}, "lines[0].bogus"),
        ({"currency": "XYZ"}, "currency"),
        ({"valid_until": "2031-01-01"}, "valid_until"),
        ({"discount_type": "percent", "discount_value": "120"}, "discount_value"),
        ({"party_id": "00000000-0000-0000-0000-000000000000"}, "party_id"),
        ({"owner_id": "00000000-0000-0000-0000-000000000000"}, "owner_id"),
        ({"surprise": 1}, "surprise"),
    ],
)
def test_bad_input_is_refused_with_the_field(
    sw: SalesWorld, data: dict[str, Any], field: str
) -> None:
    sw.exec()
    body = {"party_id": str(sw.customer.pk), "lines": sw.lines(), **data}
    with pytest.raises(ValidationFailed) as caught:
        quotations.create_quotation(body, user=sw.user("dina"))
    assert field in [d["field"] for d in caught.value.details]
    assert Quotation.objects.count() == 0


def test_a_vendor_only_record_is_not_a_customer(sw: SalesWorld) -> None:
    from orgflow.modules.sales import parties

    sw.exec()
    vendor = parties.create_party(
        {"name": "Paper Mill", "is_customer": False, "is_vendor": True}, user=sw.user("alice")
    )
    with pytest.raises(ValidationFailed) as caught:
        sw.quote(party_id=str(vendor.pk))
    assert caught.value.details[0]["field"] == "party_id"


def test_the_status_flow_and_the_history(sw: SalesWorld) -> None:
    sw.exec()
    user = sw.user("dina")
    q = sw.quote()
    assert quotations.send(q.pk, user=user).status == "sent"
    assert quotations.accept(q.pk, {"note": "By phone"}, user=user).status == "accepted"
    rows = list(History.objects.filter(subject_id=q.pk))
    # The clock is fixed, so the rows share a time: compare without relying on their order.
    assert {(h.from_status, h.to_status) for h in rows} == {
        ("", "draft"),
        ("draft", "sent"),
        ("sent", "accepted"),
    }
    accepted = next(h for h in rows if h.to_status == "accepted")
    assert accepted.note == "By phone" and accepted.by_id == user.pk


@pytest.mark.parametrize(
    ("action", "after"),
    [
        ("update", "sent"),
        ("accept", "draft"),
        ("decline", "draft"),
        ("revise", "draft"),
        ("send", "sent"),
        ("send", "cancelled"),
        ("cancel", "cancelled"),
        ("accept", "declined"),
    ],
)
def test_actions_in_the_wrong_state_are_refused(sw: SalesWorld, action: str, after: str) -> None:
    sw.exec()
    user = sw.user("dina")
    q = sw.quote()
    if after in ("sent", "declined"):
        quotations.send(q.pk, user=user)
    if after == "declined":
        quotations.decline(q.pk, user=user)
    if after == "cancelled":
        quotations.cancel(q.pk, user=user)
    with pytest.raises(StateInvalid):
        if action == "update":
            quotations.update_quotation(q.pk, {"notes": "x"}, user=user)
        else:
            getattr(quotations, action)(q.pk, user=user)


def test_a_quotation_past_its_date_cannot_be_sent_or_accepted(
    sw: SalesWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    sw.exec()
    user = sw.user("dina")
    q = sw.quote(valid_until=day(2))
    sent = sw.quote(valid_until=day(2))
    quotations.send(sent.pk, user=user)
    monkeypatch.setattr(clock, "now", lambda: dt.datetime(2031, 3, 10, 8, tzinfo=dt.UTC))
    with pytest.raises(ValidationFailed):
        quotations.send(q.pk, user=user)
    with pytest.raises(StateInvalid):
        quotations.accept(sent.pk, user=user)


def test_revising_makes_a_new_draft_and_replaces_a_sent_quotation(sw: SalesWorld) -> None:
    sw.exec()
    user = sw.user("dina")
    q = sw.quote()
    quotations.send(q.pk, user=user)
    fresh = quotations.revise(q.pk, user=user)
    assert (
        fresh.status == "draft"
        and fresh.revision_of_id == q.pk
        and fresh.number == "QUO-2031-00002"
    )
    assert fresh.total == q.total and fresh.lines.count() == 1
    old = Quotation.objects.get(pk=q.pk)
    assert old.status == "cancelled"
    assert (
        History.objects.get(subject_id=q.pk, to_status="cancelled").note
        == "Replaced by QUO-2031-00002"
    )
    declined = sw.quote()
    quotations.send(declined.pk, user=user)
    quotations.decline(declined.pk, user=user)
    quotations.revise(declined.pk, user=user)
    assert Quotation.objects.get(pk=declined.pk).status == "declined"


def test_converting_an_accepted_quotation_makes_a_draft_invoice(sw: SalesWorld) -> None:
    sw.exec()
    user = sw.user("dina")
    q = sw.accepted(discount_type="amount", discount_value="100", notes="Thanks")
    made = invoices.create_from_quotation(q.pk, user=user)
    assert made.status == "draft" and made.number == "" and made.source_quotation_id == q.pk
    assert (made.party_id, made.currency, made.owner_id) == (q.party_id, "BDT", q.owner_id)
    assert (made.subtotal, made.discount_total, made.tax_total, made.total) == (
        q.subtotal,
        q.discount_total,
        q.tax_total,
        q.total,
    )
    assert made.lines.count() == 1 and made.notes == "Thanks" and made.payment_terms_days == 30
    assert Quotation.objects.get(pk=q.pk).status == "converted"
    with pytest.raises(StateInvalid):
        invoices.create_from_quotation(q.pk, user=user)


def test_only_an_accepted_quotation_converts(sw: SalesWorld) -> None:
    sw.exec()
    q = sw.quote()
    with pytest.raises(StateInvalid):
        invoices.create_from_quotation(q.pk, user=sw.user("dina"))


def test_deleting_the_draft_invoice_reopens_the_quotation(sw: SalesWorld) -> None:
    sw.exec()
    user = sw.user("dina")
    q = sw.accepted()
    made = invoices.create_from_quotation(q.pk, user=user)
    invoices.delete_draft(made.pk, user=user)
    assert Quotation.objects.get(pk=q.pk).status == "accepted"
    again = invoices.create_from_quotation(q.pk, user=user)
    assert again.source_quotation_id == q.pk


def test_nobody_manages_quotations_outside_their_scope(sw: SalesWorld) -> None:
    sw.exec("dina")
    sw.exec("carol")
    q = sw.quote("dina")
    with pytest.raises(NotFound):
        quotations.send(q.pk, user=sw.user("carol"))
    with pytest.raises(PermissionDenied):
        quotations.create_quotation(sw.quotation_data(), user=sw.user("bob"))
    # A holder of a wider scope manages it and may name its owner.
    sw.grant(
        "alice",
        ("sales.quotation.manage", "organization"),
        ("sales.quotation.view", "organization"),
    )
    assert quotations.send(q.pk, user=sw.user("alice")).status == "sent"
    on_behalf = quotations.create_quotation(
        sw.quotation_data(owner_id=str(sw.emp("carol"))), user=sw.user("alice")
    )
    assert (
        on_behalf.owner_id == sw.emp("carol") and on_behalf.branch_id == sw.w.branches["Plant"].pk
    )
    with pytest.raises(ValidationFailed):
        quotations.create_quotation(
            sw.quotation_data(owner_id=str(sw.emp("carol"))), user=sw.user("dina")
        )


def test_expiry_marks_sent_quotations_and_tells_the_owner_once(
    sw: SalesWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    sw.exec()
    user = sw.user("dina")
    late = sw.quote(valid_until=day(5))
    quotations.send(late.pk, user=user)
    fresh = sw.quote(valid_until=day(60))
    quotations.send(fresh.pk, user=user)
    draft = sw.quote(valid_until=day(5))
    accepted = sw.accepted(valid_until=day(5))
    monkeypatch.setattr(clock, "now", lambda: dt.datetime(2031, 3, 20, 8, tzinfo=dt.UTC))
    assert quotations.expire_due() == 1
    assert quotations.expire_due() == 0
    status = {q.pk: q.status for q in Quotation.objects.all()}
    assert status[late.pk] == "expired" and status[fresh.pk] == "sent"
    assert status[draft.pk] == "draft" and status[accepted.pk] == "accepted"
    told = Notification.objects.filter(kind="sales.quotation_expired")
    assert told.count() == 1 and told.get().recipient_id == user.pk
    assert told.get().link == f"/sales/quotations/{late.pk}"
    assert History.objects.get(subject_id=late.pk, to_status="expired").by_id is None


def test_expiry_job_is_registered_periodic_and_gated(sw: SalesWorld) -> None:
    from orgflow.modules.jobs import registry

    registry.autodiscover()
    task = registry.get("sales.expire_quotations")
    assert task is not None and (task.module, task.feature) == ("sales", "sales.quotations")
    assert task in registry.periodic_tasks()


def test_nothing_works_while_sales_is_off(sw: SalesWorld) -> None:
    from orgflow.common.errors import ModuleDisabled
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services

    sw.exec()
    module_services.set_module("sales", False, actor=SYSTEM_ACTOR)
    with pytest.raises(ModuleDisabled):
        sw.quote()
    assert Quotation.objects.count() == 0 and Invoice.objects.count() == 0
