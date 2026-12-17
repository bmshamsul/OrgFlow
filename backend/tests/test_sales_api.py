"""Sales over HTTP: lists, scopes (404 outside them), the actions, the catalogue and settings,
Administrator and the module and feature gates."""

import datetime as dt
from typing import Any

import pytest

from orgflow.common import clock
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules import services as module_services
from orgflow.modules.sales import invoices, quotations
from tests.sales_world import SalesWorld, V, fetch_quotation

pytestmark = pytest.mark.django_db


def body(sw: SalesWorld, **extra: Any) -> dict[str, Any]:
    return sw.quotation_data(**extra)


def test_the_quotation_lifecycle_over_http(sw: SalesWorld) -> None:
    sw.exec()
    sw.grant(
        "dina",
        ("sales.invoice.issue", "own"),
        ("sales.payment.record", "own"),
        ("sales.invoice.void", "own"),
    )
    c = sw.client("dina")
    made = c.post(f"{V}sales/quotations", body(sw, notes="Hi"), format="json")
    assert made.status_code == 201, made.content
    q = made.json()
    assert q["number"] == "QUO-2031-00001" and q["total"] == "2300.00" and q["status"] == "draft"
    assert (
        q["can_edit"]
        and q["can_send"]
        and not q["can_accept"]
        and q["lines"][0]["tax_name"] == "VAT 15%"
    )
    qid = q["id"]
    assert (
        c.patch(f"{V}sales/quotations/{qid}", {"notes": "Changed"}, format="json").json()["notes"]
        == "Changed"
    )
    assert c.post(f"{V}sales/quotations/{qid}/send", {}, format="json").json()["status"] == "sent"
    # Once sent it is fixed.
    assert c.patch(f"{V}sales/quotations/{qid}", {"notes": "No"}, format="json").status_code == 409
    accepted = c.post(f"{V}sales/quotations/{qid}/accept", {"note": "Phone"}, format="json").json()
    assert accepted["status"] == "accepted" and accepted["can_convert"]
    assert [h["to_status"] for h in accepted["history"]].count("accepted") == 1
    invoice = c.post(f"{V}sales/quotations/{qid}/convert", {}, format="json")
    assert (
        invoice.status_code == 201
        and invoice.json()["source_quotation"]["number"] == "QUO-2031-00001"
    )
    iid = invoice.json()["id"]
    assert c.get(f"{V}sales/quotations/{qid}").json()["invoice"]["id"] == iid
    assert c.post(f"{V}sales/quotations/{qid}/convert", {}, format="json").status_code == 409
    issued = c.post(f"{V}sales/invoices/{iid}/issue", {}, format="json").json()
    assert (
        issued["number"] == "INV-2031-00001"
        and issued["status"] == "issued"
        and not issued["can_edit"]
    )
    assert issued["balance"] == "2300.00" and issued["can_record_payment"] and issued["can_void"]
    paid = c.post(
        f"{V}sales/invoices/{iid}/payments", {"amount": "2400", "method": "cash"}, format="json"
    )
    assert paid.status_code == 400 and paid.json()["error"]["details"][0]["code"] == "OVERPAYMENT"
    part = c.post(
        f"{V}sales/invoices/{iid}/payments",
        {"amount": "800", "method": "mobile", "reference": "bKash 1"},
        format="json",
    )
    assert part.status_code == 201 and part.json()["recorded_by"]["name"]
    detail = c.get(f"{V}sales/invoices/{iid}").json()
    assert (detail["status"], detail["paid_total"], detail["balance"]) == (
        "partly_paid",
        "800.00",
        "1500.00",
    )
    assert not detail["can_void"] and len(detail["payments"]) == 1
    undone = c.post(
        f"{V}sales/invoices/{iid}/payments/{part.json()['id']}/reverse",
        {"reason": "Wrong"},
        format="json",
    )
    assert undone.status_code == 201 and undone.json()["amount"] == "-800.00"
    assert c.get(f"{V}sales/invoices/{iid}/payments").json()[0]["is_reversed"] is True
    voided = c.post(
        f"{V}sales/invoices/{iid}/void", {"reason": "Customer left"}, format="json"
    ).json()
    assert voided["status"] == "void" and voided["void_reason"] == "Customer left"
    again = c.post(f"{V}sales/invoices/{iid}/copy", {}, format="json")
    assert (
        again.status_code == 201
        and again.json()["status"] == "draft"
        and again.json()["number"] == ""
    )
    assert c.delete(f"{V}sales/invoices/{again.json()['id']}").status_code == 204
    assert c.delete(f"{V}sales/invoices/{iid}").status_code == 409
    actions = set(AuditEntry.objects.values_list("action", flat=True))
    assert {
        "quotation.create",
        "quotation.send",
        "quotation.accept",
        "invoice.issue",
        "invoice.void",
        "invoice_payment.record",
        "invoice_payment.reverse",
        "invoice.delete",
    } <= actions


def test_lists_filter_and_page(sw: SalesWorld) -> None:
    sw.exec()
    sw.grant("dina", ("sales.invoice.issue", "own"))
    c = sw.client("dina")
    one = sw.quote()
    two = sw.quote()
    quotations.send(two.pk, user=sw.user("dina"))
    assert c.get(f"{V}sales/quotations").json()["count"] == 2
    assert c.get(f"{V}sales/quotations?status=sent").json()["results"][0]["id"] == str(two.pk)
    assert c.get(f"{V}sales/quotations?q=00001").json()["results"][0]["id"] == str(one.pk)
    assert c.get(f"{V}sales/quotations?q=acme").json()["count"] == 2
    assert (
        c.get(f"{V}sales/quotations?party={sw.customer.pk}&from=2031-03-03&to=2031-03-03").json()[
            "count"
        ]
        == 2
    )
    assert c.get(f"{V}sales/quotations?from=2031-04-01").json()["count"] == 0
    assert c.get(f"{V}sales/quotations?page_size=1").json()["results"].__len__() == 1
    assert c.get(f"{V}sales/quotations?status=weird").status_code == 400
    assert c.get(f"{V}sales/quotations?party=nope").status_code == 400
    sw.issued()
    sw.draft()
    listed = c.get(f"{V}sales/invoices").json()
    assert listed["count"] == 2 and {i["status"] for i in listed["results"]} == {"draft", "issued"}
    assert c.get(f"{V}sales/invoices?status=draft").json()["count"] == 1
    assert (
        c.get(f"{V}sales/invoices?status=issued").json()["results"][0]["number"] == "INV-2031-00001"
    )


def test_the_overdue_status_filter_and_days(
    sw: SalesWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    sw.exec()
    sw.grant("dina", ("sales.invoice.issue", "own"))
    inv = sw.issued()
    assert sw.client("dina").get(f"{V}sales/invoices?status=overdue").json()["count"] == 0
    monkeypatch.setattr(clock, "now", lambda: dt.datetime(2031, 4, 12, 8, tzinfo=dt.UTC))
    c = sw.client("dina")  # a new session: the first one has expired by now
    late = c.get(f"{V}sales/invoices?status=overdue").json()
    assert late["count"] == 1 and late["results"][0]["id"] == str(inv.pk)
    assert (
        late["results"][0]["status"],
        late["results"][0]["stored_status"],
        late["results"][0]["days_overdue"],
    ) == (
        "overdue",
        "issued",
        10,
    )
    assert c.get(f"{V}sales/invoices?status=issued").json()["count"] == 0


def test_scopes_other_peoples_documents_are_not_found(sw: SalesWorld) -> None:
    sw.exec("dina")
    sw.exec("carol")
    sw.grant("dina", ("sales.invoice.issue", "own"))
    q, inv = sw.quote("dina"), sw.issued("dina")
    carol = sw.client("carol")
    assert carol.get(f"{V}sales/quotations").json()["count"] == 0
    assert carol.get(f"{V}sales/invoices").json()["count"] == 0
    for method, url in (
        ("get", f"sales/quotations/{q.pk}"),
        ("patch", f"sales/quotations/{q.pk}"),
        ("post", f"sales/quotations/{q.pk}/send"),
        ("post", f"sales/quotations/{q.pk}/cancel"),
        ("get", f"sales/quotations/{q.pk}/pdf"),
        ("get", f"sales/invoices/{inv.pk}"),
        ("patch", f"sales/invoices/{inv.pk}"),
        ("get", f"sales/invoices/{inv.pk}/pdf"),
        ("get", f"sales/invoices/{inv.pk}/payments"),
        ("post", f"sales/invoices/{inv.pk}/copy"),
    ):
        response = getattr(carol, method)(f"{V}{url}", {}, format="json")
        assert response.status_code == 404, (method, url, response.status_code)
        assert response.json()["error"]["code"] == "NOT_FOUND"
    # A wider scope sees them, and a manager scope can change them.
    sw.grant(
        "carol", ("sales.quotation.view", "organization"), ("sales.invoice.view", "organization")
    )
    assert sw.client("carol").get(f"{V}sales/quotations/{q.pk}").status_code == 200
    assert sw.client("carol").get(f"{V}sales/invoices/{inv.pk}").status_code == 200
    assert (
        sw.client("carol")
        .patch(f"{V}sales/quotations/{q.pk}", {"notes": "x"}, format="json")
        .status_code
        == 404
    )


def test_a_department_scope_reaches_the_documents_of_its_people(sw: SalesWorld) -> None:
    sw.exec("dina")
    sw.quote("dina")  # Mobile, under Engineering
    sw.grant("alice", ("sales.quotation.view", "department"))  # Alice works in Engineering
    assert sw.client("alice").get(f"{V}sales/quotations").json()["count"] == 1
    sw.grant("bob", ("sales.quotation.view", "department"))  # Bob works in HR
    assert sw.client("bob").get(f"{V}sales/quotations").json()["count"] == 0


def test_the_snapshot_keeps_a_document_where_it_was_made(sw: SalesWorld) -> None:
    """A transfer of the salesperson does not move documents already made."""
    from orgflow.modules.people import interface as people

    sw.exec("dina")
    q = sw.quote("dina")
    people.transfer_employee(sw.emp("dina"), department_id=sw.w.departments["HR"].pk)
    sw.grant("bob", ("sales.quotation.view", "department"))
    assert sw.client("bob").get(f"{V}sales/quotations/{q.pk}").status_code == 404
    assert fetch_quotation(q.pk).department_id == sw.w.departments["Mobile"].pk


# --- permissions ------------------------------------------------------------------------------


def test_a_viewer_cannot_change_and_a_manager_cannot_issue_void_or_pay(sw: SalesWorld) -> None:
    sw.exec("dina")
    sw.grant(
        "carol", ("sales.quotation.view", "organization"), ("sales.invoice.view", "organization")
    )
    q = sw.quote("dina")
    inv = sw.draft("dina")
    carol, dina = sw.client("carol"), sw.client("dina")
    assert carol.post(f"{V}sales/quotations", body(sw), format="json").status_code == 403
    assert carol.post(f"{V}sales/quotations/{q.pk}/send", {}, format="json").status_code == 403
    assert carol.post(f"{V}sales/invoices", body(sw), format="json").status_code == 403
    assert dina.post(f"{V}sales/invoices/{inv.pk}/issue", {}, format="json").status_code == 403
    assert (
        dina.post(f"{V}sales/invoices/{inv.pk}/void", {"reason": "x"}, format="json").status_code
        == 403
    )
    assert (
        dina.post(
            f"{V}sales/invoices/{inv.pk}/payments", {"amount": "1", "method": "cash"}, format="json"
        ).status_code
        == 403
    )
    assert dina.get(f"{V}sales/reports/invoices").status_code == 403
    assert dina.get(f"{V}sales/settings").status_code == 403
    assert (
        dina.post(f"{V}sales/items", {"name": "X", "unit_price": "1"}, format="json").status_code
        == 403
    )
    assert (
        dina.post(f"{V}sales/tax-rates", {"name": "X", "percent": "1"}, format="json").status_code
        == 403
    )


def test_the_administrator_sees_no_sales_data(sw: SalesWorld) -> None:
    sw.exec("dina")
    q, inv = sw.quote("dina"), sw.draft("dina")
    admin = sw.client("dan")  # the Administrator role, no business permission
    for url in (
        "sales/parties",
        "sales/quotations",
        "sales/invoices",
        f"sales/quotations/{q.pk}",
        f"sales/invoices/{inv.pk}",
        f"sales/parties/{sw.customer.pk}",
        f"sales/parties/{sw.customer.pk}/activity",
        "sales/reports/quotations",
        "sales/reports/aging",
        "sales/settings",
        "sales/items",
        "sales/tax-rates",
    ):
        assert admin.get(f"{V}{url}").status_code == 403, url
    held = admin.get(f"{V}me").json()["permissions"]
    assert not [
        code
        for code in (held if isinstance(held, dict) else [p["code"] for p in held])
        if code.startswith("sales.")
    ]


def test_no_sales_permission_is_in_the_administrator_baseline() -> None:
    from orgflow.modules.accounts.baseline import ADMINISTRATOR_BASELINE, ORGANIZATION_ONLY
    from orgflow.modules.modules.interface import current

    codes = {p.code for p in current().registry.get("sales").permissions}
    assert len(codes) == 13 and not codes & set(ADMINISTRATOR_BASELINE)
    assert {
        "sales.party.view",
        "sales.party.manage",
        "sales.item.manage",
        "sales.tax.manage",
        "sales.settings.manage",
    } <= set(ORGANIZATION_ONLY)
    assert not any(p.sensitive for p in current().registry.get("sales").permissions)


def test_organization_only_permissions_cannot_be_granted_narrower(sw: SalesWorld) -> None:
    from orgflow.common.errors import ValidationFailed
    from orgflow.modules.accounts import roles

    with pytest.raises(ValidationFailed):
        roles.create_role(
            {"name": "Narrow", "grants": [{"permission": "sales.party.view", "scope": "own"}]},
            actor=sw.w.fresh("dan"),
        )


# --- the catalogue and the settings -----------------------------------------------------------


def test_items_and_tax_rates_are_read_by_document_makers_and_changed_by_managers(
    sw: SalesWorld,
) -> None:
    sw.exec("dina")
    dina = sw.client("dina")
    items = dina.get(f"{V}sales/items").json()
    assert {i["name"] for i in items["results"]} == {"Design work", "Laptop"}
    assert {t["name"] for t in dina.get(f"{V}sales/tax-rates").json()} == {"VAT 15%", "VAT 5%"}
    assert dina.get(f"{V}sales/items?kind=product").json()["count"] == 1
    assert dina.get(f"{V}sales/items?q=des").json()["count"] == 1
    assert dina.get(f"{V}sales/items?include_inactive=true").json()["count"] == 2
    assert sw.client("carol").get(f"{V}sales/items").status_code == 403
    assert sw.client("carol").get(f"{V}sales/tax-rates").status_code == 403
    sw.grant("bob", ("sales.item.manage", "organization"), ("sales.tax.manage", "organization"))
    bob = sw.client("bob")
    made = bob.post(
        f"{V}sales/items",
        {"name": "Hosting", "unit": "Month", "unit_price": "500", "kind": "service"},
        format="json",
    )
    assert (
        made.status_code == 201
        and made.json()["code"].startswith("ITM-")
        and made.json()["unit"] == "month"
    )
    assert (
        bob.patch(
            f"{V}sales/items/{made.json()['id']}",
            {"unit_price": "550", "is_active": False},
            format="json",
        ).json()["unit_price"]
        == "550.00"
    )
    assert (
        bob.get(f"{V}sales/items").json()["count"] == 2
    )  # a manager reading without the flag: inactive hidden
    assert bob.get(f"{V}sales/items?include_inactive=true").json()["count"] == 3
    assert bob.get(f"{V}sales/items/{made.json()['id']}").status_code == 200
    assert bob.delete(f"{V}sales/items/{made.json()['id']}").status_code == 204
    rate = bob.post(f"{V}sales/tax-rates", {"name": "Zero", "percent": "0"}, format="json")
    assert rate.status_code == 201 and rate.json()["in_use"] is False
    assert (
        bob.post(f"{V}sales/tax-rates", {"name": "zero", "percent": "1"}, format="json").status_code
        == 409
    )
    assert (
        bob.post(
            f"{V}sales/tax-rates", {"name": "Big", "percent": "101"}, format="json"
        ).status_code
        == 400
    )
    assert bob.delete(f"{V}sales/tax-rates/{sw.vat15.pk}").status_code == 409  # on an item
    assert bob.delete(f"{V}sales/tax-rates/{rate.json()['id']}").status_code == 204


def test_changing_a_tax_rate_or_an_item_leaves_documents_alone(sw: SalesWorld) -> None:
    from orgflow.modules.sales import config

    sw.exec()
    q = sw.quote()
    config.update_tax_rate(sw.vat15.pk, {"percent": "10"})
    config.update_item(sw.design.pk, {"unit_price": "5000", "name": "Design"})
    line = fetch_quotation(q.pk).lines.get()
    assert (line.tax_percent, line.unit_price, line.description, q.total) == (
        15,
        1000,
        "Design work",
        2300,
    )
    assert sw.client("dina").get(f"{V}sales/quotations/{q.pk}").json()["total"] == "2300.00"


def test_settings_round_trip_and_the_example_number(sw: SalesWorld) -> None:
    sw.grant("bob", ("sales.settings.manage", "organization"))
    c = sw.client("bob")
    first = c.get(f"{V}sales/settings").json()
    assert (
        first["quotation_prefix"] == "QUO" and first["example_invoice_number"] == "INV-2031-00001"
    )
    changed = c.patch(
        f"{V}sales/settings",
        {
            "invoice_prefix": "bill",
            "number_width": 6,
            "company_name": "Meghna",
            "company_phone": "+8801712345678",
            "company_email": "a@b.example",
        },
        format="json",
    ).json()
    assert (
        changed["example_invoice_number"] == "BILL-2031-000001"
        and changed["company_name"] == "Meghna"
    )
    assert c.patch(f"{V}sales/settings", {"company_phone": "123"}, format="json").status_code == 400
    assert c.patch(f"{V}sales/settings", {"nope": 1}, format="json").status_code == 400
    assert AuditEntry.objects.filter(action="sales_settings.update").count() == 1


# --- gates ------------------------------------------------------------------------------------


def test_everything_is_blocked_while_sales_or_a_feature_is_off(sw: SalesWorld) -> None:
    sw.exec()
    q = sw.quote()
    c = sw.client("dina")
    module_services.set_feature("sales.invoices", False, actor=SYSTEM_ACTOR)
    blocked = c.get(f"{V}sales/invoices")
    assert blocked.status_code == 403 and blocked.json()["error"]["code"] == "FEATURE_DISABLED"
    assert c.post(f"{V}sales/quotations/{q.pk}/convert", {}, format="json").status_code == 403
    assert c.get(f"{V}sales/quotations").status_code == 200
    module_services.set_feature("sales.invoices", True, actor=SYSTEM_ACTOR)
    module_services.set_feature("sales.quotations", False, actor=SYSTEM_ACTOR)
    assert c.get(f"{V}sales/quotations/{q.pk}").status_code == 403
    assert c.get(f"{V}sales/parties").status_code == 200
    module_services.set_feature("sales.quotations", True, actor=SYSTEM_ACTOR)
    module_services.set_module("sales", False, actor=SYSTEM_ACTOR)
    for url in (
        "sales/parties",
        "sales/quotations",
        "sales/invoices",
        "sales/items",
        "sales/reports/aging",
    ):
        response = c.get(f"{V}{url}")
        assert (
            response.status_code == 403 and response.json()["error"]["code"] == "MODULE_DISABLED"
        ), url


def test_the_features_depend_on_customers(sw: SalesWorld) -> None:
    from orgflow.common.errors import DependencyViolation

    with pytest.raises(DependencyViolation):
        module_services.set_feature("sales.parties", False, actor=SYSTEM_ACTOR)


def test_files_follow_the_module_gate(sw: SalesWorld) -> None:
    from orgflow.modules.files.interface import upload

    sw.exec()
    PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"
    file = upload(
        user=sw.user("dina"), purpose="sales.quotation_document", filename="a.pdf", content=PDF
    )
    q = sw.quote()
    c = sw.client("dina")
    assert (
        c.post(
            f"{V}sales/quotations/{q.pk}/documents", {"file_id": str(file.pk)}, format="json"
        ).status_code
        == 201
    )
    module_services.set_feature("sales.quotations", False, actor=SYSTEM_ACTOR)
    assert c.get(f"{V}files/{file.pk}").status_code == 403
    module_services.set_feature("sales.quotations", True, actor=SYSTEM_ACTOR)
    assert c.get(f"{V}files/{file.pk}").status_code == 200
    from orgflow.common.errors import FeatureDisabled

    module_services.set_feature("sales.quotations", False, actor=SYSTEM_ACTOR)
    with pytest.raises(FeatureDisabled):
        upload(
            user=sw.user("dina"), purpose="sales.quotation_document", filename="b.pdf", content=PDF
        )
    assert invoices is not None
