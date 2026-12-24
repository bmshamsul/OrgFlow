"""Salary payment files (delivery B, PO decision 2026-12-24): exact rendering of every layout
type, who may export, which run may be exported, the payment method of each employee with a
second person's approval, masking and the audit trail."""

import datetime as dt
import json
from decimal import Decimal
from typing import Any

import pytest

from orgflow.common.errors import ValidationFailed
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.payroll import payment_methods, payment_render, payment_setup, runs
from orgflow.modules.payroll.models import (
    EmployeePaymentMethod,
    PaymentFileExport,
    PaymentInstitution,
    PaymentMethodChange,
)
from tests.pay_world import OFFICER, PayWorld, V

D = Decimal
EXPORT = ("payroll.payment_file.export", "organization")
APPROVE = ("payroll.salary.approve", "organization")
CTX = {
    "company": "Acme Ltd",
    "run_period": "2031-02",
    "currency": "BDT",
    "date": dt.date(2031, 3, 3),
}


def spec(applies_to: str = "bank", **extra: Any) -> dict[str, Any]:
    base = {
        "file_type": "csv",
        "header_row": True,
        "columns": [
            {"field": "account_number", "label": "Account"},
            {"field": "account_name", "label": "Name"},
            {"field": "amount", "label": "Amount"},
        ],
    }
    return payment_render.normalize_spec({**base, **extra}, applies_to)


def row(
    code: str = "E1", name: str = "Rahim Uddin", amount: str = "1234.5", **extra: Any
) -> dict[str, Any]:
    return {
        "serial": 1,
        "employee_code": code,
        "employee_name": name,
        "account_name": name,
        "account_number": "0000-DEMO-0001",
        "routing_number": "123456789",
        "bank_name": "Demo Bank",
        "branch_name": "Main",
        "wallet_number": "+8801700000001",
        "wallet_provider": "bKash",
        "amount": D(amount),
        **extra,
    }


def text(rendered: payment_render.Rendered) -> str:
    assert not rendered.problems, rendered.problems
    return rendered.content.decode()


# --- rendering ----------------------------------------------------------------------------------


def test_csv_with_header_and_crlf_is_exact() -> None:
    out = text(payment_render.render(spec(), [row(), row("E2", "Karima Begum", "10")], CTX))
    assert out == (
        "Account,Name,Amount\r\n"
        "0000-DEMO-0001,Rahim Uddin,1234.50\r\n"
        "0000-DEMO-0001,Karima Begum,10.00\r\n"
    )


def test_lf_line_ending_no_header_and_quoting_rules() -> None:
    minimal = spec(header_row=False, line_ending="lf")
    out = text(payment_render.render(minimal, [row(name="Uddin, Rahim")], CTX))
    assert out == '0000-DEMO-0001,"Uddin, Rahim",1234.50\n'
    every = spec(header_row=False, quote="all")
    assert text(payment_render.render(every, [row()], CTX)) == (
        '"0000-DEMO-0001","Rahim Uddin","1234.50"\r\n'
    )
    plain = spec(header_row=False, quote="none")
    refused = payment_render.render(plain, [row(name="Uddin, Rahim")], CTX)
    assert [p.code for p in refused.problems] == ["BAD_VALUE"] and refused.content == b""


def test_a_formula_in_free_text_is_neutralized_but_numbers_are_not_touched() -> None:
    out = text(payment_render.render(spec(header_row=False), [row(name="=SUM(A1)")], CTX))
    assert out == "0000-DEMO-0001,'=SUM(A1),1234.50\r\n"
    wallet = payment_render.normalize_spec(
        {"columns": [{"field": "wallet_number_intl"}, {"field": "wallet_number"}]},
        "mobile_wallet",
    )
    assert text(payment_render.render(wallet, [row()], CTX)).splitlines()[1] == (
        "+8801700000001,01700000001"
    )


def test_amount_and_date_formats() -> None:
    fmt = spec(
        header_row=False,
        amount={"decimals": 2, "thousands": ",", "decimal_mark": "."},
        separator="|",
        columns=[
            {"field": "amount"},
            {"field": "constant", "text": "{date} {run_period} {currency} {company}"},
        ],
        date_format="DD/MM/YYYY",
        quote="none",
    )
    out = text(payment_render.render(fmt, [row(amount="1234567.895")], CTX))
    assert out == "1,234,567.90|03/03/2031 2031-02 BDT Acme Ltd\r\n"
    euro = spec(
        header_row=False,
        amount={"decimals": 0, "thousands": ".", "decimal_mark": ","},
        columns=[{"field": "amount"}],
    )
    assert text(payment_render.render(euro, [row(amount="1234567.5")], CTX)) == "1.234.568\r\n"


def test_fixed_width_pads_aligns_and_writes_header_and_trailer_placeholders() -> None:
    fixed = payment_render.normalize_spec(
        {
            "file_type": "fixed_width",
            "header_row": False,
            "date_format": "YYYYMMDD",
            "header_text": "H|{company}|{date}|{count}",
            "trailer_text": "T|{count}|{total}|{debit_account}",
            "debit_account": "9988",
            "columns": [
                {"field": "account_number", "width": 16},
                {"field": "employee_name", "width": 14},
                {"field": "amount", "width": 10, "align": "right", "pad": "0"},
                {"field": "reference", "width": 14, "text": "Salary {run_period}"},
            ],
        },
        "bank",
    )
    out = text(payment_render.render(fixed, [row(), row("E2", "Karima", "10")], CTX))
    assert out.split("\r\n") == [
        "H|Acme Ltd|20310303|2",
        "0000-DEMO-0001  Rahim Uddin   0001234.50Salary 2031-02",
        "0000-DEMO-0001  Karima        0000010.00Salary 2031-02",
        "T|2|1244.50|9988",
        "",
    ]


def test_fixed_width_refuses_a_value_that_does_not_fit_and_lists_who() -> None:
    fixed = payment_render.normalize_spec(
        {"file_type": "fixed_width", "columns": [{"field": "employee_name", "width": 5}]}, "bank"
    )
    rendered = payment_render.render(fixed, [row(), row("E2", "Ann", "1")], CTX)
    assert rendered.content == b""
    assert [(p.name, p.code) for p in rendered.problems] == [("E1 Rahim Uddin", "TOO_LONG")]


def test_ascii_encoding_refuses_other_characters() -> None:
    plain = spec(encoding="ascii")
    rendered = payment_render.render(plain, [row(name="রহিম")], CTX)
    assert rendered.problems and rendered.problems[0].code == "NOT_ASCII"


def test_a_layout_is_checked_when_it_is_saved() -> None:
    with pytest.raises(ValidationFailed):
        payment_render.normalize_spec({"columns": [{"field": "bogus"}]}, "bank")
    with pytest.raises(ValidationFailed):
        payment_render.normalize_spec(
            {"header_text": "{nope}", "columns": [{"field": "amount"}]}, "any"
        )
    with pytest.raises(ValidationFailed):
        payment_render.normalize_spec({"columns": [{"field": "wallet_number"}]}, "bank")
    with pytest.raises(ValidationFailed):
        payment_render.normalize_spec(
            {"file_type": "fixed_width", "columns": [{"field": "amount"}]}, "any"
        )
    with pytest.raises(ValidationFailed):
        payment_render.normalize_spec({"columns": []}, "any")


# --- world --------------------------------------------------------------------------------------


def make_world(pw: PayWorld) -> tuple[Any, dict[str, PaymentInstitution]]:
    org = {
        "bank": PaymentInstitution.objects.create(
            kind="bank", name="Demo Bank", routing_number="123456789"
        ),
        "bank2": PaymentInstitution.objects.create(kind="bank", name="Other Bank"),
        "bkash": PaymentInstitution.objects.create(kind="wallet", name="bKash"),
    }
    start = dt.date(2030, 1, 1)
    EmployeePaymentMethod.objects.create(
        employee=pw.emp("dina"),
        kind="bank",
        institution=org["bank"],
        account_name="Dina D",
        account_number="0000-DEMO-1111",
        effective_from=start,
    )
    EmployeePaymentMethod.objects.create(
        employee=pw.emp("carol"),
        kind="mobile_wallet",
        institution=org["bkash"],
        wallet_number="+8801700000002",
        effective_from=start,
    )
    EmployeePaymentMethod.objects.create(
        employee=pw.emp("alice"),
        kind="bank",
        institution=org["bank2"],
        account_name="Alice A",
        account_number="0000-DEMO-3333",
        effective_from=start,
    )
    EmployeePaymentMethod.objects.create(employee=pw.emp("bob"), kind="cash", effective_from=start)
    # Fin has none.
    run = pw.new_run()
    runs.finalize_run(run.pk)
    return run, org


def layout(client: Any, name: str, applies_to: str, **extra: Any) -> dict[str, Any]:
    columns = {
        "bank": [
            {"field": "account_number"},
            {"field": "account_name"},
            {"field": "amount"},
        ],
        "mobile_wallet": [
            {"field": "wallet_number"},
            {"field": "amount"},
            {"field": "reference", "text": "Salary {run_period}"},
        ],
    }[applies_to if applies_to != "any" else "bank"]
    response = client.post(
        f"{V}payroll/payment-layouts",
        {"name": name, "applies_to": applies_to, "spec": {"columns": columns, **extra}},
        format="json",
    )
    assert response.status_code == 201, response.content
    out: dict[str, Any] = response.json()
    return out


def fetch(client: Any, path: str) -> str:
    response = client.get(path)
    assert response.status_code == 200, response.content
    body = b"".join(response.streaming_content) if response.streaming else response.content
    return body.decode()


def exporter(pw: PayWorld) -> Any:
    return pw.client("bob", *OFFICER, EXPORT)


# --- export -------------------------------------------------------------------------------------


def test_export_of_a_finalized_run_lists_who_was_left_out(pw: PayWorld) -> None:
    run, org = make_world(pw)
    client = exporter(pw)
    bank = layout(client, "Bank CSV", "bank")
    wallet = layout(client, "bKash CSV", "mobile_wallet")
    made = client.post(
        f"{V}payroll/runs/{run.pk}/payment-files", {"layout_id": bank["id"]}, format="json"
    )
    assert made.status_code == 201, made.content
    summary = made.json()
    assert summary["included_count"] == 2
    left = {(e["employee_code"], e["reason"]) for e in summary["excluded"]}
    reasons = {reason for _, reason in left}
    assert reasons == {"other_method", "cash_or_cheque", "no_method"}
    assert D(summary["total"]) == sum(
        run.lines.filter(employee__in=[pw.emp("dina"), pw.emp("alice")]).values_list(
            "net", flat=True
        ),
        D(0),
    )
    download = client.get(f"{V}payroll/runs/{run.pk}/payment-files/{summary['id']}/download")
    assert download.status_code == 200
    body = fetch(
        client, f"{V}payroll/runs/{run.pk}/payment-files/{summary['id']}/download"
    ).encode()
    lines = body.decode().splitlines()
    assert lines[0] == "Account number,Account holder name,Amount"
    assert "0000-DEMO-1111" in body.decode() and "0000-DEMO-3333" in body.decode()
    assert (
        "attachment" in download["Content-Disposition"]
        and ".csv" in download["Content-Disposition"]
    )
    # The wallet layout pays the one wallet user only.
    other = client.post(
        f"{V}payroll/runs/{run.pk}/payment-files", {"layout_id": wallet["id"]}, format="json"
    ).json()
    assert other["included_count"] == 1
    listed = client.get(f"{V}payroll/runs/{run.pk}/payment-files").json()
    assert len(listed) == 2


def test_only_a_finalized_run_can_be_exported(pw: PayWorld) -> None:
    make_world(pw)
    client = exporter(pw)
    bank = layout(client, "Bank CSV", "bank")
    draft = pw.new_run(2031, 3)
    refused = client.post(
        f"{V}payroll/runs/{draft.pk}/payment-files", {"layout_id": bank["id"]}, format="json"
    )
    assert refused.status_code == 409 and refused.json()["error"]["code"] == "RUN_NOT_FINALIZED"
    assert PaymentFileExport.objects.count() == 0


def test_filter_by_provider_and_inactive_layouts(pw: PayWorld) -> None:
    run, org = make_world(pw)
    client = exporter(pw)
    only = layout(
        client, "Demo Bank only", "bank", filter={"institution_ids": [str(org["bank"].pk)]}
    )
    made = client.post(
        f"{V}payroll/runs/{run.pk}/payment-files", {"layout_id": only["id"]}, format="json"
    ).json()
    assert made["included_count"] == 1
    assert "other_institution" in {e["reason"] for e in made["excluded"]}
    client.patch(f"{V}payroll/payment-layouts/{only['id']}", {"is_active": False}, format="json")
    again = client.post(
        f"{V}payroll/runs/{run.pk}/payment-files", {"layout_id": only["id"]}, format="json"
    )
    assert again.status_code == 404


def test_the_method_in_force_on_the_last_day_of_the_month_is_used(pw: PayWorld) -> None:
    run, org = make_world(pw)
    # A new account for Dina starting after February 2031 does not change the February file.
    EmployeePaymentMethod.objects.filter(employee=pw.emp("dina")).update(
        effective_to=dt.date(2031, 2, 28)
    )
    EmployeePaymentMethod.objects.create(
        employee=pw.emp("dina"),
        kind="bank",
        institution=org["bank"],
        account_name="Dina D",
        account_number="0000-DEMO-9999",
        effective_from=dt.date(2031, 3, 1),
    )
    client = exporter(pw)
    bank = layout(client, "Bank CSV", "bank")
    made = client.post(
        f"{V}payroll/runs/{run.pk}/payment-files", {"layout_id": bank["id"]}, format="json"
    ).json()
    content = fetch(client, f"{V}payroll/runs/{run.pk}/payment-files/{made['id']}/download")
    assert "0000-DEMO-1111" in content and "0000-DEMO-9999" not in content


def test_values_that_do_not_fit_stop_the_export_with_a_clear_list(pw: PayWorld) -> None:
    run, _ = make_world(pw)
    client = exporter(pw)
    response = client.post(
        f"{V}payroll/payment-layouts",
        {
            "name": "Narrow",
            "applies_to": "bank",
            "spec": {
                "file_type": "fixed_width",
                "columns": [{"field": "account_name", "width": 3}],
            },
        },
        format="json",
    )
    refused = client.post(
        f"{V}payroll/runs/{run.pk}/payment-files",
        {"layout_id": response.json()["id"]},
        format="json",
    )
    assert refused.status_code == 400
    assert {d["code"] for d in refused.json()["error"]["details"]} == {"TOO_LONG"}
    assert PaymentFileExport.objects.count() == 0


def test_nobody_is_left_to_pay_is_refused(pw: PayWorld) -> None:
    run, _ = make_world(pw)
    client = exporter(pw)
    EmployeePaymentMethod.objects.all().delete()
    bank = layout(client, "Bank CSV", "bank")
    refused = client.post(
        f"{V}payroll/runs/{run.pk}/payment-files", {"layout_id": bank["id"]}, format="json"
    )
    assert refused.status_code == 400
    assert refused.json()["error"]["details"][0]["code"] == "NOTHING_TO_EXPORT"


def test_export_is_audited_without_account_numbers(pw: PayWorld) -> None:
    run, _ = make_world(pw)
    client = exporter(pw)
    bank = layout(client, "Bank CSV", "bank")
    client.post(f"{V}payroll/runs/{run.pk}/payment-files", {"layout_id": bank["id"]}, format="json")
    entry = AuditEntry.objects.get(action="payment_file.export")
    assert entry.changes["count"]["new"] == 2 and entry.changes["excluded"]["new"] == 3
    assert entry.severity == "security"
    dump = json.dumps([[e.changes, e.context] for e in AuditEntry.objects.all()], default=str)
    for secret in ("0000-DEMO-1111", "0000-DEMO-3333", "+8801700000002"):
        assert secret not in dump


# --- permissions --------------------------------------------------------------------------------


def test_who_may_export_and_who_may_set_up(pw: PayWorld) -> None:
    run, _ = make_world(pw)
    boss = exporter(pw)
    bank = layout(boss, "Bank CSV", "bank")
    path = f"{V}payroll/runs/{run.pk}/payment-files"
    assert (
        pw.lw.client("dan").post(path, {"layout_id": bank["id"]}, format="json").status_code == 403
    )
    assert pw.lw.client("dan").get(f"{V}payroll/payment-layouts").status_code == 403
    officer_only = pw.client("alice", *OFFICER)
    assert officer_only.post(path, {"layout_id": bank["id"]}, format="json").status_code == 403
    assert officer_only.get(path).status_code == 403
    finance = pw.client("dina", ("finance.expense.view", "organization"))
    assert finance.post(path, {"layout_id": bank["id"]}, format="json").status_code == 403
    export_only = pw.client("carol", EXPORT)
    assert export_only.get(f"{V}payroll/payment-layouts").status_code == 200
    created = export_only.post(
        f"{V}payroll/payment-layouts",
        {"name": "x", "applies_to": "bank", "spec": {}},
        format="json",
    )
    assert created.status_code == 403


def test_layouts_and_banks_are_set_up_by_component_managers(pw: PayWorld) -> None:
    client = exporter(pw)
    made = client.post(
        f"{V}payroll/payment-institutions",
        {"kind": "bank", "name": "My Bank", "routing_number": "999999999"},
        format="json",
    )
    assert made.status_code == 201
    dup = client.post(
        f"{V}payroll/payment-institutions", {"kind": "bank", "name": "my bank"}, format="json"
    )
    assert dup.status_code == 409
    wallet_route = client.post(
        f"{V}payroll/payment-institutions",
        {"kind": "wallet", "name": "Pay", "routing_number": "123456"},
        format="json",
    )
    assert wallet_route.status_code == 400
    assert client.delete(f"{V}payroll/payment-institutions/{made.json()['id']}").status_code == 204
    preview = client.post(
        f"{V}payroll/payment-layouts/preview",
        {
            "applies_to": "bank",
            "spec": {"columns": [{"field": "account_number"}, {"field": "amount"}]},
        },
        format="json",
    )
    assert preview.status_code == 200
    assert preview.json()["lines"][0] == "Account number,Amount"
    assert len(preview.json()["lines"]) >= 3
    added = client.post(f"{V}payroll/payment-layouts/examples")
    assert added.status_code == 200 and added.json()["added"] == 4
    assert client.post(f"{V}payroll/payment-layouts/examples").json()["added"] == 0
    assert payment_setup.install_examples() == 0


# --- payment methods (maker-checker) ------------------------------------------------------------


def method_body(org: dict[str, PaymentInstitution], **extra: Any) -> dict[str, Any]:
    return {
        "kind": "bank",
        "institution_id": str(org["bank"].pk),
        "branch_name": "Main",
        "account_name": "Dina D",
        "account_number": "0000-DEMO-4444",
        "effective_from": "2031-03-01",
        "reason": "New account",
        **extra,
    }


def test_a_method_change_needs_a_second_person_and_is_masked(pw: PayWorld) -> None:
    _, org = make_world(pw)
    maker = pw.client(
        "alice", ("payroll.salary.manage", "organization"), ("payroll.salary.view", "organization")
    )
    path = f"{V}payroll/employees/{pw.emp('dina').pk}/payment-method"
    asked = maker.post(path, method_body(org), format="json")
    assert asked.status_code == 202, asked.content
    change = asked.json()
    assert change["status"] == "pending" and change["proposed"]["account_number"] == "****4444"
    # Nothing changed yet.
    current = maker.get(path).json()
    assert current["current"]["account_number"] == "0000-DEMO-1111"  # manager sees it whole
    assert current["pending"]["id"] == change["id"] and current["can_see_full"] is True
    # The requester cannot approve; the person it is about cannot be involved.
    both = pw.client("alice", APPROVE)
    same = both.post(f"{V}payroll/payment-method-changes/{change['id']}/approve", {}, format="json")
    assert same.status_code == 409 and same.json()["error"]["code"] == "SAME_PERSON"
    approver = pw.client("carol", APPROVE)
    ok = approver.post(
        f"{V}payroll/payment-method-changes/{change['id']}/approve", {}, format="json"
    )
    assert ok.status_code == 200 and ok.json()["status"] == "approved"
    rows = list(
        EmployeePaymentMethod.objects.filter(employee=pw.emp("dina")).order_by("-effective_from")
    )
    assert [r.account_number for r in rows] == ["0000-DEMO-4444", "0000-DEMO-1111"]
    assert rows[1].effective_to == dt.date(2031, 2, 28)
    dump = json.dumps([[e.changes, e.context] for e in AuditEntry.objects.all()], default=str)
    assert "0000-DEMO-4444" not in dump and "0000-DEMO-1111" not in dump


def test_nobody_changes_their_own_method_and_viewers_see_last_four_only(pw: PayWorld) -> None:
    _, org = make_world(pw)
    carol = pw.client(
        "carol",
        ("payroll.salary.manage", "organization"),
        ("payroll.salary.view", "organization"),
        APPROVE,
    )
    own = carol.post(
        f"{V}payroll/employees/{pw.emp('carol').pk}/payment-method",
        method_body(org, kind="cash", institution_id=""),
        format="json",
    )
    assert own.status_code == 403 and own.json()["error"]["code"] == "OWN_PAYMENT_METHOD"
    change = (
        pw.client("alice", ("payroll.salary.manage", "organization"))
        .post(
            f"{V}payroll/employees/{pw.emp('carol').pk}/payment-method",
            {
                "kind": "mobile_wallet",
                "institution_id": str(org["bkash"].pk),
                "wallet_number": "01711112222",
                "effective_from": "2031-03-01",
                "reason": "New wallet",
            },
            format="json",
        )
        .json()
    )
    refused = carol.post(
        f"{V}payroll/payment-method-changes/{change['id']}/approve", {}, format="json"
    )
    assert refused.status_code == 403 and refused.json()["error"]["code"] == "OWN_PAYMENT_METHOD"
    assert (
        PaymentMethodChange.objects.get(pk=change["id"]).proposed["wallet_number"]
        == "+8801711112222"
    )
    # A viewer without the manage right sees only the last four characters.
    viewer = pw.client("bob", ("payroll.salary.view", "organization"))
    seen = viewer.get(f"{V}payroll/employees/{pw.emp('dina').pk}/payment-method").json()
    assert seen["current"]["account_number"] == "****1111" and seen["can_see_full"] is False
    mine = pw.lw.client("dina").get(f"{V}payroll/me/payment-method").json()
    assert mine["current"]["account_number"] == "****1111"


def test_method_values_are_checked(pw: PayWorld) -> None:
    _, org = make_world(pw)
    maker = pw.client("alice", ("payroll.salary.manage", "organization"))
    path = f"{V}payroll/employees/{pw.emp('dina').pk}/payment-method"
    for bad in (
        method_body(org, account_number="12"),
        method_body(org, institution_id=str(org["bkash"].pk)),
        method_body(org, account_name=""),
        method_body(org, effective_from="2030-01-01"),
        {
            "kind": "mobile_wallet",
            "institution_id": str(org["bkash"].pk),
            "wallet_number": "12345",
            "effective_from": "2031-03-01",
            "reason": "x",
        },
    ):
        assert maker.post(path, bad, format="json").status_code == 400, bad
    assert payment_methods.wallet_number("01712-345678") == "+8801712345678"
    assert payment_methods.wallet_number("+8801712345678") == "+8801712345678"
    assert payment_methods.mask("0000-DEMO-1111") == "****1111"
