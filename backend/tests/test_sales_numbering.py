"""Numbering of quotations and invoices (BR-80)."""

import datetime as dt
import threading
from typing import Any

import pytest
from django.db import connection

from orgflow.common import clock
from orgflow.common.errors import StateInvalid, ValidationFailed
from orgflow.modules.organization import interface as org
from orgflow.modules.sales import config, invoices, quotations
from orgflow.modules.sales.models import Invoice, Quotation
from tests.sales_world import SalesWorld, moment

pytestmark = pytest.mark.django_db


def test_quotation_numbers_are_sequential_with_the_default_format(sw: SalesWorld) -> None:
    sw.exec()
    numbers = [sw.quote().number for _ in range(3)]
    assert numbers == ["QUO-2031-00001", "QUO-2031-00002", "QUO-2031-00003"]


def test_invoice_numbers_are_given_at_issue_not_at_draft(sw: SalesWorld) -> None:
    sw.exec()
    sw.grant("dina", ("sales.invoice.issue", "own"))
    first, second = sw.draft(), sw.draft()
    assert first.number == "" and second.number == ""
    # The second draft is issued first, so it gets the first number.
    assert invoices.issue(second.pk, user=sw.user("dina")).number == "INV-2031-00001"
    assert invoices.issue(first.pk, user=sw.user("dina")).number == "INV-2031-00002"


def test_the_format_is_a_setting_and_does_not_restart_the_sequence(sw: SalesWorld) -> None:
    sw.exec()
    sw.quote()
    config.update_settings({"quotation_prefix": "q", "number_width": 4})
    assert sw.quote().number == "Q-2031-0002"


@pytest.mark.parametrize(
    "data",
    [
        {"quotation_prefix": "9X"},
        {"quotation_prefix": "TOO-LONG-PREFIX"},
        {"number_width": 2},
        {"number_width": 9},
        {"unknown": 1},
    ],
)
def test_the_format_setting_is_validated(sw: SalesWorld, data: dict[str, Any]) -> None:
    with pytest.raises(ValidationFailed):
        config.update_settings(data)


def test_a_cancelled_quotation_keeps_its_number(sw: SalesWorld) -> None:
    sw.exec()
    first = sw.quote()
    quotations.cancel(first.pk, user=sw.user("dina"))
    second = sw.quote()
    assert (first.number, second.number) == ("QUO-2031-00001", "QUO-2031-00002")
    assert Quotation.objects.get(pk=first.pk).status == "cancelled"


def test_a_void_invoice_keeps_its_number_and_a_copy_gets_a_new_one(sw: SalesWorld) -> None:
    sw.exec()
    sw.grant("dina", ("sales.invoice.void", "own"), ("sales.invoice.issue", "own"))
    first = sw.issued()
    invoices.void(first.pk, {"reason": "Wrong customer"}, user=sw.user("dina"))
    replacement = invoices.issue(
        invoices.copy_invoice(first.pk, user=sw.user("dina")).pk, user=sw.user("dina")
    )
    assert Invoice.objects.get(pk=first.pk).number == "INV-2031-00001"
    assert replacement.number == "INV-2031-00002"


def test_a_deleted_draft_takes_no_number(sw: SalesWorld) -> None:
    sw.exec()
    sw.grant("dina", ("sales.invoice.issue", "own"))
    gone = sw.draft()
    invoices.delete_draft(gone.pk, user=sw.user("dina"))
    assert sw.issued().number == "INV-2031-00001"


def test_the_sequence_restarts_in_a_new_organization_year(
    sw: SalesWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The year is the organization's: at 18:30 UTC on 31 December it is already 1 January in
    Dhaka (UTC+6), so the number carries the new year."""
    org.update_organization({"timezone": "Asia/Dhaka"})
    sw.exec()
    monkeypatch.setattr(clock, "now", lambda: dt.datetime(2031, 12, 31, 17, 59, tzinfo=dt.UTC))
    last_of_year = sw.quote().number
    monkeypatch.setattr(clock, "now", lambda: dt.datetime(2031, 12, 31, 18, 30, tzinfo=dt.UTC))
    first_of_year = sw.quote().number
    second = sw.quote().number
    assert (last_of_year, first_of_year, second) == (
        "QUO-2031-00001",
        "QUO-2032-00001",
        "QUO-2032-00002",
    )


def test_a_prefix_change_never_reuses_a_number(sw: SalesWorld) -> None:
    sw.exec()
    sw.quote()
    config.update_settings({"quotation_prefix": "OFFER"})
    config.update_settings({"quotation_prefix": "QUO"})
    assert sw.quote().number == "QUO-2031-00002"


@pytest.mark.django_db(transaction=True)
def test_quotation_numbers_are_unique_under_concurrency(sw: SalesWorld) -> None:
    sw.exec()
    user = sw.user("dina")
    barrier = threading.Barrier(6)
    done: list[str] = []
    errors: list[Exception] = []

    def go() -> None:
        try:
            barrier.wait(timeout=10)
            done.append(quotations.create_quotation(sw.quotation_data(), user=user).number)
        except Exception as exc:  # noqa: BLE001
            errors.append(exc)
        finally:
            connection.close()

    threads = [threading.Thread(target=go) for _ in range(6)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert not errors, errors
    assert sorted(done) == [f"QUO-2031-{i:05d}" for i in range(1, 7)]


@pytest.mark.django_db(transaction=True)
def test_invoice_numbers_are_unique_under_concurrency(sw: SalesWorld) -> None:
    sw.exec()
    sw.grant("dina", ("sales.invoice.issue", "own"))
    drafts = [sw.draft().pk for _ in range(6)]
    user = sw.user("dina")
    barrier = threading.Barrier(len(drafts))
    done: list[str] = []
    errors: list[Exception] = []

    def go(pk: Any) -> None:
        try:
            barrier.wait(timeout=10)
            done.append(invoices.issue(pk, user=user).number)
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
    assert sorted(done) == [f"INV-2031-{i:05d}" for i in range(1, 7)]


def test_two_issues_of_the_same_draft_give_one_number(sw: SalesWorld) -> None:
    sw.exec()
    sw.grant("dina", ("sales.invoice.issue", "own"))
    made = sw.draft()
    invoices.issue(made.pk, user=sw.user("dina"))
    with pytest.raises(StateInvalid):
        invoices.issue(made.pk, user=sw.user("dina"))
    assert Invoice.objects.exclude(number="").count() == 1


def test_helper_moment_is_a_monday(sw: SalesWorld) -> None:
    assert moment().weekday() == 0
