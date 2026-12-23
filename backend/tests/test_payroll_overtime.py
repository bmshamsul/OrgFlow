"""Overtime: the company method (not paid, from basic, fixed), position rules, personal rates,
resolution order, stored snapshots, the migration mapping, validation, permissions and audit."""

import importlib
from decimal import Decimal
from typing import Any

import pytest
from django.apps import apps

from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.payroll import calc, config, inputs, overtime
from orgflow.modules.payroll.models import OvertimePositionRule, PayrollSettings
from orgflow.modules.people import services as people_services
from tests.pay_world import PayWorld, V

D = Decimal


# --- the arithmetic (calc.compute on a stored snapshot) -----------------------------------------


def snap(terms: dict[str, Any] | None, hours: str, basic: str = "40000.00") -> dict[str, Any]:
    out: dict[str, Any] = {
        "basic": basic,
        "days": {"calendar": 28, "employed": 28, "working_month": 20, "working_employed": 20},
        "components": [],
        "inputs": {"overtime_hours": hours},
        "adjustments": [],
    }
    if terms is not None:
        out["overtime"] = terms
    return out


def terms(**over: Any) -> dict[str, Any]:
    base = {"method": "fixed", "code": "OVERTIME", "name": "Overtime", "source": "company"}
    return {**base, **over}


def overtime_item(result: calc.Result) -> calc.Item | None:
    return next((i for i in result.items if i.code == "OVERTIME"), None)


def test_not_paid_means_no_item_even_with_hours_and_a_warning() -> None:
    result = calc.compute(snap(terms(method="none", kind="none"), "10"))
    assert overtime_item(result) is None
    assert result.overtime_hours == 10
    assert "overtime_not_paid" in result.warnings
    quiet = calc.compute(snap(terms(method="none", kind="none"), "0"))
    assert "overtime_not_paid" not in quiet.warnings


def test_from_basic_uses_a_two_decimal_rate_and_rounds_the_amount_once() -> None:
    result = calc.compute(
        snap(terms(kind="ratio", multiplier="2.00", divisor=208), "10", basic="30000.00")
    )
    item = overtime_item(result)
    assert item is not None
    # 30000 / 208 x 2 = 288.4615... -> 288.46 an hour; 10 hours = 2884.60
    assert item.amount == D("2884.60")
    assert item.basis == "10 hours x 288.46 (2.00 x basic / 208 h)"


def test_the_rate_rounds_half_up_and_then_the_amount_is_rounded_half_up() -> None:
    # 1050 / 208 x 1.00 = 5.0480... -> 5.05; 3 hours = 15.15
    first = calc.compute(
        snap(terms(kind="ratio", multiplier="1.00", divisor=208), "3", basic="1050")
    )
    assert overtime_item(first).amount == D("15.15")  # type: ignore[union-attr]
    # rate 0.01 an hour x 0.5 hour = 0.005 -> 0.01 (half up, never banker's rounding)
    tiny = calc.compute(snap(terms(kind="fixed", rate="0.01"), "0.5"))
    assert overtime_item(tiny).amount == D("0.01")  # type: ignore[union-attr]


def test_fixed_rate_pays_hours_times_the_rate() -> None:
    item = overtime_item(calc.compute(snap(terms(kind="fixed", rate="150.00"), "3.5")))
    assert item is not None and item.amount == D("525.00")
    assert item.basis == "3.5 hours x 150.00 (Fixed 150.00 / h)"


def test_position_and_personal_basis_lines() -> None:
    position = overtime_item(
        calc.compute(
            snap(terms(kind="fixed", rate="200.00", source="position", position="Engineer"), "2")
        )
    )
    assert position is not None and position.basis.endswith(
        "(Position: Engineer, Fixed 200.00 / h)"
    )
    ratio = overtime_item(
        calc.compute(
            snap(
                terms(
                    kind="ratio",
                    multiplier="3.00",
                    divisor=208,
                    source="position",
                    position="Engineer",
                ),
                "1",
            )
        )
    )
    assert ratio is not None
    assert ratio.basis == "1 hours x 576.92 (Position: Engineer, 3.00 x basic / 208 h)"
    person = overtime_item(
        calc.compute(snap(terms(kind="fixed", rate="175.00", source="person"), "2"))
    )
    assert person is not None and person.basis.endswith("(Personal rate 175.00 / h)")


def test_a_snapshot_stored_before_the_methods_existed_still_computes_the_old_way() -> None:
    old = snap(None, "3")
    old["components"] = [
        {
            "code": "OT",
            "name": "Overtime",
            "kind": "earning",
            "calculation": "per_overtime_hour",
            "amount": "150",
            "percent": None,
            "order": 10,
        }
    ]
    result = calc.compute(old)
    assert {i.code: i.amount for i in result.items}["OT"] == D("450.00")


# --- the run: company method, position rule, personal rate --------------------------------------


def hours(pw: PayWorld, name: str, value: str) -> None:
    inputs.save_manual(
        inputs.get_or_create_period(2031, 2),
        [{"employee_id": str(pw.emp(name).pk), "overtime_hours": value}],
        allowed=lambda e: True,
    )


def title(pw: PayWorld, name: str, job_title: str) -> None:
    people_services.update_employee(pw.emp(name).pk, {"job_title": job_title})


def ot(pw: PayWorld, run: Any, name: str = "dina") -> Any:
    return next((i for i in pw.line(run, name).items.all() if i.code == "OT"), None)


def test_not_paid_pays_nothing_and_ignores_rules_and_personal_rates(pw: PayWorld) -> None:
    title(pw, "dina", "Service Engineer")
    overtime.create_rule({"job_title": "Service Engineer", "rate": "300"})
    config.assign_salary(
        pw.emp("dina").pk,
        {
            "structure_id": str(pw.structure.pk),
            "basic": "40000",
            "effective_from": "2031-01-01",
            "overrides": [{"component_id": str(pw.components["OT"].pk), "amount": "999"}],
        },
    )
    overtime.update_settings({"overtime_method": "none"})
    hours(pw, "dina", "10")
    run = pw.new_run()
    assert ot(pw, run) is None
    line = pw.line(run, "dina")
    assert line.overtime_hours == 10 and "overtime_not_paid" in line.warnings


def test_from_basic_pays_hours_times_basic_over_divisor_times_multiplier(pw: PayWorld) -> None:
    overtime.update_settings(
        {
            "overtime_method": "basic_ratio",
            "overtime_hours_per_month": 208,
            "overtime_multiplier": "2",
        }
    )
    hours(pw, "dina", "10")
    item = ot(pw, pw.new_run())
    # 40000 / 208 x 2 = 384.615... -> 384.62; 10 hours = 3846.20
    assert item.amount == D("3846.20")
    assert item.basis == "10 hours x 384.62 (2.00 x basic / 208 h)"


def test_fixed_pays_the_rate_to_everybody(pw: PayWorld) -> None:
    overtime.update_settings({"overtime_method": "fixed", "overtime_rate": "125.50"})
    hours(pw, "dina", "4")
    hours(pw, "carol", "2")
    run = pw.new_run()
    assert ot(pw, run, "dina").amount == D("502.00")
    assert ot(pw, run, "carol").amount == D("251.00")
    assert ot(pw, run).basis == "4 hours x 125.50 (Fixed 125.50 / h)"


def test_a_position_rule_beats_the_company_method_and_matches_the_title_in_any_case(
    pw: PayWorld,
) -> None:
    title(pw, "dina", "Service Engineer")
    overtime.create_rule({"job_title": "  service ENGINEER ", "rate": "200"})
    hours(pw, "dina", "10")
    hours(pw, "carol", "10")
    run = pw.new_run()
    assert ot(pw, run, "dina").amount == D("2000.00")
    assert ot(pw, run, "dina").basis.endswith("(Position: service ENGINEER, Fixed 200.00 / h)")
    assert ot(pw, run, "carol").amount == D("1500.00")  # another position: the company's 150


def test_a_position_multiplier_works_under_a_fixed_company_method(pw: PayWorld) -> None:
    title(pw, "dina", "Engineer")
    overtime.create_rule({"job_title": "Engineer", "multiplier": "3"})
    hours(pw, "dina", "10")
    item = ot(pw, pw.new_run())
    assert item.amount == D("5769.20")  # 40000 / 208 x 3 = 576.92 an hour


def test_an_inactive_rule_is_not_used(pw: PayWorld) -> None:
    title(pw, "dina", "Engineer")
    rule = overtime.create_rule({"job_title": "Engineer", "rate": "900"})
    overtime.update_rule(rule.pk, {"is_active": False})
    hours(pw, "dina", "1")
    assert ot(pw, pw.new_run()).amount == D("150.00")


def test_a_personal_rate_beats_a_position_rule(pw: PayWorld) -> None:
    title(pw, "dina", "Engineer")
    overtime.create_rule({"job_title": "Engineer", "rate": "900"})
    config.assign_salary(
        pw.emp("dina").pk,
        {
            "structure_id": str(pw.structure.pk),
            "basic": "40000",
            "effective_from": "2031-01-01",
            "overrides": [{"component_id": str(pw.components["OT"].pk), "amount": "175"}],
        },
    )
    hours(pw, "dina", "2")
    item = ot(pw, pw.new_run())
    assert item.amount == D("350.00") and item.basis.endswith("(Personal rate 175.00 / h)")


def test_the_structure_amount_of_the_overtime_component_no_longer_sets_the_rate(
    pw: PayWorld,
) -> None:
    """The component's own 150 is only the name of the item; the company rate decides."""
    overtime.update_settings({"overtime_rate": "80"})
    hours(pw, "dina", "1")
    assert ot(pw, pw.new_run()).amount == D("80.00")


def test_overtime_without_any_overtime_component_uses_the_built_in_item(pw: PayWorld) -> None:
    structure = config.create_structure(
        {
            "name": "Plain",
            "lines": [{"component_id": str(pw.components["MED"].pk)}],
        }
    )
    config.assign_salary(
        pw.emp("dina").pk,
        {"structure_id": str(structure.pk), "basic": "40000", "effective_from": "2031-01-01"},
    )
    hours(pw, "dina", "2")
    run = pw.new_run()
    assert pw.items(run, "dina")["OVERTIME"] == D("300.00")


def test_a_calculated_run_keeps_its_amounts_until_it_is_calculated_again(pw: PayWorld) -> None:
    hours(pw, "dina", "10")
    run = pw.new_run()
    assert ot(pw, run).amount == D("1500.00")
    overtime.update_settings({"overtime_rate": "200"})
    run.refresh_from_db()
    assert run.stale
    assert ot(pw, run).amount == D("1500.00")  # the stored lines did not change
    assert run.snapshot["employees"][str(pw.emp("dina").pk)]["overtime"]["rate"] == "150.00"
    from orgflow.modules.payroll import runs

    runs.calculate_now(run.pk)
    assert ot(pw, run).amount == D("2000.00")


def test_the_job_title_comes_from_the_snapshot_not_from_later_edits(pw: PayWorld) -> None:
    title(pw, "dina", "Engineer")
    overtime.create_rule({"job_title": "Engineer", "rate": "900"})
    hours(pw, "dina", "1")
    run = pw.new_run()
    title(pw, "dina", "Clerk")
    assert ot(pw, run).amount == D("900.00")


# --- the migration mapping ----------------------------------------------------------------------


def migrate_mapping() -> PayrollSettings:
    module = importlib.import_module("orgflow.modules.payroll.migrations.0005_overtime_methods")
    PayrollSettings.objects.all().delete()
    module.seed_settings(apps, None)
    return PayrollSettings.objects.get(key="main")


def test_migration_without_an_overtime_component_means_not_paid(db: None) -> None:
    config_row = migrate_mapping()
    assert config_row.overtime_method == "none"


def make_component(code: str, amount: str | None, **over: Any) -> Any:
    return config.create_component(
        {
            "code": code,
            "name": f"Overtime {code}",
            "kind": "earning",
            "calculation": "per_overtime_hour",
            "default_amount": amount,
            **over,
        }
    )


def test_migration_turns_an_active_overtime_component_into_the_fixed_rate(pw: PayWorld) -> None:
    # the world already has OT at 150; a second, later component and an inactive one are ignored
    make_component("OT2", "99", order=300)
    make_component("OT3", "500", order=5, is_active=False)
    row = migrate_mapping()
    assert (row.overtime_method, row.overtime_rate) == ("fixed", D("150.00"))


def test_migration_ignores_an_overtime_component_with_no_amount(pw: PayWorld) -> None:
    pw.components["OT"].default_amount = None
    pw.components["OT"].save()
    assert migrate_mapping().overtime_method == "none"


# --- the API: validation, permissions, audit ----------------------------------------------------


def put(client: Any, data: Any) -> Any:
    return client.put(f"{V}payroll/settings", data, format="json")


def test_settings_read_and_change_through_the_api(pw: PayWorld) -> None:
    client = pw.officer()
    first = client.get(f"{V}payroll/settings").json()
    assert first["overtime_method"] == "fixed" and first["overtime_rate"] == "150.00"
    assert first["overtime_hours_per_month"] == 208 and first["positions"] == []
    saved = put(
        client,
        {
            "overtime_method": "basic_ratio",
            "overtime_hours_per_month": 200,
            "overtime_multiplier": "1.75",
        },
    )
    assert saved.status_code == 200
    assert saved.json()["overtime_method"] == "basic_ratio"
    assert saved.json()["overtime_multiplier"] == "1.75"


@pytest.mark.parametrize(
    ("body", "field"),
    [
        ({"overtime_method": "double"}, "overtime_method"),
        ({"overtime_hours_per_month": 99}, "overtime_hours_per_month"),
        ({"overtime_hours_per_month": 301}, "overtime_hours_per_month"),
        ({"overtime_hours_per_month": 208.5}, "overtime_hours_per_month"),
        ({"overtime_hours_per_month": True}, "overtime_hours_per_month"),
        ({"overtime_multiplier": "0.99"}, "overtime_multiplier"),
        ({"overtime_multiplier": "5.01"}, "overtime_multiplier"),
        ({"overtime_multiplier": "abc"}, "overtime_multiplier"),
        ({"overtime_rate": "-1"}, "overtime_rate"),
        ({"overtime_rate": None}, "overtime_rate"),
        ({"unknown": 1}, "unknown"),
    ],
)
def test_settings_validation(pw: PayWorld, body: dict[str, Any], field: str) -> None:
    response = put(pw.officer(), body)
    assert response.status_code == 400
    assert response.json()["error"]["details"][0]["field"] == field


def test_the_bounds_are_accepted_exactly(pw: PayWorld) -> None:
    client = pw.officer()
    for hours_per_month, multiplier in ((100, "1.00"), (300, "5.00")):
        response = put(
            client,
            {"overtime_hours_per_month": hours_per_month, "overtime_multiplier": multiplier},
        )
        assert response.status_code == 200, response.content
    assert put(client, {"overtime_rate": "0"}).status_code == 200


def test_rule_validation_and_conflicts(pw: PayWorld) -> None:
    client = pw.officer()
    url = f"{V}payroll/settings/overtime-rules"
    for bad_body in (
        {"job_title": "A"},  # neither
        {"job_title": "A", "rate": "10", "multiplier": "2"},  # both
        {"job_title": "", "rate": "10"},
        {"job_title": "A", "multiplier": "0.5"},
        {"job_title": "A", "multiplier": "5.5"},
        {"job_title": "A", "rate": "-5"},
        {"job_title": "A" * 101, "rate": "5"},
        {"job_title": "A", "rate": "5", "extra": 1},
    ):
        assert client.post(url, bad_body, format="json").status_code == 400, bad_body
    created = client.post(url, {"job_title": "Service Engineer", "rate": "200"}, format="json")
    assert created.status_code == 201
    again = client.post(url, {"job_title": "service engineer", "multiplier": "2"}, format="json")
    assert again.status_code == 409  # one rule per title, in any case
    rule_id = created.json()["id"]
    switched = client.patch(f"{url}/{rule_id}", {"multiplier": "2.5"}, format="json")
    assert switched.status_code == 200
    assert switched.json()["multiplier"] == "2.50" and switched.json()["rate"] is None
    assert client.get(f"{V}payroll/settings").json()["positions"][0]["job_title"] == (
        "Service Engineer"
    )
    assert client.patch(f"{url}/not-an-id", {"is_active": False}, format="json").status_code == 404
    assert client.delete(f"{url}/{rule_id}").status_code == 204
    assert client.delete(f"{url}/{rule_id}").status_code == 404
    assert OvertimePositionRule.objects.count() == 0


def test_only_those_who_manage_components_change_the_settings(pw: PayWorld) -> None:
    admin = pw.lw.client("dan")
    assert admin.get(f"{V}payroll/settings").status_code == 403
    assert put(admin, {"overtime_method": "none"}).status_code == 403
    rules = f"{V}payroll/settings/overtime-rules"
    assert admin.post(rules, {"job_title": "A", "rate": "1"}, format="json").status_code == 403
    reader = pw.client("bob", ("payroll.run.process", "organization"))
    assert reader.get(f"{V}payroll/settings").status_code == 200  # can see how overtime works
    assert put(reader, {"overtime_method": "none"}).status_code == 403
    assert reader.post(rules, {"job_title": "A", "rate": "1"}, format="json").status_code == 403
    nobody = pw.lw.client("dina")
    assert nobody.get(f"{V}payroll/settings").status_code == 403
    assert PayrollSettings.objects.get(key="main").overtime_method == "fixed"


def test_the_audit_log_says_what_changed_but_never_the_amounts(pw: PayWorld) -> None:
    client = pw.officer()
    known = set(AuditEntry.objects.values_list("pk", flat=True))
    put(client, {"overtime_method": "basic_ratio", "overtime_multiplier": "3.25"})
    put(client, {"overtime_rate": "987.65"})
    client.post(
        f"{V}payroll/settings/overtime-rules",
        {"job_title": "Service Engineer", "rate": "432.10"},
        format="json",
    )
    entries = list(
        AuditEntry.objects.filter(
            action__in=["payroll_settings.update", "overtime_rule.create"]
        ).exclude(pk__in=known)
    )
    assert len(entries) == 3
    assert all(e.severity == "security" for e in entries)
    dump = " ".join(str(e.changes) for e in entries)
    for secret in ("3.25", "987.65", "432.10"):
        assert secret not in dump
    method = next(e for e in entries if "overtime_method" in e.changes)
    assert method.changes["overtime_method"]["new"] == "basic_ratio"
    assert method.changes["overtime_multiplier"]["masked"] is True
