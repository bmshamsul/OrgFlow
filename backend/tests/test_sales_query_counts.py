"""The Sales lists, details, timeline and reports run the same number of queries however many
rows they hold."""

from typing import Any
from uuid import uuid4

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from orgflow.modules.sales import config, invoices, parties, quotations
from tests.sales_world import SalesWorld, V

pytestmark = pytest.mark.django_db


def count(client: Any, path: str) -> int:
    client.get(
        f"{V}{path}"
    )  # warm up: the module state is re-read now and then, which adds queries
    with CaptureQueriesContext(connection) as queries:
        response = client.get(f"{V}{path}")
    assert response.status_code == 200, (path, response.content)
    return len(queries)


def grow(sw: SalesWorld, rounds: int) -> None:
    for i in range(rounds):
        who = ("dina", "carol")[i % 2]
        user = sw.user(who)
        party = parties.create_party({"name": f"Customer {i}-{who}"}, user=sw.user("alice"))
        parties.add_contact(party.pk, {"name": "Main"}, user=sw.user("alice"))
        config.create_item({"name": f"Item {uuid4().hex[:8]}", "unit_price": "10"})
        config.create_tax_rate({"name": f"Rate {uuid4().hex[:8]}", "percent": "3"})
        lines = [
            {"item_id": str(sw.design.pk), "quantity": "2"},
            {"item_id": str(sw.laptop.pk), "quantity": "1"},
            {"description": "Extra", "quantity": "1", "unit_price": "10"},
        ]
        q = quotations.create_quotation(
            {
                "party_id": str(party.pk),
                "lines": lines,
                "discount_type": "percent",
                "discount_value": "5",
            },
            user=user,
        )
        quotations.send(q.pk, user=user)
        if i % 2 == 0:
            quotations.accept(q.pk, user=user)
        made = invoices.create_invoice({"party_id": str(party.pk), "lines": lines}, user=user)
        done = invoices.issue(made.pk, user=user)
        invoices.record_payment(done.pk, {"amount": "100", "method": "cash"}, user=user)
        invoices.create_invoice({"party_id": str(party.pk), "lines": lines}, user=user)


def test_lists_details_and_reports_do_not_grow_with_the_data(sw: SalesWorld) -> None:
    for who in ("dina", "carol"):
        sw.exec(who)
        sw.grant(who, ("sales.invoice.issue", "own"), ("sales.payment.record", "own"))
    sw.grant(
        "bob",
        *[
            (f"sales.{c}", "organization")
            for c in ("report.view", "quotation.view", "invoice.view", "party.view")
        ],
    )
    grow(sw, 2)
    bob, dina = sw.client("bob"), sw.client("dina")
    from orgflow.modules.sales.models import Invoice, Party, Quotation

    q_id = Quotation.objects.filter(owner_id=sw.emp("dina"))[0].pk
    i_id = Invoice.objects.filter(owner_id=sw.emp("dina")).exclude(number="")[0].pk
    p_id = Party.objects.filter(name__startswith="Customer 0")[0].pk
    paths = [
        (dina, "sales/quotations?page_size=100"),
        (dina, "sales/invoices?page_size=100"),
        (bob, "sales/quotations?page_size=100"),
        (bob, "sales/invoices?page_size=100&status=overdue"),
        (bob, "sales/parties?page_size=100"),
        (bob, "sales/items?page_size=100"),
        (bob, "sales/tax-rates"),
        (dina, f"sales/quotations/{q_id}"),
        (dina, f"sales/invoices/{i_id}"),
        (dina, f"sales/invoices/{i_id}/payments"),
        (bob, f"sales/parties/{p_id}/activity"),
        (bob, f"sales/parties/{p_id}/notes"),
        (bob, "sales/reports/quotations?group=owner"),
        (bob, "sales/reports/quotations?group=month"),
        (bob, "sales/reports/invoices?group=customer"),
        (bob, "sales/reports/invoices?group=status"),
        (bob, "sales/reports/aging"),
        (bob, "sales/reports/sales?group=month"),
        (bob, "sales/reports/sales?group=item"),
        (bob, "sales/reports/export?report=aging"),
        (bob, "sales/reports/export?report=sales&group=item"),
    ]
    # The same address is asked by different people, so the key includes the client.
    before = {(id(client), path): count(client, path) for client, path in paths}
    grow(sw, 6)
    for client, path in paths:
        assert count(client, path) == before[(id(client), path)], path
