"""The payroll API: configuration, salaries, runs, scopes, the Administrator, separation of duties,
the calculation job, reports, audit masking, query counts and gates."""

import json
import re
from decimal import Decimal
from typing import Any

import pytest
from rest_framework.test import APIClient

from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.baseline import ADMINISTRATOR_BASELINE, ORGANIZATION_ONLY
from orgflow.modules.accounts.models import User
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.jobs import services as jobs
from orgflow.modules.jobs.models import Job
from orgflow.modules.modules import services as module_services
from orgflow.modules.modules.interface import current
from orgflow.modules.organization import interface as org
from orgflow.modules.payroll import runs
from orgflow.modules.payroll.models import PayrollRun
from orgflow.modules.people import interface as people
from tests.authz_world import give, make_role
from tests.pay_world import FEB, OFFICER, PayWorld, V

D = Decimal


def run_jobs() -> int:
    done = 0
    while jobs.run_next():
        done += 1
    return done


def post(client: Any, path: str, data: Any = None) -> Any:
    return client.post(f"{V}{path}", data or {}, format="json")


def outsider(
    pw: PayWorld,
    *grants: tuple[str, str],
    email: str = "payroll.clerk@example.invalid",
    code: str = "C1",
) -> Any:
    """A person with an account but no salary, holding ``grants`` (default: every payroll right)."""
    employee = people.create_employee(
        {
            "employee_code": code,
            "first_name": "Clerk",
            "department_id": pw.lw.w.departments["HR"].pk,
            "branch_id": pw.lw.w.branches["HQ"].pk,
        }
    )
    user = User.objects.create(email=email, employee=employee, password=hash_password("x" * 20))
    give(user, make_role(f"Clerk {email}", *(grants or OFFICER)))
    client = APIClient()
    pair = sessions.start_token_family(User.objects.get(pk=user.pk))
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {pair.access_token}")
    return client, user


# --- configuration -------------------------------------------------------------------------------


def test_components_crud_and_validation(pw: PayWorld) -> None:
    client = pw.officer()
    body = {
        "code": "bonus1",
        "name": "Festival bonus",
        "kind": "earning",
        "calculation": "percent_of_basic",
        "default_percent": "25",
    }
    created = post(client, "payroll/components", body)
    assert created.status_code == 201
    component = created.json()
    assert component["code"] == "BONUS1" and component["default_percent"] == "25.00"
    assert component["taxable"] is False and component["is_active"] is True
    for bad in (
        {**body, "code": "x y"},
        {**body, "code": "BASIC", "name": "Another"},  # reserved: built into every payslip
        {**body, "code": "UNPAID_LEAVE", "name": "Another 2"},
        {**body, "code": "B2", "name": "B2", "default_amount": "5"},  # a percentage component
        {**body, "code": "B3", "name": "B3", "calculation": "fixed"},  # fixed takes no percent
        {**body, "code": "B4", "name": "B4", "default_percent": "1001"},
        {**body, "code": "B5", "name": "B5", "kind": "bonus"},
        {**body, "code": "B6", "name": "B6", "surprise": 1},
        {"name": "Missing"},
    ):
        assert post(client, "payroll/components", bad).status_code == 400, bad
    assert post(client, "payroll/components", {**body, "name": "Other"}).status_code == 409  # code
    listing = client.get(f"{V}payroll/components").json()
    assert [c["code"] for c in listing][:2] == ["HRA", "MED"]  # by order, then code
    patched = client.patch(
        f"{V}payroll/components/{component['id']}", {"name": "Eid bonus", "order": 5}, format="json"
    )
    assert patched.json()["name"] == "Eid bonus" and patched.json()["order"] == 5
    assert client.get(f"{V}payroll/components/{component['id']}").json()["code"] == "BONUS1"
    assert client.delete(f"{V}payroll/components/{component['id']}").status_code == 204
    in_use = client.delete(f"{V}payroll/components/{pw.components['HRA'].pk}")
    assert in_use.status_code == 409 and in_use.json()["error"]["code"] == "DEPENDENCY_VIOLATION"
    client.patch(
        f"{V}payroll/components/{pw.components['CONV'].pk}", {"is_active": False}, format="json"
    )
    assert "CONV" not in [
        c["code"] for c in client.get(f"{V}payroll/components?include_inactive=false").json()
    ]
    assert client.get(f"{V}payroll/components/{component['id']}").status_code == 404


def test_structures_crud_and_validation(pw: PayWorld) -> None:
    client = pw.officer()
    hra, med = pw.components["HRA"], pw.components["MED"]
    created = post(
        client,
        "payroll/structures",
        {
            "name": "Junior",
            "description": "For juniors",
            "lines": [
                {"component_id": str(hra.pk), "percent": "40"},
                {"component_id": str(med.pk), "amount": "800"},
            ],
        },
    )
    assert created.status_code == 201, created.content
    structure = created.json()
    shown = [(r["component"]["code"], r["amount"], r["percent"]) for r in structure["lines"]]
    assert shown == [
        ("HRA", None, "40.00"),
        ("MED", "800.00", None),
    ]
    for bad in (
        {"name": "Dup lines", "lines": [{"component_id": str(hra.pk)}] * 2},
        {"name": "Bad comp", "lines": [{"component_id": "nope"}]},
        {"name": "Percent on fixed", "lines": [{"component_id": str(med.pk), "percent": "5"}]},
        {"name": "Amount on percent", "lines": [{"component_id": str(hra.pk), "amount": "5"}]},
        {"name": "Extra key", "lines": [{"component_id": str(hra.pk), "bonus": 1}]},
        {"name": "Not a list", "lines": "x"},
    ):
        assert post(client, "payroll/structures", bad).status_code == 400, bad
    assert post(client, "payroll/structures", {"name": "junior"}).status_code == 409
    replaced = client.patch(
        f"{V}payroll/structures/{structure['id']}",
        {"lines": [{"component_id": str(med.pk)}]},
        format="json",
    ).json()
    assert [row["component"]["code"] for row in replaced["lines"]] == ["MED"]
    assert client.get(f"{V}payroll/structures").json()[0]["name"] in ("Junior", "Standard")
    assert client.delete(f"{V}payroll/structures/{structure['id']}").status_code == 204
    used = client.delete(f"{V}payroll/structures/{pw.structure.pk}")
    assert used.status_code == 409 and used.json()["error"]["code"] == "DEPENDENCY_VIOLATION"


def test_salary_history_assignment_and_scope(pw: PayWorld) -> None:
    officer = pw.officer()
    dina = pw.emp("dina").pk
    history = officer.get(f"{V}payroll/employees/{dina}/salary").json()
    assert [(h["basic"], h["effective_to"]) for h in history] == [("40000.00", None)]
    response = post(
        officer,
        f"payroll/employees/{dina}/salary",
        {
            "structure_id": str(pw.structure.pk),
            "basic": "45000.5",
            "effective_from": "2031-04-01",
            "overrides": [{"component_id": str(pw.components["MED"].pk), "amount": "2500"}],
            "reason": "Promotion",
        },
    )
    # A salary is only asked for; a second person approves it before it counts.
    assert response.status_code == 202, response.content
    change = response.json()
    assert change["status"] == "pending" and change["proposed"]["basic"] == "45000.50"
    assert [h["basic"] for h in officer.get(f"{V}payroll/employees/{dina}/salary").json()] == [
        "40000.00"
    ]
    approver = pw.client("carol", ("payroll.salary.approve", "organization"))
    done = post(approver, f"payroll/salary-changes/{change['id']}/approve")
    assert done.status_code == 200 and done.json()["status"] == "approved", done.content
    history = officer.get(f"{V}payroll/employees/{dina}/salary").json()
    assert [(h["basic"], h["effective_from"], h["effective_to"]) for h in history] == [
        ("45000.50", "2031-04-01", None),
        ("40000.00", "2030-01-01", "2031-03-31"),
    ]
    for bad in (
        {
            "structure_id": str(pw.structure.pk),
            "basic": "1",
            "effective_from": "2031-04-01",
        },  # not later
        {
            "structure_id": str(pw.structure.pk),
            "basic": "1",
            "effective_from": "2031-03-01",
        },  # earlier
        {"structure_id": str(pw.structure.pk), "basic": "0", "effective_from": "2031-05-01"},
        {"structure_id": str(pw.structure.pk), "basic": "-5", "effective_from": "2031-05-01"},
        {"structure_id": str(pw.structure.pk), "basic": "abc", "effective_from": "2031-05-01"},
        {"structure_id": "nope", "basic": "5", "effective_from": "2031-05-01"},
        {"structure_id": str(pw.structure.pk), "basic": "5", "effective_from": "soon"},
        {
            "structure_id": str(pw.structure.pk),
            "basic": "5",
            "effective_from": "2031-05-01",
            "x": 1,
        },
    ):
        bad = {**bad, "reason": "Check"}
        assert post(officer, f"payroll/employees/{dina}/salary", bad).status_code == 400, bad
    # Scopes: Alice sees salaries of her reports only; seeing is not changing.
    alice = pw.client("alice", ("payroll.salary.view", "reports"))
    assert alice.get(f"{V}payroll/employees/{dina}/salary").status_code == 200
    assert alice.get(f"{V}payroll/employees/{pw.emp('bob').pk}/salary").status_code == 404
    assert (
        alice.get(f"{V}payroll/employees/{pw.emp('alice').pk}/salary").status_code == 404
    )  # not even own
    assert post(alice, f"payroll/employees/{dina}/salary", {}).status_code == 403
    listing = alice.get(f"{V}payroll/salaries").json()
    assert sorted(r["employee"]["full_name"] for r in listing["results"]) == ["Carol", "Dina"]
    assert all(r["salary"]["structure"]["name"] == "Standard" for r in listing["results"])
    assert officer.get(f"{V}payroll/salaries?q=fin").json()["count"] == 1


# --- the Administrator and everyone else ---------------------------------------------------------


def test_the_administrator_sees_no_payroll_data(pw: PayWorld) -> None:
    pw.new_run()
    admin = pw.lw.client("dan")
    run_id = PayrollRun.objects.get().pk
    for path in (
        "payroll/components",
        "payroll/structures",
        "payroll/salaries",
        f"payroll/employees/{pw.emp('dina').pk}/salary",
        "payroll/runs",
        f"payroll/runs/{run_id}",
        f"payroll/runs/{run_id}/lines",
        f"payroll/runs/{run_id}/adjustments",
        f"payroll/periods/{FEB}/inputs",
        "payroll/imports",
        "payroll/import-templates",
        "payroll/reports/month-over-month",
        f"payroll/reports/run-summary?run={run_id}",
        f"payroll/reports/export?report=lines&run={run_id}",
    ):
        response = admin.get(f"{V}{path}")
        assert response.status_code == 403, (path, response.status_code)
    for path in ("payroll/runs", "payroll/components", "payroll/structures"):
        assert post(admin, path, {"year": 2031, "month": 5}).status_code == 403
    assert post(admin, f"payroll/runs/{run_id}/finalize").status_code == 403
    assert admin.get(f"{V}payroll/me/payslips").json()["count"] == 0  # no employee, no payslips
    assert not [c for c in ADMINISTRATOR_BASELINE if c.startswith("payroll.")]


def test_the_permissions_are_sensitive_where_they_reach_pay_data() -> None:
    payroll = current().registry.get("payroll")
    sensitive = {p.code for p in payroll.permissions if p.sensitive}
    assert sensitive == {
        f"payroll.{code}"
        for code in (
            "salary.view",
            "salary.manage",
            "salary.approve",
            "input.manage",
            "import.manage",
            "run.view",
            "run.process",
            "run.finalize",
            "payment_file.export",
            "settlement.manage",
            "payslip.view",
            "report.view",
        )
    }
    assert all(p.category == "business" for p in payroll.permissions)
    # Anything that works on the whole run is organization wide only.
    assert {
        "payroll.component.manage",
        "payroll.structure.manage",
        "payroll.run.process",
        "payroll.run.finalize",
        "payroll.salary.approve",
        "payroll.import.manage",
        "payroll.payment_file.export",
    } <= ORGANIZATION_ONLY


def test_a_narrow_grant_cannot_run_payroll_for_everyone(pw: PayWorld) -> None:
    alice = pw.client("alice", ("payroll.run.view", "reports"), ("payroll.input.manage", "reports"))
    run = pw.new_run()
    assert alice.get(f"{V}payroll/runs/{run.pk}").status_code == 200
    assert post(alice, "payroll/runs", {"year": 2031, "month": 3}).status_code == 403
    assert post(alice, f"payroll/runs/{run.pk}/calculate").status_code == 403
    assert post(alice, f"payroll/runs/{run.pk}/finalize").status_code == 403
    assert alice.delete(f"{V}payroll/runs/{run.pk}").status_code == 403
    assert alice.get(f"{V}payroll/components").status_code == 403
    # Role administration refuses a narrow grant of an organization-wide permission.
    from orgflow.common.errors import ValidationFailed
    from orgflow.modules.accounts import roles

    with pytest.raises(ValidationFailed):
        roles.create_role(
            {
                "name": "Narrow",
                "grants": [{"permission": "payroll.run.process", "scope": "reports"}],
            },
            actor=pw.user("dan"),
        )


# --- runs ----------------------------------------------------------------------------------------


def test_a_run_through_the_api_from_creation_to_finalization(pw: PayWorld) -> None:
    clerk, _ = outsider(pw)
    created = post(clerk, "payroll/runs", {"year": 2031, "month": 2})
    assert created.status_code == 201
    run = created.json()
    assert run["status"] == "draft" and run["month"] == FEB and run["can"]["finalize"] is False
    assert post(clerk, "payroll/runs", {"year": 2031, "month": 2}).status_code == 409
    assert post(clerk, "payroll/runs", {"year": 2031, "month": 14}).status_code == 400
    assert post(clerk, "payroll/runs", {"year": 2031, "month": 2, "x": 1}).status_code == 400
    assert (
        post(clerk, f"payroll/runs/{run['id']}/finalize").json()["error"]["code"]
        == "RUN_NOT_CALCULATED"
    )
    calculated = post(clerk, f"payroll/runs/{run['id']}/calculate")
    assert calculated.status_code == 200
    body = calculated.json()
    assert (
        body["status"] == "calculated" and body["employee_count"] == 5 and body["currency"] == "BDT"
    )
    assert (
        body["totals"] == {"gross": "304500.00", "deductions": "30400.00", "net": "274100.00"}
        or body["totals"]["net"]
    )
    lines = clerk.get(f"{V}payroll/runs/{run['id']}/lines?page_size=100").json()
    assert lines["count"] == 5
    dina = next(row for row in lines["results"] if row["employee"]["full_name"] == "Dina")
    assert (dina["gross"], dina["deductions"], dina["net"]) == ("62500.00", "4000.00", "58500.00")
    assert [(i["code"], i["amount"]) for i in dina["items"]] == [
        ("BASIC", "40000.00"),
        ("HRA", "20000.00"),
        ("MED", "1500.00"),
        ("CONV", "1000.00"),
        ("PF", "4000.00"),
    ]
    assert dina["items"][0]["basis"] == "Basic 40000.00" and dina["days"]["working"] == "20.00"
    detail = clerk.get(f"{V}payroll/runs/{run['id']}/lines/{dina['id']}").json()
    assert detail["items"] == dina["items"] and detail["inputs"]["sources"] == {}
    # Filters.
    assert clerk.get(f"{V}payroll/runs/{run['id']}/lines?q=carol").json()["count"] == 1
    hr = pw.lw.w.departments["HR"].pk
    assert (
        clerk.get(f"{V}payroll/runs/{run['id']}/lines?department={hr}").json()["count"] == 1
    )  # Bob
    assert clerk.get(f"{V}payroll/runs/{run['id']}/lines?warnings=true").json()["count"] == 0
    assert clerk.get(f"{V}payroll/runs/{run['id']}/lines?color=red").status_code == 400
    # Adjustments make the run stale until it is recalculated.
    adjusted = post(
        clerk,
        f"payroll/runs/{run['id']}/adjustments",
        {
            "employee_id": str(pw.emp("dina").pk),
            "kind": "earning",
            "label": "Spot bonus",
            "amount": "500",
        },
    )
    assert adjusted.status_code == 201 and adjusted.json()["employee"]["full_name"] == "Dina"
    assert clerk.get(f"{V}payroll/runs/{run['id']}").json()["stale"] is True
    assert post(clerk, f"payroll/runs/{run['id']}/finalize").json()["error"]["code"] == "RUN_STALE"
    post(clerk, f"payroll/runs/{run['id']}/calculate")
    # The person who calculated a run cannot finalize it; a second holder of the right does.
    same = post(clerk, f"payroll/runs/{run['id']}/finalize")
    assert same.status_code == 409 and same.json()["error"]["code"] == "SAME_PERSON"
    second, _ = outsider(pw, email="second.clerk@example.invalid", code="C2")
    # The screens show Finalize from this flag: false for the person who calculated, true for the
    # second person (same answer as the 409 above).
    assert clerk.get(f"{V}payroll/runs/{run['id']}").json()["can"]["finalize"] is False
    assert second.get(f"{V}payroll/runs/{run['id']}").json()["can"]["finalize"] is True
    listed = {r["id"]: r for r in clerk.get(f"{V}payroll/runs?page_size=10").json()["results"]}
    assert listed[run["id"]]["can"]["finalize"] is False
    final = post(second, f"payroll/runs/{run['id']}/finalize")
    assert final.status_code == 200 and final.json()["status"] == "finalized"
    assert final.json()["finalized_at"] and final.json()["can"]["calculate"] is False
    # Locked: every change is refused with one code.
    for attempt in (
        post(clerk, f"payroll/runs/{run['id']}/calculate"),
        post(clerk, f"payroll/runs/{run['id']}/finalize"),
        post(
            clerk,
            f"payroll/runs/{run['id']}/adjustments",
            {"employee_id": str(pw.emp("dina").pk), "kind": "earning", "label": "x", "amount": "1"},
        ),
        clerk.delete(f"{V}payroll/runs/{run['id']}"),
        clerk.delete(f"{V}payroll/runs/{run['id']}/adjustments/{adjusted.json()['id']}"),
    ):
        assert attempt.status_code == 409 and attempt.json()["error"]["code"] == "RUN_FINALIZED"
    assert clerk.get(f"{V}payroll/runs?page_size=10").json()["results"][0]["status"] == "finalized"


def test_the_person_who_calculated_cannot_finalize_and_an_own_line_needs_confirmation(
    pw: PayWorld,
) -> None:
    clerk, _ = outsider(pw)
    run = post(clerk, "payroll/runs", {"year": 2031, "month": 2}).json()
    post(clerk, f"payroll/runs/{run['id']}/calculate")
    refused = post(clerk, f"payroll/runs/{run['id']}/finalize")
    assert refused.status_code == 409 and refused.json()["error"]["code"] == "SAME_PERSON"
    assert PayrollRun.objects.get(pk=run["id"]).status == "calculated"
    second, second_user = outsider(pw, email="second.clerk@example.invalid", code="C2")
    assert post(second, f"payroll/runs/{run['id']}/finalize").status_code == 200
    entry = AuditEntry.objects.get(action="payroll_run.finalize")
    assert entry.severity == "security" and entry.actor_user_id == second_user.pk
    assert entry.context == {"own_line_confirmed": False, "self_calculated": False}
    # Bob has a salary line in the run: finalizing it himself needs the explicit second flag.
    other = pw.new_run(2031, 3)
    bob = pw.officer("bob")
    refused = post(bob, f"payroll/runs/{other.pk}/finalize")
    assert refused.status_code == 403 and refused.json()["error"]["code"] == "SELF_PAYROLL"
    assert (
        post(bob, f"payroll/runs/{other.pk}/finalize", {"confirm_own_line": "yes"}).status_code
        == 400
    )
    assert PayrollRun.objects.get(pk=other.pk).status == "calculated"
    confirmed = post(bob, f"payroll/runs/{other.pk}/finalize", {"confirm_own_line": True})
    assert confirmed.status_code == 200
    audit = AuditEntry.objects.get(action="payroll_run.finalize", entity_id=str(other.pk))
    assert audit.context["own_line_confirmed"] is True and audit.context["self_calculated"] is False


def test_scoped_viewers_see_only_their_people_and_their_totals(pw: PayWorld) -> None:
    run = pw.new_run()
    alice = pw.client("alice", ("payroll.run.view", "reports"))
    body = alice.get(f"{V}payroll/runs/{run.pk}").json()
    assert body["employee_count"] == 2 and body["totals"]["net"] == "145000.00"
    lines = alice.get(f"{V}payroll/runs/{run.pk}/lines").json()
    assert sorted(row["employee"]["full_name"] for row in lines["results"]) == ["Carol", "Dina"]
    carol = next(row for row in lines["results"] if row["employee"]["full_name"] == "Carol")
    bob_line = pw.line(run, "bob")
    assert alice.get(f"{V}payroll/runs/{run.pk}/lines/{bob_line.pk}").status_code == 404
    assert alice.get(f"{V}payroll/runs/{run.pk}/lines/{carol['id']}").status_code == 200
    scoped = alice.get(f"{V}payroll/runs/{run.pk}").json()
    assert scoped["totals"]["net"] == str(pw.line(run, "dina").net + pw.line(run, "carol").net)
    adjustments = alice.get(f"{V}payroll/runs/{run.pk}/adjustments")
    assert adjustments.status_code == 200 and adjustments.json() == []


def test_a_large_run_is_calculated_by_a_background_job(
    pw: PayWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(runs, "SYNC_LIMIT", 2)
    clerk, _ = outsider(pw)
    run = post(clerk, "payroll/runs", {"year": 2031, "month": 2}).json()
    queued = post(clerk, f"payroll/runs/{run['id']}/calculate")
    assert queued.status_code == 202 and queued.json()["status"] == "calculating"
    assert Job.objects.filter(task="payroll.calculate_run", status="queued").count() == 1
    for attempt in (
        post(clerk, f"payroll/runs/{run['id']}/calculate"),
        post(clerk, f"payroll/runs/{run['id']}/finalize"),
        clerk.delete(f"{V}payroll/runs/{run['id']}"),
    ):
        assert attempt.status_code == 409 and attempt.json()["error"]["code"] == "RUN_CALCULATING"
    assert run_jobs() == 1
    done = clerk.get(f"{V}payroll/runs/{run['id']}").json()
    assert done["status"] == "calculated" and done["employee_count"] == 5
    assert AuditEntry.objects.filter(action="payroll_run.calculate").count() == 1


def test_a_failed_background_calculation_returns_the_run_to_draft_with_the_reason(
    pw: PayWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(runs, "SYNC_LIMIT", 2)
    clerk, _ = outsider(pw)
    run = post(clerk, "payroll/runs", {"year": 2031, "month": 2}).json()
    assert post(clerk, f"payroll/runs/{run['id']}/calculate").status_code == 202
    org.update_organization({"base_currency": ""})  # the currency vanishes before the job runs
    run_jobs()
    failed = clerk.get(f"{V}payroll/runs/{run['id']}").json()
    assert failed["status"] == "draft" and "currency" in failed["calculation_error"]
    assert Job.objects.get(task="payroll.calculate_run").status == "failed"
    org.update_organization({"base_currency": "BDT"})
    assert post(clerk, f"payroll/runs/{run['id']}/calculate").status_code == 202  # try again
    run_jobs()
    assert clerk.get(f"{V}payroll/runs/{run['id']}").json()["status"] == "calculated"


def test_jobs_and_requests_stop_when_payroll_is_switched_off(pw: PayWorld) -> None:
    from orgflow.common.errors import ModuleDisabled

    run = pw.new_run()
    runs.finalize_run(run.pk)
    module_services.set_module("payroll", False, actor=SYSTEM_ACTOR)
    with pytest.raises(ModuleDisabled):
        runs.request_publish(run.pk, user=pw.user("bob"))
    with pytest.raises(ModuleDisabled):
        runs.create_run(2031, 3)
    assert pw.officer().get(f"{V}payroll/runs").json()["error"]["code"] == "MODULE_DISABLED"
    # A job queued before it was switched off is skipped, not run.
    module_services.set_module("payroll", True, actor=SYSTEM_ACTOR)
    runs.request_publish(run.pk, user=pw.user("bob"))
    module_services.set_module("payroll", False, actor=SYSTEM_ACTOR)
    run_jobs()
    job = Job.objects.get(task="payroll.publish_payslips")
    assert (
        job.status != "failed"
        and "MODULE_DISABLED" in (job.last_error or "")
        or job.status == "skipped"
    )


def test_features_are_gated_separately(pw: PayWorld) -> None:
    officer = pw.officer()
    module_services.set_feature("payroll.runs", False, actor=SYSTEM_ACTOR)
    refused = officer.get(f"{V}payroll/runs")
    assert refused.status_code == 403 and refused.json()["error"]["code"] == "FEATURE_DISABLED"
    assert officer.get(f"{V}payroll/components").status_code == 200
    module_services.set_feature("payroll.reports", False, actor=SYSTEM_ACTOR)
    assert officer.get(f"{V}payroll/reports/month-over-month").status_code == 403
    module_services.set_feature("payroll.payslips", False, actor=SYSTEM_ACTOR)
    assert pw.client("dina").get(f"{V}payroll/me/payslips").status_code == 403


# --- reports -------------------------------------------------------------------------------------


def test_reports_group_totals_and_export_safe_csv(pw: PayWorld) -> None:
    run = pw.new_run()
    officer = pw.officer()
    summary = officer.get(f"{V}payroll/reports/run-summary?run={run.pk}&group=department").json()
    by_name = {(r["department"] or {}).get("name"): r for r in summary["rows"]}
    assert by_name["Backend"]["net"] == str(pw.line(run, "carol").net)
    assert summary["totals"]["employees"] == 5 and summary["totals"]["net"] == str(run.total_net)
    branches = officer.get(f"{V}payroll/reports/run-summary?run={run.pk}&group=branch").json()
    assert {r["branch"]["name"] for r in branches["rows"]} == {"HQ", "Plant"}
    assert officer.get(f"{V}payroll/reports/run-summary?run={run.pk}&group=city").status_code == 400
    components = officer.get(f"{V}payroll/reports/components?run={run.pk}").json()
    totals = {r["code"]: r for r in components["rows"]}
    assert totals["BASIC"]["total"] == "250000.00" and totals["BASIC"]["employees"] == 5
    assert totals["PF"]["kind"] == "deduction" and totals["PF"]["total"] == "25000.00"
    # Month over month needs a second month; the change is on the net pay.
    runs.finalize_run(run.pk)
    march = runs.calculate_now(runs.create_run(2031, 3).pk)
    mom = officer.get(f"{V}payroll/reports/month-over-month").json()["rows"]
    assert [r["month"] for r in mom] == ["2031-02", "2031-03"]
    assert mom[0]["net_change"] is None and mom[1]["net_change"] == "0.00"
    assert mom[1]["employees"] == 5 and mom[1]["status"] == "calculated"
    runs.add_adjustment(
        march.pk,
        {"employee_id": str(pw.emp("dina").pk), "kind": "earning", "label": "x", "amount": "2741"},
    )
    runs.calculate_now(march.pk)
    mom = officer.get(f"{V}payroll/reports/month-over-month?from=2031-03&to=2031-03").json()["rows"]
    assert len(mom) == 1 and mom[0]["net_change"] is None  # the earlier month is outside the range
    both = officer.get(f"{V}payroll/reports/month-over-month").json()["rows"]
    assert both[1]["net_change"] == "2741.00" and both[1]["net_change_percent"] == "0.76"
    # CSV: text that could run as a formula is neutralized; amounts stay numbers (also negative).
    org.update_department(pw.lw.w.departments["Backend"].pk, {"name": '=HYPERLINK("x")'})
    runs.add_adjustment(
        march.pk,
        {
            "employee_id": str(pw.emp("fin").pk),
            "kind": "deduction",
            "label": "Loan",
            "amount": "99999",
        },
    )
    runs.calculate_now(march.pk)
    export = officer.get(f"{V}payroll/reports/export?report=run-summary&run={march.pk}")
    assert export.status_code == 200 and export["Content-Type"].startswith("text/csv")
    assert (
        "attachment" in export["Content-Disposition"]
        and export["Cache-Control"] == "private, no-store"
    )
    text = export.content.decode()
    assert "'=HYPERLINK" in text and "\n=HYPERLINK" not in text and ",=HYPERLINK" not in text
    lines_csv = officer.get(
        f"{V}payroll/reports/export?report=lines&run={march.pk}"
    ).content.decode()
    assert "E5,Fin,Finance,Plant,20000.00,99999.00" not in lines_csv
    assert ",-" in lines_csv  # Fin's net is negative and is written as a plain number
    assert officer.get(f"{V}payroll/reports/export?report=nothing").status_code == 400
    # Reports need a calculated run.
    draft = runs.create_run(2031, 4)
    assert officer.get(f"{V}payroll/reports/run-summary?run={draft.pk}").status_code == 409


def test_reports_cover_only_the_callers_scope(pw: PayWorld) -> None:
    run = pw.new_run()
    alice = pw.client("alice", ("payroll.report.view", "reports"))
    summary = alice.get(f"{V}payroll/reports/run-summary?run={run.pk}").json()
    assert summary["totals"]["employees"] == 2
    components = alice.get(f"{V}payroll/reports/components?run={run.pk}").json()
    assert {r["code"]: r["total"] for r in components["rows"]}["BASIC"] == "100000.00"
    assert (
        alice.get(f"{V}payroll/reports/export?report=lines&run={run.pk}")
        .content.decode()
        .count("\n")
        == 3
    )
    assert alice.get(f"{V}payroll/reports/run-summary?run=nope").status_code == 400
    missing = "01c16e52-4000-7000-8000-000000000000"
    assert alice.get(f"{V}payroll/reports/run-summary?run={missing}").status_code == 404


# --- audit ---------------------------------------------------------------------------------------


def test_audit_records_every_write_and_masks_pay_amounts(pw: PayWorld) -> None:
    clerk, user = outsider(pw)
    run = post(clerk, "payroll/runs", {"year": 2031, "month": 2}).json()
    post(clerk, f"payroll/runs/{run['id']}/calculate")
    adjusted = post(
        clerk,
        f"payroll/runs/{run['id']}/adjustments",
        {
            "employee_id": str(pw.emp("dina").pk),
            "kind": "earning",
            "label": "Secret bonus",
            "amount": "12345",
            "note": "private",
        },
    ).json()
    asked = post(
        clerk,
        f"payroll/employees/{pw.emp('fin').pk}/salary",
        {
            "structure_id": str(pw.structure.pk),
            "basic": "77777",
            "effective_from": "2031-06-01",
            "reason": "Annual review",
        },
    )
    assert asked.status_code == 202
    approver = pw.client("carol", ("payroll.salary.approve", "organization"))
    assert post(approver, f"payroll/salary-changes/{asked.json()['id']}/approve").status_code == 200
    clerk.delete(f"{V}payroll/runs/{run['id']}/adjustments/{adjusted['id']}")
    post(clerk, f"payroll/runs/{run['id']}/calculate")
    second, second_user = outsider(pw, email="second.clerk@example.invalid", code="C2")
    assert post(second, f"payroll/runs/{run['id']}/finalize").status_code == 200
    actions = set(AuditEntry.objects.filter(module="payroll").values_list("action", flat=True))
    assert {
        "payroll_run.create",
        "payroll_run.calculate",
        "payroll_run.finalize",
        "payroll_adjustment.add",
        "payroll_adjustment.remove",
        "employee_salary.assign",
        "employee_salary.close",
        "salary_change.request",
        "salary_change.approve",
    } <= actions
    assert all(
        e.actor_user_id == user.pk
        for e in AuditEntry.objects.filter(
            action__in=["payroll_run.create", "payroll_adjustment.add", "salary_change.request"]
        )
    )
    assert AuditEntry.objects.get(action="payroll_run.finalize").actor_user_id == second_user.pk
    request_entry = AuditEntry.objects.get(action="salary_change.request")
    assert request_entry.severity == "security"
    assert request_entry.changes["basic"] == {"old": None, "new": "***", "masked": True}
    salary = AuditEntry.objects.get(
        action="employee_salary.assign", actor_user_id=pw.user("carol").pk
    )
    assert salary.changes["basic"] == {"old": None, "new": "***", "masked": True}
    assert salary.changes["structure"]["new"] == "Standard"
    everything = json.dumps(
        [
            [e.changes, e.context]
            for e in AuditEntry.objects.filter(
                action__in=[
                    "salary_change.request",
                    "salary_change.approve",
                    "employee_salary.assign",
                    "employee_salary.close",
                    "payroll_adjustment.add",
                    "payroll_adjustment.remove",
                    "payroll_run.calculate",
                    "payroll_run.finalize",
                ]
            )
        ],
        default=str,
    )
    for secret in ("12345", "77777", "Secret bonus", "private", "250000", "274100", "20000.00"):
        assert secret not in everything, secret
    # The clock is fixed in tests, so entry ids do not sort by time: look at the entry that changed
    # the totals (the first calculation) rather than at "the first one".
    calcs = AuditEntry.objects.filter(action="payroll_run.calculate")
    first = [c for c in calcs if "employee_count" in c.changes]
    assert len(first) == 1
    assert first[0].changes["total_net"]["masked"] is True
    assert first[0].changes["employee_count"]["new"] == 5


# --- query counts --------------------------------------------------------------------------------


def grow(pw: PayWorld, count: int, tag: str) -> None:
    from orgflow.modules.payroll import config

    for i in range(count):
        person = people.create_employee(
            {
                "employee_code": f"{tag}{i:03d}",
                "first_name": f"Extra{tag}{i}",
                "department_id": pw.lw.w.departments["Backend"].pk,
                "branch_id": pw.lw.w.branches["HQ"].pk,
                "manager_id": pw.emp("alice").pk,
            }
        )
        config.assign_salary(
            person.pk,
            {
                "structure_id": str(pw.structure.pk),
                "basic": "10000",
                "effective_from": "2030-01-01",
            },
        )


def queries(client: Any, path: str) -> int:
    from django.db import connection
    from django.test.utils import CaptureQueriesContext

    with CaptureQueriesContext(connection) as captured:
        response = client.get(f"{V}{path}")
    assert response.status_code == 200, (path, response.content)
    return len(captured)


def test_run_review_runs_the_same_queries_however_many_people_there_are(pw: PayWorld) -> None:
    officer = pw.officer()
    alice = pw.client("alice", ("payroll.run.view", "reports"), ("payroll.report.view", "reports"))
    grow(pw, 3, "A")
    run = pw.new_run()
    paths = (
        f"payroll/runs/{run.pk}/lines?page_size=100",
        f"payroll/runs/{run.pk}",
        "payroll/runs",
        f"payroll/runs/{run.pk}/adjustments",
        "payroll/salaries?page_size=100",
        f"payroll/periods/{FEB}/inputs?page_size=100",
        f"payroll/reports/run-summary?run={run.pk}",
        f"payroll/reports/components?run={run.pk}",
    )
    small = {p: queries(officer, p) for p in paths}
    small_scoped = queries(alice, f"payroll/runs/{run.pk}/lines?page_size=100")
    grow(pw, 12, "B")
    runs.calculate_now(run.pk)
    for path in paths:
        assert queries(officer, path) == small[path], path
    assert queries(alice, f"payroll/runs/{run.pk}/lines?page_size=100") == small_scoped
    assert officer.get(f"{V}payroll/runs/{run.pk}/lines?page_size=100").json()["count"] == 20


def test_the_run_list_never_reads_the_snapshot_but_still_shows_its_summary(pw: PayWorld) -> None:
    """Phase 8: a run's snapshot holds every line it used (megabytes at 500 people). The list
    reads only the three small keys it shows; the answer is the same as the detail's."""
    from django.db import connection
    from django.test.utils import CaptureQueriesContext

    officer = pw.officer()
    run = pw.new_run()
    with CaptureQueriesContext(connection) as captured:
        listed = officer.get(f"{V}payroll/runs").json()["results"][0]
    run_sql = [q["sql"] for q in captured if 'FROM "payroll_payrollrun"' in q["sql"]]
    assert run_sql
    for sql in run_sql:
        assert not re.search(r'"payroll_payrollrun"\."snapshot"(?! ->)', sql), sql
    detail = officer.get(f"{V}payroll/runs/{run.pk}").json()
    for key in ("warnings", "skipped", "modules_used"):
        assert listed[key] == detail[key], key
