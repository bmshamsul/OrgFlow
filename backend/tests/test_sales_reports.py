"""Quotation and invoice reports, receivables aging and CSV export (RPT-08, RPT-09)."""

import csv
import datetime as dt
import io
from typing import Any

import pytest

from orgflow.common import clock
from orgflow.modules.sales import invoices, quotations
from tests.sales_world import MONDAY, SalesWorld, V

pytestmark = pytest.mark.django_db
REPORT = ("sales.report.view", "organization")


def at(monkeypatch: pytest.MonkeyPatch, days: int) -> None:
    moment = dt.datetime.combine(MONDAY + dt.timedelta(days=days), dt.time(8), tzinfo=dt.UTC)
    monkeypatch.setattr(clock, "now", lambda: moment)


def issue_on(
    sw: SalesWorld, monkeypatch: pytest.MonkeyPatch, days: int, who: str = "dina", **extra: Any
) -> Any:
    """An invoice issued ``days`` from the fixed Monday, due the same day (no terms)."""
    at(monkeypatch, days)
    made = sw.draft(who, payment_terms_days=0, **extra)
    made = invoices.issue(made.pk, user=sw.user(who))
    at(monkeypatch, 0)
    return made


@pytest.fixture
def staffed(sw: SalesWorld) -> SalesWorld:
    for who in ("dina", "carol"):
        sw.exec(who)
        sw.grant(who, ("sales.invoice.issue", "own"), ("sales.payment.record", "own"))
    sw.grant("bob", REPORT)
    return sw


def rows(response: Any) -> dict[tuple[str, str], dict[str, Any]]:
    return {(r["label"], r["currency"]): r for r in response.json()["rows"]}


# --- quotations -------------------------------------------------------------------------------


def test_quotation_report_by_status_owner_and_month_with_rates(staffed: SalesWorld) -> None:
    sw = staffed
    user = sw.user("dina")
    sent = sw.quote("dina")
    quotations.send(sent.pk, user=user)
    declined = sw.quote("dina")
    quotations.send(declined.pk, user=user)
    quotations.decline(declined.pk, user=user)
    converted = sw.accepted("dina")
    invoices.create_from_quotation(converted.pk, user=user)
    sw.accepted("carol")
    sw.quote("carol")  # a draft: in the counts, not in the rates
    client = sw.client("bob")
    by_status = client.get(f"{V}sales/reports/quotations").json()
    counts = {r["key"]: r["count"] for r in by_status["rows"]}
    assert counts == {"draft": 1, "sent": 1, "declined": 1, "accepted": 1, "converted": 1}
    # Four quotations were sent and answered or are waiting; two of them were accepted (one of
    # those is already an invoice).
    assert by_status["summary"] == {
        "count": 5,
        "sent": 4,
        "accepted": 2,
        "converted": 1,
        "acceptance_rate": "50.0",
        "conversion_rate": "25.0",
    }
    assert by_status["totals"] == [{"currency": "BDT", "count": 5, "total": "11500.00"}]
    by_owner = rows(client.get(f"{V}sales/reports/quotations?group=owner"))
    assert by_owner[("Dina", "BDT")]["count"] == 3 and by_owner[("Carol", "BDT")]["count"] == 2
    by_month = client.get(f"{V}sales/reports/quotations?group=month").json()["rows"]
    assert [(r["label"], r["count"]) for r in by_month] == [("2031-03", 5)]


def test_rates_are_zero_when_nothing_was_sent(staffed: SalesWorld) -> None:
    staffed.quote("dina")
    summary = staffed.client("bob").get(f"{V}sales/reports/quotations").json()["summary"]
    assert (summary["sent"], summary["acceptance_rate"], summary["conversion_rate"]) == (
        0,
        "0.0",
        "0.0",
    )


def test_report_filters_and_period(staffed: SalesWorld) -> None:
    sw = staffed
    sw.quote("dina")
    sw.quote("carol")
    client = sw.client("bob")
    base = f"{V}sales/reports/quotations"
    assert client.get(f"{base}?owner={sw.emp('carol')}").json()["summary"]["count"] == 1
    plant = sw.w.branches["Plant"].pk
    assert client.get(f"{base}?branch={plant}").json()["summary"]["count"] == 1
    assert client.get(f"{base}?from=2032-01-01&to=2032-12-31").json()["summary"]["count"] == 0
    assert client.get(f"{base}?from=2031-05-01&to=2031-01-01").status_code == 400
    assert client.get(f"{base}?from=2020-01-01&to=2031-12-31").status_code == 400
    assert client.get(f"{base}?group=nope").status_code == 400
    assert client.get(f"{base}?surprise=1").status_code == 400


# --- invoices ---------------------------------------------------------------------------------


def test_invoice_report_by_status_customer_and_month(
    staffed: SalesWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    sw = staffed
    paid = issue_on(sw, monkeypatch, -3)
    invoices.record_payment(
        paid.pk,
        {"amount": "2300", "method": "cash", "paid_on": "2031-02-28"},
        user=sw.user("dina"),
    )
    part = issue_on(sw, monkeypatch, 0, who="carol")
    invoices.record_payment(part.pk, {"amount": "300", "method": "cash"}, user=sw.user("carol"))
    issue_on(sw, monkeypatch, -40)
    voided = issue_on(sw, monkeypatch, 0)
    sw.grant("dina", ("sales.invoice.void", "own"))
    invoices.void(voided.pk, {"reason": "x"}, user=sw.user("dina"))
    sw.draft("dina")  # drafts are not in reports
    client = sw.client("bob")
    data = client.get(f"{V}sales/reports/invoices").json()
    by_status = {r["key"]: r for r in data["rows"]}
    assert set(by_status) == {"paid", "partly_paid", "overdue", "void"}
    assert by_status["paid"]["balance"] == "0.00"
    assert by_status["partly_paid"]["balance"] == "2000.00"
    assert by_status["overdue"]["balance"] == "2300.00" and by_status["void"]["balance"] == "0.00"
    totals = data["totals"][0]  # void invoices are neither receivables nor sales
    assert (
        totals["count"],
        totals["total"],
        totals["paid"],
        totals["balance"],
        totals["overdue"],
    ) == (3, "6900.00", "2600.00", "4300.00", "2300.00")
    by_customer = client.get(f"{V}sales/reports/invoices?group=customer").json()["rows"]
    assert [(r["label"], r["count"]) for r in by_customer] == [("Acme Traders", 4)]
    months = client.get(f"{V}sales/reports/invoices?group=month").json()["rows"]
    assert {r["label"] for r in months} == {"2031-01", "2031-02", "2031-03"}


def test_amounts_of_different_currencies_are_never_added(
    staffed: SalesWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    sw = staffed
    issue_on(sw, monkeypatch, 0)
    issue_on(sw, monkeypatch, 0, currency="USD")
    data = sw.client("bob").get(f"{V}sales/reports/invoices").json()
    assert sorted((t["currency"], t["total"]) for t in data["totals"]) == [
        ("BDT", "2300.00"),
        ("USD", "2300.00"),
    ]
    aging = sw.client("bob").get(f"{V}sales/reports/aging").json()
    assert sorted(t["currency"] for t in aging["totals"]) == ["BDT", "USD"]


# --- aging ------------------------------------------------------------------------------------


def test_aging_buckets_and_receivables_per_customer(
    staffed: SalesWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    from orgflow.modules.sales import parties

    sw = staffed
    other = parties.create_party({"name": "Beta Ltd"}, user=sw.user("alice"))
    # Due dates relative to today (2031-03-03): not yet due (5 days ahead, today), then 1 and 30,
    # 31 and 60, 61 and 90 days late, then 91 and 400 days late.
    for offset in (5, 0, -1, -30, -31, -60, -61, -90, -91, -400):
        issue_on(sw, monkeypatch, offset)
    part = issue_on(sw, monkeypatch, -10, party_id=str(other.pk))
    invoices.record_payment(
        part.pk,
        {"amount": "1000", "method": "cash", "paid_on": "2031-02-21"},
        user=sw.user("dina"),
    )
    done = issue_on(sw, monkeypatch, -50, party_id=str(other.pk))
    invoices.record_payment(
        done.pk,
        {"amount": "2300", "method": "cash", "paid_on": "2031-01-20"},
        user=sw.user("dina"),
    )
    data = sw.client("bob").get(f"{V}sales/reports/aging").json()
    assert [b["key"] for b in data["buckets"]] == [
        "current",
        "d1_30",
        "d31_60",
        "d61_90",
        "d90_plus",
    ]
    total = data["totals"][0]
    assert total["invoices"] == 11 and total["total"] == "24300.00"
    assert (total["current"], total["d1_30"], total["d31_60"]) == ("4600.00", "5900.00", "4600.00")
    assert (total["d61_90"], total["d90_plus"]) == ("4600.00", "4600.00")
    customers = {c["party"]["name"]: c for c in data["customers"]}
    assert customers["Acme Traders"]["total"] == "23000.00"
    assert customers["Acme Traders"]["invoices"] == 10
    assert (
        customers["Beta Ltd"]["total"] == "1300.00" and customers["Beta Ltd"]["d1_30"] == "1300.00"
    )
    assert [c["party"]["name"] for c in data["customers"]] == ["Acme Traders", "Beta Ltd"]
    assert data["as_of"] == "2031-03-03"


def test_aging_ignores_drafts_void_and_paid(
    staffed: SalesWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    sw = staffed
    sw.draft("dina")
    done = issue_on(sw, monkeypatch, -5)
    invoices.record_payment(
        done.pk,
        {"amount": "2300", "method": "cash", "paid_on": "2031-02-26"},
        user=sw.user("dina"),
    )
    sw.grant("dina", ("sales.invoice.void", "own"))
    gone = issue_on(sw, monkeypatch, -5)
    invoices.void(gone.pk, {"reason": "x"}, user=sw.user("dina"))
    data = sw.client("bob").get(f"{V}sales/reports/aging").json()
    assert data["totals"] == [] and data["customers"] == []


# --- sales ------------------------------------------------------------------------------------


def test_sales_by_month_and_by_item(staffed: SalesWorld, monkeypatch: pytest.MonkeyPatch) -> None:
    sw = staffed
    issue_on(sw, monkeypatch, 0, discount_type="amount", discount_value="100")
    issue_on(sw, monkeypatch, -40, lines=[{"item_id": str(sw.laptop.pk), "quantity": "2"}])
    issue_on(
        sw,
        monkeypatch,
        0,
        lines=[
            {"item_id": str(sw.design.pk), "quantity": "1"},
            {"description": "Courier", "quantity": "1", "unit_price": "50"},
        ],
    )
    gone = issue_on(sw, monkeypatch, 0)
    sw.grant("dina", ("sales.invoice.void", "own"))
    invoices.void(gone.pk, {"reason": "x"}, user=sw.user("dina"))
    client = sw.client("bob")
    months = rows(client.get(f"{V}sales/reports/sales"))
    assert months[("2031-01", "BDT")]["total"] == "120000.00"
    march = months[("2031-03", "BDT")]
    # 2 x 1000 less a 100 discount (tax 285) and 1 x 1000 plus a 50 courier line (tax 150).
    assert (march["invoices"], march["subtotal"], march["discount"], march["tax"]) == (
        2,
        "3050.00",
        "100.00",
        "435.00",
    )
    assert march["total"] == "3385.00"
    items = rows(client.get(f"{V}sales/reports/sales?group=item"))
    design = items[("Design work", "BDT")]
    assert (design["amount"], design["invoices"]) == ("2900.00", 2)  # before tax; void left out
    assert items[("Laptop", "BDT")]["amount"] == "120000.00"
    assert items[("Laptop", "BDT")]["quantity"] == "2.000"
    assert items[("Other lines (no item)", "BDT")]["amount"] == "50.00"


# --- scopes, permissions and gates ------------------------------------------------------------


def test_reports_reach_only_the_documents_in_the_report_scope(
    staffed: SalesWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    from orgflow.modules.accounts.authorization import forget
    from orgflow.modules.accounts.models import RoleAssignmentTarget, UserRole

    sw = staffed
    issue_on(sw, monkeypatch, 0, who="dina")
    issue_on(sw, monkeypatch, 0, who="carol")
    sw.quote("dina")
    sw.quote("carol")
    sw.grant("alice", ("sales.report.view", "branch"))
    assignment = UserRole.objects.get(
        user=sw.w.users["alice"], role__grants__permission__code="sales.report.view"
    )
    RoleAssignmentTarget.objects.create(
        assignment=assignment, kind="branch", branch=sw.w.branches["HQ"]
    )
    forget(sw.w.users["alice"])
    client = sw.client("alice")  # HQ holds Dina's documents; the Plant holds Carol's
    assert client.get(f"{V}sales/reports/quotations").json()["summary"]["count"] == 1
    assert client.get(f"{V}sales/reports/invoices").json()["totals"][0]["count"] == 1
    assert client.get(f"{V}sales/reports/aging").json()["totals"][0]["invoices"] == 1


def test_reports_need_the_permission_and_the_feature(sw: SalesWorld) -> None:
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services

    sw.exec()
    assert sw.client("dina").get(f"{V}sales/reports/quotations").status_code == 403
    sw.grant("bob", REPORT)
    assert sw.client("bob").get(f"{V}sales/reports/quotations").status_code == 200
    module_services.set_feature("sales.reports", False, actor=SYSTEM_ACTOR)
    response = sw.client("bob").get(f"{V}sales/reports/quotations")
    assert response.status_code == 403 and response.json()["error"]["code"] == "FEATURE_DISABLED"
    assert sw.client("dina").get(f"{V}sales/quotations").status_code == 200  # documents stay


# --- CSV --------------------------------------------------------------------------------------


@pytest.mark.parametrize("kind", ["quotations", "invoices", "aging", "sales"])
def test_every_report_exports_as_csv(
    staffed: SalesWorld, monkeypatch: pytest.MonkeyPatch, kind: str
) -> None:
    sw = staffed
    issue_on(sw, monkeypatch, -3)
    sw.quote("dina")
    response = sw.client("bob").get(f"{V}sales/reports/export?report={kind}&from=2031-01-01")
    assert response.status_code == 200 and response["Content-Type"].startswith("text/csv")
    assert response["Content-Disposition"].startswith(f'attachment; filename="sales-{kind}-')
    assert response["X-Content-Type-Options"] == "nosniff"
    table = list(csv.reader(io.StringIO(response.content.decode())))
    assert len(table) >= 2 and all(len(r) == len(table[0]) for r in table)


def test_csv_cells_that_a_spreadsheet_could_run_are_neutralized(
    staffed: SalesWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    from orgflow.modules.sales import parties

    sw = staffed
    evil = parties.create_party(
        {"name": '=HYPERLINK("http://evil.example","x")'}, user=sw.user("alice")
    )
    plus = parties.create_party({"name": "+SUM(1,1)"}, user=sw.user("alice"))
    for party in (evil, plus):
        issue_on(sw, monkeypatch, -1, party_id=str(party.pk))
    for query in ("report=invoices&group=customer", "report=aging"):
        text = sw.client("bob").get(f"{V}sales/reports/export?{query}").content.decode()
        names = [row[0] for row in csv.reader(io.StringIO(text))][1:]
        assert any(n.startswith("'=HYPERLINK(") for n in names) and "'+SUM(1,1)" in names
        assert not any(n.startswith(("=", "+", "-", "@")) for n in names)


def test_export_needs_a_known_report(staffed: SalesWorld) -> None:
    client = staffed.client("bob")
    assert client.get(f"{V}sales/reports/export").status_code == 400
    assert client.get(f"{V}sales/reports/export?report=payroll").status_code == 400
