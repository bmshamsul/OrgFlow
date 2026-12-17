"""Customers and vendors: records, contacts, notes, documents and activity (SAL-10..14)."""

from decimal import Decimal as D
from typing import Any

import pytest

from orgflow.common.errors import NotFound, ValidationFailed
from orgflow.modules.files.interface import upload
from orgflow.modules.sales import invoices, parties, quotations
from orgflow.modules.sales.models import Party
from tests.sales_world import SalesWorld, V

pytestmark = pytest.mark.django_db
PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"


def make(sw: SalesWorld, **extra: object) -> Party:
    return parties.create_party({"name": "Beta Ltd", **extra}, user=sw.user("alice"))


def test_a_party_gets_a_code_defaults_and_the_audit_entry(sw: SalesWorld) -> None:
    from orgflow.modules.audit.models import AuditEntry

    made = make(
        sw, phone="+8801712345678", email="Info@Beta.example", country="bd", default_currency="usd"
    )
    assert made.code.startswith("PTY-") and made.is_customer and not made.is_vendor
    assert (made.phone, made.email, made.country, made.default_currency) == (
        "+8801712345678",
        "info@beta.example",
        "BD",
        "USD",
    )
    assert made.payment_terms_days == 30
    assert AuditEntry.objects.filter(action="sales_party.create", entity_id=str(made.pk)).exists()
    assert make(sw, name="Gamma").code != made.code


def test_one_record_can_be_customer_and_vendor_but_must_be_one_of_them(sw: SalesWorld) -> None:
    both = make(sw, is_vendor=True)
    assert both.is_customer and both.is_vendor
    with pytest.raises(ValidationFailed):
        make(sw, name="Nobody", is_customer=False, is_vendor=False)
    with pytest.raises(ValidationFailed):
        parties.update_party(
            both.pk, {"is_customer": False, "is_vendor": False}, user=sw.user("alice")
        )


@pytest.mark.parametrize(
    ("data", "field"),
    [
        ({"name": ""}, "name"),
        ({"email": "not-an-email"}, "email"),
        ({"phone": "0171234"}, "phone"),
        ({"country": "ZZ"}, "country"),
        ({"default_currency": "AAA"}, "default_currency"),
        ({"payment_terms_days": "400"}, "payment_terms_days"),
        ({"is_customer": "yes"}, "is_customer"),
        ({"code": "X"}, "code"),
    ],
)
def test_bad_party_input_is_refused(sw: SalesWorld, data: dict[str, Any], field: str) -> None:
    with pytest.raises(ValidationFailed) as caught:
        parties.create_party({"name": "Delta", **data}, user=sw.user("alice"))
    assert field in [d["field"] for d in caught.value.details]


def test_the_first_contact_is_primary_and_only_one_stays_primary(sw: SalesWorld) -> None:
    party = make(sw)
    user = sw.user("alice")
    first = parties.add_contact(party.pk, {"name": "Rahim", "phone": "+8801711111111"}, user=user)
    second = parties.add_contact(party.pk, {"name": "Karim", "is_primary": True}, user=user)
    first.refresh_from_db()
    assert not first.is_primary and second.is_primary
    parties.update_contact(party.pk, first.pk, {"is_primary": True}, user=user)
    assert list(party.contacts.filter(is_primary=True).values_list("name", flat=True)) == ["Rahim"]
    with pytest.raises(ValidationFailed):
        parties.update_contact(party.pk, first.pk, {"is_primary": False}, user=user)
    parties.delete_contact(party.pk, first.pk, user=user)
    assert party.contacts.get().is_primary  # the remaining contact takes over


def test_a_contact_on_a_document_cannot_be_removed_and_belongs_to_the_party(sw: SalesWorld) -> None:
    from orgflow.common.errors import DependencyViolation

    sw.exec()
    contact = parties.add_contact(sw.customer.pk, {"name": "Rahim"}, user=sw.user("alice"))
    sw.quote(contact_id=str(contact.pk))
    with pytest.raises(DependencyViolation):
        parties.delete_contact(sw.customer.pk, contact.pk, user=sw.user("alice"))
    stranger = make(sw, name="Other")
    with pytest.raises(ValidationFailed):
        sw.quote(party_id=str(stranger.pk), contact_id=str(contact.pk))
    with pytest.raises(NotFound):
        parties.update_contact(stranger.pk, contact.pk, {"name": "X"}, user=sw.user("alice"))


def test_an_inactive_customer_gets_no_new_documents_but_keeps_the_old(sw: SalesWorld) -> None:
    sw.exec()
    old = sw.quote()
    parties.update_party(sw.customer.pk, {"is_active": False}, user=sw.user("alice"))
    with pytest.raises(ValidationFailed):
        sw.quote()
    assert quotations.get_quotation(old.pk) is not None
    # An existing draft can still change without naming the inactive customer again.
    assert quotations.update_quotation(old.pk, {"notes": "ok"}, user=sw.user("dina")).notes == "ok"


# --- API and activity -------------------------------------------------------------------------


def test_the_party_api_lists_filters_and_shows_the_detail(sw: SalesWorld) -> None:
    sw.exec()
    vendor = make(sw, name="Paper Mill", is_customer=False, is_vendor=True, email="p@mill.example")
    client = sw.client("dina")
    everyone = client.get(f"{V}sales/parties").json()
    assert everyone["count"] == 2
    assert [p["name"] for p in client.get(f"{V}sales/parties?role=vendor").json()["results"]] == [
        "Paper Mill"
    ]
    assert [p["name"] for p in client.get(f"{V}sales/parties?role=customer").json()["results"]] == [
        "Acme Traders"
    ]
    assert client.get(f"{V}sales/parties?q=mill").json()["count"] == 1
    assert client.get(f"{V}sales/parties?q=BUY@ACME").json()["count"] == 1
    assert client.get(f"{V}sales/parties?role=other").status_code == 400
    assert client.get(f"{V}sales/parties?bogus=1").status_code == 400
    parties.update_party(vendor.pk, {"is_active": False}, user=sw.user("alice"))
    assert client.get(f"{V}sales/parties?active=false").json()["count"] == 1
    detail = client.get(f"{V}sales/parties/{sw.customer.pk}").json()
    assert (
        detail["name"] == "Acme Traders"
        and detail["contacts"] == []
        and "billing_address" in detail
    )
    assert client.get(f"{V}sales/parties/not-a-uuid").status_code == 404


def test_party_writes_over_the_api(sw: SalesWorld) -> None:
    sw.exec()
    client = sw.client("dina")
    made = client.post(
        f"{V}sales/parties",
        {"name": "Zeta", "billing_address": "Road 1, Dhaka", "is_vendor": True},
        format="json",
    )
    assert made.status_code == 201 and made.json()["is_vendor"]
    pid = made.json()["id"]
    assert (
        client.patch(f"{V}sales/parties/{pid}", {"website": "zeta.example"}, format="json").json()[
            "website"
        ]
        == "zeta.example"
    )
    contact = client.post(
        f"{V}sales/parties/{pid}/contacts", {"name": "Lina", "title": "Buyer"}, format="json"
    )
    assert contact.status_code == 201 and contact.json()["is_primary"]
    assert client.get(f"{V}sales/parties/{pid}").json()["primary_contact"]["name"] == "Lina"
    note = client.post(f"{V}sales/parties/{pid}/notes", {"body": "Met at the fair"}, format="json")
    assert note.status_code == 201
    assert (
        client.get(f"{V}sales/parties/{pid}/notes").json()["results"][0]["body"]
        == "Met at the fair"
    )
    assert (
        client.post(f"{V}sales/parties/{pid}/notes", {"body": " "}, format="json").status_code
        == 400
    )


def test_a_viewer_without_manage_cannot_write(sw: SalesWorld) -> None:
    sw.grant("carol", ("sales.party.view", "organization"))
    client = sw.client("carol")
    assert client.get(f"{V}sales/parties").status_code == 200
    assert client.post(f"{V}sales/parties", {"name": "X"}, format="json").status_code == 403
    assert (
        client.patch(f"{V}sales/parties/{sw.customer.pk}", {"name": "X"}, format="json").status_code
        == 403
    )
    assert (
        client.post(
            f"{V}sales/parties/{sw.customer.pk}/notes", {"body": "x"}, format="json"
        ).status_code
        == 403
    )


def test_activity_lists_documents_payments_notes_and_files_in_the_callers_scope(
    sw: SalesWorld,
) -> None:
    sw.exec("dina")
    sw.exec("carol")
    sw.grant("dina", ("sales.invoice.issue", "own"), ("sales.payment.record", "own"))
    parties.add_note(sw.customer.pk, {"body": "Called the buyer"}, user=sw.user("alice"))
    quote = sw.quote("dina")
    quotations.send(quote.pk, user=sw.user("dina"))
    inv = sw.issued("dina")
    invoices.record_payment(inv.pk, {"amount": "500", "method": "cash"}, user=sw.user("dina"))
    carols = sw.quote("carol")
    file = upload(
        user=sw.user("alice"), purpose="sales.party_document", filename="contract.pdf", content=PDF
    )
    assert (
        sw.client("alice")
        .post(
            f"{V}sales/parties/{sw.customer.pk}/documents", {"file_id": str(file.pk)}, format="json"
        )
        .status_code
        == 201
    )

    mine = sw.client("dina").get(f"{V}sales/parties/{sw.customer.pk}/activity").json()
    kinds = {e["kind"] for e in mine}
    assert {
        "quotation.draft",
        "quotation.sent",
        "invoice.issued",
        "payment.recorded",
        "note",
        "document",
    } <= kinds
    refs = {e["ref"]["number"] for e in mine if e["ref"]["type"] == "quotation"}
    assert refs == {quote.number}  # Carol's quotation is outside Dina's scope
    assert any("Payment of 500.00 BDT recorded" in e["title"] for e in mine)
    assert all(a["at"] >= b["at"] for a, b in zip(mine, mine[1:], strict=False))
    theirs = sw.client("carol").get(f"{V}sales/parties/{sw.customer.pk}/activity").json()
    assert {e["ref"]["number"] for e in theirs if e["ref"]["type"] == "quotation"} == {
        carols.number
    }
    assert not any(e["kind"].startswith(("invoice", "payment")) for e in theirs)


# --- documents (files) ------------------------------------------------------------------------


def test_party_documents_attach_list_download_and_remove(sw: SalesWorld) -> None:
    sw.exec()
    client = sw.client("dina")
    file = upload(
        user=sw.user("dina"), purpose="sales.party_document", filename="nda.pdf", content=PDF
    )
    url = f"{V}sales/parties/{sw.customer.pk}/documents"
    attached = client.post(url, {"file_id": str(file.pk)}, format="json")
    assert attached.status_code == 201 and attached.json()["name"] == "nda.pdf"
    assert [d["id"] for d in client.get(url).json()] == [str(file.pk)]
    assert client.get(f"{V}files/{file.pk}").status_code == 200
    # Someone who may not see customers cannot read the file.
    assert sw.client("carol").get(f"{V}files/{file.pk}").status_code == 404
    again = upload(
        user=sw.user("dina"), purpose="sales.party_document", filename="b.pdf", content=PDF
    )
    assert client.post(url, {"file_id": str(again.pk)}, format="json").status_code == 201
    assert client.delete(f"{url}/{file.pk}").status_code == 204
    assert client.delete(f"{url}/{file.pk}").status_code == 404
    assert [d["id"] for d in client.get(url).json()] == [str(again.pk)]
    assert client.get(f"{V}files/{file.pk}").status_code == 404  # retired: gone for everyone


def test_a_file_of_the_wrong_purpose_or_owner_cannot_be_attached(sw: SalesWorld) -> None:
    sw.exec()
    sw.exec("carol")
    quote = sw.quote("dina")
    wrong = upload(
        user=sw.user("dina"), purpose="sales.party_document", filename="a.pdf", content=PDF
    )
    url = f"{V}sales/quotations/{quote.pk}/documents"
    assert sw.client("dina").post(url, {"file_id": str(wrong.pk)}, format="json").status_code == 400
    good = upload(
        user=sw.user("dina"), purpose="sales.quotation_document", filename="a.pdf", content=PDF
    )
    # Another person cannot attach someone else's upload, nor to a quotation outside their scope.
    assert sw.client("carol").post(url, {"file_id": str(good.pk)}, format="json").status_code == 404
    assert sw.client("dina").post(url, {"file_id": str(good.pk)}, format="json").status_code == 201
    assert sw.client("dina").post(url, {"file_id": str(good.pk)}, format="json").status_code == 400
    assert sw.client("dina").post(url, {}, format="json").status_code == 400
    assert D("0") == 0


def test_quotation_and_invoice_documents_follow_the_document_scope(sw: SalesWorld) -> None:
    sw.exec("dina")
    sw.exec("carol")
    sw.grant("dina", ("sales.invoice.issue", "own"))
    quote, inv = sw.quote("dina"), sw.issued("dina")
    one = upload(
        user=sw.user("dina"), purpose="sales.quotation_document", filename="q.pdf", content=PDF
    )
    two = upload(
        user=sw.user("dina"), purpose="sales.invoice_document", filename="i.pdf", content=PDF
    )
    dina = sw.client("dina")
    assert (
        dina.post(
            f"{V}sales/quotations/{quote.pk}/documents", {"file_id": str(one.pk)}, format="json"
        ).status_code
        == 201
    )
    # An issued invoice still takes related documents (they are not part of the invoice).
    assert (
        dina.post(
            f"{V}sales/invoices/{inv.pk}/documents", {"file_id": str(two.pk)}, format="json"
        ).status_code
        == 201
    )
    carol = sw.client("carol")
    assert dina.get(f"{V}files/{one.pk}").status_code == 200
    assert dina.get(f"{V}files/{two.pk}").status_code == 200
    assert carol.get(f"{V}files/{one.pk}").status_code == 404
    assert carol.get(f"{V}files/{two.pk}").status_code == 404
    assert carol.get(f"{V}sales/quotations/{quote.pk}/documents").status_code == 404
    sw.grant("carol", ("sales.quotation.view", "organization"))
    assert sw.client("carol").get(f"{V}files/{one.pk}").status_code == 200
    assert (
        sw.client("carol").delete(f"{V}sales/quotations/{quote.pk}/documents/{one.pk}").status_code
        == 404
    )
