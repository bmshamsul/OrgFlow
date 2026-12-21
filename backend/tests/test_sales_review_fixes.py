"""Fixes of the Phase 6 review: the runtime role, concurrency, guards, notices, feature gates."""

import datetime as dt
import threading
from decimal import Decimal as D
from typing import Any

import pytest
from django.db import IntegrityError, connection, transaction

from orgflow.common import clock
from orgflow.common.errors import StateInvalid, ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from orgflow.modules.sales import config, invoices, parties, quotations
from orgflow.modules.sales.models import Invoice, InvoiceLine, InvoicePayment, Item
from tests.sales_world import SalesWorld, V, fetch_invoice

pytestmark = pytest.mark.django_db
ALL = (
    ("sales.invoice.issue", "own"),
    ("sales.invoice.void", "own"),
    ("sales.payment.record", "own"),
)


def _as_runtime_role(settings: Any, work: Any) -> Any:
    """Run ``work`` on its own connection opened as the application's database role, which has no
    UPDATE right on payments (migration sales.0002). A thread keeps the test connection apart."""
    out: list[Any] = []

    def go() -> None:
        from django.db import connections

        wrapper = connections["default"]
        wrapper.settings_dict = {**wrapper.settings_dict, "USER": settings.ORGFLOW_DB_APP_ROLE}
        try:
            out.append(work())
        except Exception as exc:  # noqa: BLE001
            out.append(exc)
        finally:
            connection.close()

    thread = threading.Thread(target=go)
    thread.start()
    thread.join()
    if isinstance(out[0], Exception):
        raise out[0]
    return out[0]


@pytest.mark.django_db(transaction=True)
def test_a_payment_can_be_reversed_by_the_runtime_role(sw: SalesWorld, settings: Any) -> None:
    sw.exec()
    sw.grant("dina", *ALL)
    inv = sw.issued()
    user = sw.user("dina")
    made = invoices.record_payment(inv.pk, {"amount": "500", "method": "cash"}, user=user)
    undo = _as_runtime_role(
        settings,
        lambda: invoices.reverse_payment(inv.pk, made.pk, {"reason": "Wrong invoice"}, user=user),
    )
    assert undo.amount == D("-500.00")
    assert fetch_invoice(inv.pk).paid_total == D("0.00")


def _race(count: int, work: Any) -> tuple[list[Any], list[Exception]]:
    barrier = threading.Barrier(count)
    done: list[Any] = []
    errors: list[Exception] = []

    def go(n: int) -> None:
        try:
            barrier.wait(timeout=10)
            done.append(work(n))
        except Exception as exc:  # noqa: BLE001
            errors.append(exc)
        finally:
            connection.close()

    threads = [threading.Thread(target=go, args=(n,)) for n in range(count)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return done, errors


@pytest.mark.django_db(transaction=True)
def test_two_payments_cannot_together_exceed_the_balance(sw: SalesWorld) -> None:
    sw.exec()
    sw.grant("dina", *ALL)
    inv = sw.issued()  # 2300.00
    user = sw.user("dina")
    done, errors = _race(
        2,
        lambda _n: invoices.record_payment(inv.pk, {"amount": "1500", "method": "cash"}, user=user),
    )
    assert len(done) == 1 and len(errors) == 1
    assert isinstance(errors[0], ValidationFailed)
    assert fetch_invoice(inv.pk).paid_total == D("1500.00")
    assert InvoicePayment.objects.filter(invoice=inv).count() == 1


@pytest.mark.django_db(transaction=True)
def test_one_payment_is_reversed_once_under_concurrency(sw: SalesWorld) -> None:
    sw.exec()
    sw.grant("dina", *ALL)
    inv = sw.issued()
    user = sw.user("dina")
    made = invoices.record_payment(inv.pk, {"amount": "800", "method": "cash"}, user=user)
    done, errors = _race(
        3, lambda _n: invoices.reverse_payment(inv.pk, made.pk, {"reason": "Twice"}, user=user)
    )
    assert len(done) == 1 and len(errors) == 2
    assert all(isinstance(e, StateInvalid) for e in errors)
    assert fetch_invoice(inv.pk).paid_total == D("0.00")
    assert InvoicePayment.objects.filter(invoice=inv).count() == 2


def test_the_shares_of_a_document_discount_do_not_depend_on_the_digits(sw: SalesWorld) -> None:
    sw.exec()
    q = sw.quote(
        lines=[
            {"description": "A", "quantity": "1", "unit_price": "70"},
            {"description": "B", "quantity": "1", "unit_price": "40"},
            {"description": "C", "quantity": "1", "unit_price": "10"},
        ],
        discount_type="amount",
        discount_value="40",
    )
    assert [x.document_discount_share for x in q.lines.all()] == [
        D("23.34"),
        D("13.33"),
        D("3.33"),
    ]


def test_a_patch_with_only_a_discount_value_keeps_the_discount_type(sw: SalesWorld) -> None:
    sw.exec()
    q = sw.quote(discount_type="percent", discount_value="10")
    again = quotations.update_quotation(q.pk, {"discount_value": "20"}, user=sw.user("dina"))
    assert (again.discount_type, again.discount_value) == ("percent", D("20.00"))


def test_item_codes_skip_a_code_that_was_typed_by_hand(sw: SalesWorld) -> None:
    Item.objects.filter(code__startswith="ITM-").delete()
    first = config.create_item({"name": "One", "unit_price": "1"})
    typed = f"ITM-{int(first.code[4:]) + 1:04d}"
    config.create_item({"name": "Typed", "unit_price": "1", "code": typed})
    after = config.create_item({"name": "Auto", "unit_price": "1"})
    assert after.code not in (first.code, typed)
    assert config.create_item({"name": "Auto 2", "unit_price": "1"}).code != after.code


def test_the_catalogue_lists_know_what_is_in_use_without_a_query_per_row(
    sw: SalesWorld,
) -> None:
    from orgflow.modules.sales import selectors

    sw.exec()
    sw.quote()  # uses the design item and its tax rate
    unused = config.create_item({"name": "Unused", "unit_price": "5"})
    flags = {i.pk: config.item_in_use(i) for i in selectors.items(include_inactive=True)}
    assert flags[sw.design.pk] is True and flags[unused.pk] is False
    taxes = {t.pk: config.tax_in_use(t) for t in selectors.tax_rates(include_inactive=True)}
    assert taxes[sw.vat15.pk] is True


def test_nobody_starts_a_new_document_for_an_inactive_customer(sw: SalesWorld) -> None:
    sw.exec()
    sw.grant("dina", *ALL)
    user = sw.user("dina")
    sent = sw.quote()
    quotations.send(sent.pk, user=user)
    inv = sw.issued()
    parties.update_party(sw.customer.pk, {"is_active": False}, user=sw.user("alice"))
    for call in (
        lambda: quotations.revise(sent.pk, user=user),
        lambda: invoices.copy_invoice(inv.pk, user=user),
    ):
        with pytest.raises(ValidationFailed) as caught:
            call()
        # No field: the pages that start these actions have no customer input, so the clients
        # show the message itself.
        assert [(d["field"], d["message"]) for d in caught.value.details] == [
            ("", "This customer is no longer active.")
        ]


def test_nobody_converts_a_quotation_of_an_inactive_customer(sw: SalesWorld) -> None:
    sw.exec()
    sw.grant("dina", *ALL)
    user = sw.user("dina")
    q = sw.quote()
    quotations.send(q.pk, user=user)
    quotations.accept(q.pk, user=user)
    parties.update_party(sw.customer.pk, {"is_active": False}, user=sw.user("alice"))
    with pytest.raises(ValidationFailed) as caught:
        invoices.create_from_quotation(q.pk, user=user)
    assert [(d["field"], d["code"]) for d in caught.value.details] == [("", "PARTY_INACTIVE")]


def test_the_expiry_notice_goes_only_to_an_owner_who_may_read_the_quotation(
    sw: SalesWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    sw.exec()
    user = sw.user("dina")
    q = sw.quote(valid_until=dt.date(2031, 3, 5))
    quotations.send(q.pk, user=user)
    from orgflow.modules.accounts.models import UserRole

    UserRole.objects.filter(user=user).delete()
    monkeypatch.setattr(clock, "now", lambda: dt.datetime(2031, 3, 20, 8, tzinfo=dt.UTC))
    assert quotations.expire_due() == 1
    assert not Notification.objects.filter(kind="sales.quotation_expired").exists()


def test_deleting_a_draft_removes_its_files(
    sw: SalesWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    from orgflow.modules.sales import attachments

    sw.exec()
    draft = sw.draft()
    seen: list[Any] = []
    fake = type("F", (), {"pk": "11111111-1111-1111-1111-111111111111"})()
    monkeypatch.setattr(attachments, "listing", lambda *_a: [fake])
    monkeypatch.setattr(
        attachments, "detach", lambda owner, oid, fid, *, user: seen.append((owner, oid, fid))
    )
    invoices.delete_draft(draft.pk, user=sw.user("dina"))
    assert seen == [("sales.invoice", draft.pk, fake.pk)]


def test_a_void_invoice_is_frozen_completely(sw: SalesWorld) -> None:
    sw.exec()
    sw.grant("dina", *ALL)
    inv = sw.issued()
    invoices.void(inv.pk, {"reason": "Mistake"}, user=sw.user("dina"))
    for change in (
        {"void_reason": "Other"},
        {"voided_at": None},
        {"voided_by": None},
        {"paid_total": D("5.00")},
    ):
        with pytest.raises(IntegrityError), transaction.atomic():
            Invoice.objects.filter(pk=inv.pk).update(**change)


def test_a_line_cannot_be_moved_off_an_issued_invoice(sw: SalesWorld) -> None:
    sw.exec()
    sw.grant("dina", *ALL)
    inv = sw.issued()
    other = sw.draft()
    line = InvoiceLine.objects.get(invoice=inv)
    with pytest.raises(IntegrityError), transaction.atomic():
        InvoiceLine.objects.filter(pk=line.pk).update(invoice=other)
    with pytest.raises(IntegrityError), transaction.atomic():
        Invoice.objects.filter(pk=inv.pk).update(created_by=sw.user("alice"))


def test_reports_and_activity_follow_the_feature_switches(sw: SalesWorld) -> None:
    codes = ("report.view", "quotation.view", "invoice.view", "party.view")
    sw.grant("bob", *[(f"sales.{c}", "organization") for c in codes])
    sw.exec()
    sw.quote()
    sw.draft()
    bob = sw.client("bob")
    path = f"{V}sales/parties/{sw.customer.pk}/activity"

    def kinds() -> set[str]:
        return {e["ref"]["type"] for e in bob.get(path).json()}

    assert kinds() == {"quotation", "invoice"}
    module_services.set_feature("sales.invoices", False, actor=SYSTEM_ACTOR)
    for report in ("invoices", "aging", "sales"):
        assert bob.get(f"{V}sales/reports/{report}").status_code == 403
    assert bob.get(f"{V}sales/reports/export?report=aging").status_code == 403
    assert bob.get(f"{V}sales/reports/quotations").status_code == 200
    assert kinds() == {"quotation"}
    module_services.set_feature("sales.invoices", True, actor=SYSTEM_ACTOR)
    module_services.set_feature("sales.quotations", False, actor=SYSTEM_ACTOR)
    assert bob.get(f"{V}sales/reports/quotations").status_code == 403
    assert bob.get(f"{V}sales/reports/invoices").status_code == 200
    assert kinds() == {"invoice"}


def test_a_refusal_for_a_state_uses_the_right_article(sw: SalesWorld) -> None:
    sw.exec()
    inv = sw.issued()
    with pytest.raises(StateInvalid) as caught:
        invoices.update_invoice(inv.pk, {"notes": "x"}, user=sw.user("dina"))
    assert "An issued invoice cannot do this." in str(caught.value)
