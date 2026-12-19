"""The Sales demo seed (development and test databases only) and the demo grants."""

import datetime as dt
from pathlib import Path

import pytest
from django.core.management import call_command
from rest_framework.test import APIClient

from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.models import User
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from orgflow.modules.sales import selectors
from orgflow.modules.sales.models import (
    Invoice,
    InvoicePayment,
    Item,
    Party,
    PartyContact,
    Quotation,
    TaxRate,
)
from tests.sales_world import effective

pytestmark = pytest.mark.django_db
V = "/api/v1/"


def seeded(tmp_path: Path) -> None:
    call_command("seed_demo_company", passwords_file=str(tmp_path / "accounts.txt"))


def client(email: str) -> APIClient:
    c = APIClient()
    pair = sessions.start_token_family(User.objects.get(email=email))
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {pair.access_token}")
    return c


def test_the_demo_company_gets_catalogue_parties_quotations_and_invoices(tmp_path: Path) -> None:
    seeded(tmp_path)
    assert {t.name for t in TaxRate.objects.all()} == {"VAT 15%", "VAT 5%"}
    assert Item.objects.count() == 8 and {i.kind for i in Item.objects.all()} == {
        "product",
        "service",
    }
    assert Party.objects.filter(is_customer=True).count() == 6
    assert Party.objects.filter(is_vendor=True, is_customer=False).count() == 2
    assert all(p.contacts.filter(is_primary=True).count() == 1 for p in Party.objects.all())
    assert PartyContact.objects.count() >= 8
    cities = {p.billing_address.split(" - ")[0] for p in Party.objects.all()}
    assert cities == {"Gazipur", "Savar", "Narayanganj", "Ashulia", "Chattogram", "Taizhou"}
    assert Item.objects.filter(name__icontains="lockstitch").exists()
    statuses = {q.status for q in Quotation.objects.all()}
    assert statuses == {
        "draft",
        "sent",
        "accepted",
        "declined",
        "expired",
        "cancelled",
        "converted",
    }
    branches = {q.branch.name for q in Quotation.objects.select_related("branch") if q.branch}
    assert branches == {"Dhaka Office", "Chittagong Sales Office"}
    year = dt.date.today().year
    assert all(q.number.startswith(f"QUO-{year}-") for q in Quotation.objects.all())
    assert sorted(q.number for q in Quotation.objects.all())[0].endswith("00001")
    for q in Quotation.objects.all():
        assert q.lines.count() >= 1 and q.total == sum(line.total for line in q.lines.all())
    from_quotations = Invoice.objects.filter(source_quotation__isnull=False)
    assert from_quotations.count() == 3
    today = dt.date.today()
    assert {i.source_quotation.status for i in from_quotations if i.source_quotation} == {
        "converted"
    }
    stored = sorted(i.status for i in from_quotations)
    assert stored == ["issued", "paid", "partly_paid"]
    overdue = [i for i in selectors.invoices(today) if effective(i.pk) == "overdue"]
    assert len(overdue) == 1 and overdue[0].source_quotation_id is not None
    assert Invoice.objects.filter(status="draft").count() == 1
    numbers = [i.number for i in Invoice.objects.exclude(number="")]
    assert len(numbers) == len(set(numbers)) == 4
    paid = Invoice.objects.get(status="paid")
    assert (
        paid.paid_total == paid.total and InvoicePayment.objects.filter(invoice=paid).count() == 1
    )
    assert Invoice.objects.get(status="partly_paid").paid_total > 0


def test_the_seed_is_idempotent_and_leaves_the_module_off(tmp_path: Path) -> None:
    seeded(tmp_path)
    before = Quotation.objects.count()
    call_command("seed_demo_sales")
    assert Quotation.objects.count() == before
    assert module_services.get_manifest("sales") is not None
    from orgflow.modules.modules.interface import current

    assert not current().state.is_module_enabled("sales")
    assert SYSTEM_ACTOR is not None


def test_each_demo_account_sees_what_its_access_level_allows(tmp_path: Path) -> None:
    seeded(tmp_path)
    module_services.set_module("sales", True, actor=SYSTEM_ACTOR)
    total_q, total_i = Quotation.objects.count(), Invoice.objects.count()
    # A sales executive sees the customers and their own documents only.
    for email in ("dhaka.sales@zoje.test", "ctg.sales@zoje.test"):
        c = client(email)
        assert c.get(f"{V}sales/parties").json()["count"] == 8
        mine = c.get(f"{V}sales/quotations").json()["results"]
        assert (
            mine
            and all(q["owner"]["code"] for q in mine)
            and len({q["owner"]["id"] for q in mine}) == 1
        )
        assert c.get(f"{V}sales/reports/quotations").status_code == 403
        assert c.get(f"{V}sales/settings").status_code == 403
    # The head of sales sees the department; a branch manager the branch.
    head = client("intl.sales@zoje.test").get(f"{V}sales/quotations").json()["count"]
    assert head == total_q
    # The Head of Sales Bangladesh sees the Dhaka team (their reports), not the Chittagong office.
    bangladesh = client("sales.head@zoje.test").get(f"{V}sales/quotations").json()["results"]
    assert bangladesh and {q["branch"]["name"] for q in bangladesh} == {"Dhaka Office"}
    ctg = client("ctg.manager@zoje.test").get(f"{V}sales/quotations").json()["results"]
    assert ctg and {q["branch"]["name"] for q in ctg} == {"Chittagong Sales Office"}
    assert client("ctg.manager@zoje.test").get(f"{V}sales/invoices").json()["count"] >= 1
    # Heads can issue and void in their scope and keep the catalogue and the settings.
    assert client("intl.sales@zoje.test").get(f"{V}sales/settings").status_code == 200
    assert client("sales.head@zoje.test").get(f"{V}sales/settings").status_code == 403
    # Finance records payments and reads invoices and reports organization-wide.
    finance = client("finance@zoje.test")
    assert finance.get(f"{V}sales/invoices").json()["count"] == total_i
    assert finance.get(f"{V}sales/reports/aging").status_code == 200
    assert finance.get(f"{V}sales/quotations").status_code == 403
    assert finance.post(f"{V}sales/quotations", {}, format="json").status_code == 403
    # Management reads reports only.
    boss = client("md@zoje.test")
    assert boss.get(f"{V}sales/reports/invoices").status_code == 200
    assert boss.get(f"{V}sales/invoices").status_code == 403
    # The Administrator holds nothing here.
    admin = client("admin@zoje.test")
    assert admin.get(f"{V}sales/parties").status_code == 403
    assert admin.get(f"{V}sales/reports/invoices").status_code == 403


def test_a_seeded_quotation_can_be_worked_with_through_the_services(tmp_path: Path) -> None:
    from orgflow.modules.sales import invoices, quotations

    seeded(tmp_path)
    module_services.set_module("sales", True, actor=SYSTEM_ACTOR)
    accepted = Quotation.objects.filter(status="accepted")[0]
    user = User.objects.get(email="intl.sales@zoje.test")
    made = invoices.create_from_quotation(accepted.pk, user=user)
    assert made.total == accepted.total
    sent = Quotation.objects.filter(status="sent")[0]
    assert quotations.accept(sent.pk, user=user).status == "accepted"
    next_number = quotations.create_quotation(
        {"party_id": str(sent.party_id), "lines": [{"description": "x", "unit_price": "1"}]},
        user=user,
    )
    assert next_number.number.endswith(f"{Quotation.objects.count():05d}")
