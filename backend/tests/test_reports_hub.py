"""The reports hub (registry), the employee report (RPT-01) and the department report (RPT-10)."""

import datetime as dt
import re
from collections.abc import Iterator
from typing import Any

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from orgflow.modules.modules.interface import (
    DepartmentContext,
    Figure,
    ReportDescriptor,
    Section,
    current,
    department_sections,
    register_department_provider,
    register_report,
    visible_reports,
)
from orgflow.modules.people import interface as people
from tests.pay_world import FEB, OFFICER, PayWorld

V = "/api/v1/"
pytestmark = pytest.mark.django_db

OTHER_MODULES = ("attendance", "finance", "requisitions", "tasks", "projects")


@pytest.fixture
def rw(pw: PayWorld) -> Iterator[PayWorld]:
    for key in OTHER_MODULES:
        module_services.set_module(key, True, actor=SYSTEM_ACTOR)
    yield pw


def keys(response: Any) -> list[str]:
    return [r["key"] for r in response.json()["results"]]


def sections(response: Any) -> dict[str, Any]:
    return {s["key"]: s for s in response.json()["sections"]}


def figures(section: Any) -> dict[str, Any]:
    return {f["key"]: f["value"] for f in section["figures"]}


# --- the hub ---------------------------------------------------------------------------------


def test_the_hub_lists_only_reports_the_caller_may_open(rw: PayWorld) -> None:
    lw = rw.lw
    assert keys(lw.client("dina").get(f"{V}reports")) == []
    lw.grant("bob", ("people.report.view", "department"), ("leave.report.view", "own"))
    found = keys(lw.client("bob").get(f"{V}reports"))
    assert found == ["people.employees", "leave.report"]
    rows = lw.client("bob").get(f"{V}reports").json()["results"]
    assert rows[0]["module_name"] == "People"
    assert rows[0]["path"] == "/reports/employees"
    assert rows[0]["csv"] is True


def test_the_hub_needs_a_signed_in_user() -> None:
    from rest_framework.test import APIClient

    assert APIClient().get(f"{V}reports").status_code in (401, 403)


def test_a_disabled_module_or_feature_removes_its_reports(rw: PayWorld) -> None:
    lw = rw.lw
    lw.grant("bob", ("leave.report.view", "organization"), ("tasks.report.view", "organization"))
    assert {"leave.report", "tasks.report"} <= set(keys(lw.client("bob").get(f"{V}reports")))
    module_services.set_module("projects", False, actor=SYSTEM_ACTOR)
    module_services.set_module("tasks", False, actor=SYSTEM_ACTOR)
    assert keys(lw.client("bob").get(f"{V}reports")) == ["leave.report"]
    module_services.set_feature("leave.reports", False, actor=SYSTEM_ACTOR)
    assert keys(lw.client("bob").get(f"{V}reports")) == []


def test_payroll_reports_need_the_payroll_permission(rw: PayWorld) -> None:
    lw = rw.lw
    lw.grant("bob", ("organization.report.view", "organization"))
    assert "payroll.reports" not in keys(lw.client("bob").get(f"{V}reports"))
    lw.grant("bob", ("payroll.report.view", "own"))
    assert "payroll.reports" in keys(lw.client("bob").get(f"{V}reports"))


def test_the_administrator_sees_no_business_reports(rw: PayWorld) -> None:
    client = rw.lw.client("dan")
    assert keys(client.get(f"{V}reports")) == []
    assert client.get(f"{V}reports/employees").status_code == 403
    assert client.get(f"{V}reports/departments").status_code == 403


def test_registration_refuses_unknown_modules_features_and_permissions(rw: PayWorld) -> None:
    base = dict(key="x", title="X", description="", path="/x")
    for bad in (
        dict(module="nope", permission="people.report.view"),
        dict(module="people", permission="people.nope.view"),
        dict(module="people", permission="people.report.view", feature="people.nope"),
    ):
        with pytest.raises(ValueError):
            register_report(ReportDescriptor(**base, **bad))  # type: ignore[arg-type]
    assert current().registry.has_permission("people.report.view")
    assert visible_reports(rw.lw.user("dan")) == []


# --- the employee report ---------------------------------------------------------------------


def employee_report(client: Any, query: str = "") -> Any:
    return client.get(f"{V}reports/employees?{query}")


def test_the_employee_report_counts_headcount_joiners_and_leavers(rw: PayWorld) -> None:
    lw = rw.lw
    lw.grant("bob", ("people.report.view", "organization"))
    people.update_employee(lw.emp("dina"), {"joined_on": "2031-02-10"})
    people.update_employee(lw.emp("fin"), {"joined_on": "2020-01-01"})
    people.deactivate_employee(lw.emp("fin"), left_on=dt.date(2031, 2, 20))
    body = employee_report(lw.client("bob"), "from=2031-01-01&to=2031-03-03").json()
    assert body["totals"] == {"headcount": 4, "joiners": 1, "leavers": 1}
    departments = {r["label"]: r for r in body["groups"]["department"]}
    assert departments["Mobile"]["joiners"] == 1
    assert departments["Finance"]["leavers"] == 1
    assert departments["Finance"]["headcount"] == 0
    assert {d["key"] for d in body["dimensions"]} == {"department", "branch", "job_title"}
    assert sum(r["headcount"] for r in body["groups"]["branch"]) == 4
    # A period that excludes the leaver leaves the person out of the joiners and leavers.
    later = employee_report(lw.client("bob"), "from=2031-03-01&to=2031-03-03").json()
    assert later["totals"] == {"headcount": 4, "joiners": 0, "leavers": 0}


def test_the_employee_report_follows_the_callers_scope(rw: PayWorld) -> None:
    lw = rw.lw
    lw.grant("alice", ("people.report.view", "department"))
    body = employee_report(lw.client("alice")).json()
    # Alice works in Engineering; its range includes Backend and Mobile.
    assert body["totals"]["headcount"] == 3
    assert {r["label"] for r in body["groups"]["department"]} == {
        "Engineering",
        "Backend",
        "Mobile",
    }
    lw.grant("carol", ("people.report.view", "reports"))
    assert employee_report(lw.client("carol")).json()["totals"]["headcount"] == 1
    assert employee_report(lw.client("dina")).status_code == 403


def test_the_employee_report_filters(rw: PayWorld) -> None:
    lw = rw.lw
    lw.grant("bob", ("people.report.view", "organization"))
    client = lw.client("bob")
    engineering = str(lw.w.departments["Engineering"].pk)
    body = employee_report(client, f"department={engineering}").json()
    assert body["totals"]["headcount"] == 3
    plant = str(lw.w.branches["Plant"].pk)
    assert employee_report(client, f"branch={plant}").json()["totals"]["headcount"] == 2
    people.update_employee(lw.emp("alice"), {"job_title": "CTO"})
    body = employee_report(client, "job_title=cto").json()
    assert body["totals"]["headcount"] == 1
    assert employee_report(client, "branch=nope").status_code == 400
    assert employee_report(client, "from=2031-05-01&to=2031-04-01").status_code == 400
    assert employee_report(client, "employment_type=contract").status_code == 400
    assert employee_report(client, "surprise=1").status_code == 400


def set_employment_type(lw: Any, name: str, value: str) -> None:
    from orgflow.modules.hr.models import HrField, HrFieldValue

    HrFieldValue.objects.update_or_create(
        employee_id=lw.emp(name),
        field=HrField.objects.get(key="employment_type"),
        defaults={"value": value},
    )


def test_hr_adds_the_employment_type_grouping_only_while_it_is_on(rw: PayWorld) -> None:
    lw = rw.lw
    lw.grant("bob", ("people.report.view", "organization"), ("hr.profile.view", "organization"))
    client = lw.client("bob")
    assert "employment_type" not in employee_report(client).json()["groups"]
    module_services.set_module("hr", True, actor=SYSTEM_ACTOR)
    set_employment_type(lw, "alice", "permanent")
    set_employment_type(lw, "carol", "contract")
    set_employment_type(lw, "dina", "contract")
    body = employee_report(client).json()
    kinds = {r["label"]: r["headcount"] for r in body["groups"]["employment_type"]}
    assert kinds == {"Contract": 2, "Not set": 2, "Permanent": 1}
    only = employee_report(client, "employment_type=contract").json()
    assert only["totals"]["headcount"] == 2
    module_services.set_module("hr", False, actor=SYSTEM_ACTOR)
    assert "employment_type" not in employee_report(client).json()["groups"]
    assert employee_report(client, "employment_type=contract").status_code == 400


def test_the_employment_type_grouping_needs_hr_profile_access_to_every_person(
    rw: PayWorld,
) -> None:
    """Without it a filter down to one person would show that person's HR value."""
    lw = rw.lw
    module_services.set_module("hr", True, actor=SYSTEM_ACTOR)
    set_employment_type(lw, "alice", "permanent")
    lw.grant("bob", ("people.report.view", "organization"))
    client = lw.client("bob")
    assert "employment_type" not in employee_report(client).json()["groups"]
    assert employee_report(client, "employment_type=permanent").status_code == 400
    # Reaching only some of the people counted is not enough either.
    lw.grant("bob", ("hr.profile.view", "department"))
    assert "employment_type" not in employee_report(client).json()["groups"]
    lw.grant("bob", ("hr.profile.view", "organization"))
    assert "employment_type" in employee_report(client).json()["groups"]
    # A report narrowed to the people the HR permission reaches shows it.
    lw.grant("carol", ("people.report.view", "department"), ("hr.profile.view", "department"))
    assert "employment_type" in employee_report(lw.client("carol")).json()["groups"]


def test_a_private_employment_type_stays_hidden_without_hr_private_access(rw: PayWorld) -> None:
    from orgflow.modules.hr.models import HrField

    lw = rw.lw
    module_services.set_module("hr", True, actor=SYSTEM_ACTOR)
    HrField.objects.filter(key="employment_type").update(private=True)
    set_employment_type(lw, "alice", "permanent")
    lw.grant("bob", ("people.report.view", "organization"), ("hr.profile.view", "organization"))
    client = lw.client("bob")
    assert "employment_type" not in employee_report(client).json()["groups"]
    assert employee_report(client, "employment_type=permanent").status_code == 400
    lw.grant("bob", ("hr.private.view", "organization"))
    assert "employment_type" in employee_report(client).json()["groups"]


def test_the_default_period_ends_on_the_organizations_date(
    rw: PayWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    from orgflow.common import clock
    from orgflow.modules.organization import interface as org

    lw = rw.lw
    lw.grant("bob", ("people.report.view", "organization"))
    org.update_organization({"timezone": "Asia/Dhaka"})  # UTC+6
    monkeypatch.setattr(clock, "now", lambda: dt.datetime(2031, 12, 31, 20, 0, tzinfo=dt.UTC))
    body = employee_report(lw.client("bob")).json()
    assert (body["from"], body["to"]) == ("2032-01-01", "2032-01-01")


def test_the_employee_csv_is_formula_safe(rw: PayWorld) -> None:
    lw = rw.lw
    lw.grant("bob", ("people.report.view", "organization"))
    people.update_employee(lw.emp("alice"), {"job_title": '=HYPERLINK("http://x")'})
    people.update_employee(lw.emp("carol"), {"job_title": "@SUM(1)"})
    response = lw.client("bob").get(f"{V}reports/employees/export?group=job_title")
    assert response.status_code == 200
    assert response["Content-Type"].startswith("text/csv")
    assert response["X-Content-Type-Options"] == "nosniff"
    text = response.content.decode()
    lines = text.splitlines()
    assert lines[0] == "Job title,Headcount,Joiners,Leavers"
    assert all(not row.startswith(("=", "@", "+", "-")) for row in lines)
    assert "'=HYPERLINK" in text and "'@SUM(1)" in text
    assert lines[-1].startswith("Total,")
    default = lw.client("bob").get(f"{V}reports/employees/export")
    assert default.content.decode().splitlines()[0].startswith("Department,")
    assert lw.client("bob").get(f"{V}reports/employees/export?group=nope").status_code == 400


# --- the department report -------------------------------------------------------------------


def department_report(client: Any, department: Any, query: str = "") -> Any:
    return client.get(f"{V}reports/departments/{department.pk}?{query}")


def test_the_department_report_has_a_section_for_each_enabled_module(rw: PayWorld) -> None:
    lw = rw.lw
    lw.grant("alice", ("organization.report.view", "department"))
    engineering = lw.w.departments["Engineering"]
    body = department_report(lw.client("alice"), engineering, "month=2031-03").json()
    assert body["department"]["name"] == "Engineering"
    assert body["month"] == "2031-03"
    assert body["includes_sub_departments"] is True
    found = sections(department_report(lw.client("alice"), engineering, "month=2031-03"))
    assert set(found) == {
        "people",
        "leave",
        "attendance",
        "finance",
        "requisitions",
        "tasks",
        "projects",
    }
    assert figures(found["people"])["headcount"] == "3"
    assert body["unavailable"] == []


def test_payroll_figures_need_payroll_report_view(rw: PayWorld) -> None:
    lw = rw.lw
    run = rw.new_run()
    assert run.pk
    lw.grant("alice", ("organization.report.view", "department"))
    engineering = lw.w.departments["Engineering"]
    without = department_report(lw.client("alice"), engineering, f"month={FEB}")
    assert "payroll" not in sections(without)
    assert "payroll" not in without.content.decode().lower().replace("payroll run", "")
    lw.grant("alice", ("payroll.report.view", "department"))
    with_perm = department_report(lw.client("alice"), engineering, f"month={FEB}")
    payroll = sections(with_perm)["payroll"]
    assert figures(payroll)["people"] == "3"
    assert all(f["currency"] == "BDT" for f in payroll["figures"] if f["unit"] == "money")
    gross = {f["key"]: f["value"] for f in payroll["figures"]}["gross"]
    assert gross is not None and float(gross) > 0
    # The payroll scope limits the money: "own" reaches only the viewer's own line.
    lw.grant("carol", ("organization.report.view", "department"), ("payroll.report.view", "own"))
    narrow = sections(
        department_report(lw.client("carol"), lw.w.departments["Backend"], f"month={FEB}")
    )
    assert figures(narrow["payroll"])["people"] == "1"


def make_budget(rw: PayWorld, department: Any) -> Any:
    from orgflow.modules.finance.models import Budget

    lw = rw.lw
    return Budget.objects.create(
        name="Year",
        department=department,
        currency="BDT",
        start_date=dt.date(2031, 1, 1),
        end_date=dt.date(2031, 12, 31),
        status=Budget.Status.ACTIVE,
        created_by=lw.user("bob"),
    )


def test_budget_figures_follow_the_budgets_feature(rw: PayWorld) -> None:
    lw = rw.lw
    finance = lw.w.departments["Finance"]
    make_budget(rw, finance)
    lw.grant("bob", ("organization.report.view", "organization"))
    client = lw.client("bob")
    shown = sections(department_report(client, finance, "month=2031-03"))["finance"]
    assert {"budget", "budget_spent", "budget_percent"} <= set(figures(shown))
    module_services.set_feature("finance.budgets", False, actor=SYSTEM_ACTOR)
    hidden = sections(department_report(client, finance, "month=2031-03"))["finance"]
    assert not [k for k in figures(hidden) if k.startswith("budget")]
    assert "budget" not in hidden["note"].lower()
    assert "expenses" in figures(hidden)  # the expenses feature is still on


def test_budget_figures_need_the_department_in_the_viewers_reach(rw: PayWorld) -> None:
    """Finance's own rule: a branch scope reaches people, never a department's budget."""
    lw = rw.lw
    finance = lw.w.departments["Finance"]
    make_budget(rw, finance)
    lw.grant("carol", ("organization.report.view", "branch"))  # Fin works at carol's branch
    narrow = sections(department_report(lw.client("carol"), finance, "month=2031-03"))["finance"]
    assert not [k for k in figures(narrow) if k.startswith("budget")]
    assert "budget" not in narrow["note"].lower()
    engineering = lw.w.departments["Engineering"]
    make_budget(rw, engineering)
    lw.grant("alice", ("organization.report.view", "department"))
    own = sections(department_report(lw.client("alice"), engineering, "month=2031-03"))["finance"]
    assert "budget" in figures(own)


def test_sub_department_budgets_need_the_sub_department_in_reach(rw: PayWorld) -> None:
    from orgflow.modules.finance.models import BudgetLine
    from tests.authz_world import give, make_role

    lw = rw.lw
    engineering = lw.w.departments["Engineering"]
    backend = lw.w.departments["Backend"]
    for department, amount in ((engineering, "100.00"), (backend, "40.00")):
        BudgetLine.objects.create(budget=make_budget(rw, department), allocated=amount)
    role = make_role("eng-only", ("organization.report.view", "department"))
    give(lw.user("alice"), role, ("department", engineering, False))
    narrow = sections(department_report(lw.client("alice"), engineering, "month=2031-03"))
    assert figures(narrow["finance"])["budget"] == "100.00"
    lw.grant("bob", ("organization.report.view", "organization"))
    wide = sections(department_report(lw.client("bob"), engineering, "month=2031-03"))
    assert figures(wide["finance"])["budget"] == "140.00"


def test_the_payroll_section_never_reads_the_run_snapshot(rw: PayWorld) -> None:
    lw = rw.lw
    rw.new_run()
    lw.grant("bob", ("organization.report.view", "organization"), OFFICER[-1])
    with CaptureQueriesContext(connection) as captured:
        body = department_report(
            lw.client("bob"), lw.w.departments["Engineering"], f"month={FEB}"
        ).json()
    assert figures(next(s for s in body["sections"] if s["key"] == "payroll"))["people"] == "3"
    run_sql = [q["sql"] for q in captured if 'FROM "payroll_payrollrun"' in q["sql"]]
    assert run_sql
    for sql in run_sql:
        assert not re.search(r'"payroll_payrollrun"\."snapshot"', sql), sql


def test_payroll_says_so_when_the_month_has_no_run(rw: PayWorld) -> None:
    lw = rw.lw
    lw.grant("bob", ("organization.report.view", "organization"), OFFICER[-1])
    body = department_report(lw.client("bob"), lw.w.departments["Finance"], "month=2031-03").json()
    payroll = next(s for s in body["sections"] if s["key"] == "payroll")
    assert payroll["figures"] == []
    assert "No calculated payroll run" in payroll["note"]


def test_a_module_that_is_off_has_no_section(rw: PayWorld) -> None:
    lw = rw.lw
    lw.grant("bob", ("organization.report.view", "organization"))
    finance = lw.w.departments["Finance"]
    for key in ("finance", "projects", "tasks", "attendance", "requisitions", "leave"):
        module_services.set_module(key, False, actor=SYSTEM_ACTOR)
    assert set(sections(department_report(lw.client("bob"), finance))) == {"people"}


def test_a_department_outside_the_scope_is_not_found(rw: PayWorld) -> None:
    lw = rw.lw
    lw.grant("alice", ("organization.report.view", "department"))
    client = lw.client("alice")
    assert department_report(client, lw.w.departments["Finance"]).status_code == 404
    assert department_report(client, lw.w.departments["Backend"]).status_code == 200
    assert client.get(f"{V}reports/departments/not-an-id").status_code == 404
    listed = client.get(f"{V}reports/departments").json()["results"]
    assert {d["name"] for d in listed} == {"Engineering", "Backend", "Mobile"}
    assert lw.client("dina").get(f"{V}reports/departments").status_code == 403


def test_a_branch_scope_reaches_the_departments_of_its_people(rw: PayWorld) -> None:
    lw = rw.lw
    # Carol works at the Plant branch with Fin (Finance); her own department is Backend.
    lw.grant("carol", ("organization.report.view", "branch"))
    client = lw.client("carol")
    listed = {d["name"] for d in client.get(f"{V}reports/departments").json()["results"]}
    assert listed == {"Finance", "Backend"}
    body = department_report(client, lw.w.departments["Backend"]).json()
    people_section = next(s for s in body["sections"] if s["key"] == "people")
    # Only Carol works in Backend at the Plant branch (Dina is in Mobile).
    assert figures(people_section)["headcount"] == "1"
    assert department_report(client, lw.w.departments["Mobile"]).status_code == 404


def test_the_month_is_validated(rw: PayWorld) -> None:
    lw = rw.lw
    lw.grant("bob", ("organization.report.view", "organization"))
    client = lw.client("bob")
    finance = lw.w.departments["Finance"]
    for bad in ("2031-13", "march", "2031-3-1", "0000-01"):
        assert department_report(client, finance, f"month={bad}").status_code == 400
    assert department_report(client, finance, "surprise=1").status_code == 400
    assert department_report(client, finance).json()["month"] == "2031-03"


def test_the_department_csv_is_formula_safe(rw: PayWorld) -> None:
    from orgflow.modules.organization import interface as org

    lw = rw.lw
    lw.grant("bob", ("organization.report.view", "organization"))
    org.update_department(lw.w.departments["Finance"].pk, {"name": "=SUM(A1)"})
    response = lw.client("bob").get(
        f"{V}reports/departments/{lw.w.departments['Finance'].pk}/export?month=2031-03"
    )
    assert response.status_code == 200
    assert response["Content-Type"].startswith("text/csv")
    lines = response.content.decode().splitlines()
    assert lines[0] == "Department,'=SUM(A1),2031-03"
    assert lines[1] == "Section,Figure,Value,Unit,Currency"
    assert any(row.startswith("People,People now,") for row in lines)


def test_a_failing_provider_is_reported_and_does_not_break_the_page(rw: PayWorld) -> None:
    lw = rw.lw
    lw.grant("bob", ("organization.report.view", "organization"))

    def broken(ctx: DepartmentContext) -> Section:
        raise RuntimeError("boom")

    register_department_provider("tasks", broken, feature="tasks.tasks", order=70)
    try:
        body = department_report(lw.client("bob"), lw.w.departments["Finance"]).json()
    finally:
        from orgflow.modules.tasks import department_summary

        register_department_provider(
            "tasks", department_summary.provider, feature="tasks.tasks", order=70
        )
    assert body["unavailable"] == ["tasks"]
    assert "tasks" not in {s["key"] for s in body["sections"]}
    assert "people" in {s["key"] for s in body["sections"]}


def test_the_figures_count_the_right_people(rw: PayWorld) -> None:
    lw = rw.lw
    lw.grant("bob", ("organization.report.view", "organization"))
    mobile = lw.w.departments["Mobile"]
    found = sections(department_report(lw.client("bob"), mobile, "month=2031-03"))
    assert figures(found["people"]) == {"headcount": "1", "joiners": "0", "leavers": "0"}
    assert figures(found["leave"])["days_taken"] == "0.00"
    # Dina applies and gets approved: the days count in the month they fall in.
    lw.apply("dina", 1, 2)
    from orgflow.modules.leave.models import LeaveApplication

    LeaveApplication.objects.filter(employee_id=lw.emp("dina")).update(status="approved")
    after = sections(department_report(lw.client("bob"), mobile, "month=2031-03"))
    assert figures(after["leave"])["days_taken"] == "2.00"
    other = sections(
        department_report(lw.client("bob"), lw.w.departments["Backend"], "month=2031-03")
    )
    assert figures(other["leave"])["days_taken"] == "0.00"


# --- query counts ----------------------------------------------------------------------------


def grow(rw: PayWorld, count: int, tag: str) -> None:
    for i in range(count):
        people.create_employee(
            {
                "employee_code": f"{tag}{i:03d}",
                "first_name": f"Extra{tag}{i}",
                "department_id": rw.lw.w.departments["Mobile"].pk,
                "branch_id": rw.lw.w.branches["HQ"].pk,
                "manager_id": rw.lw.emp("carol"),
                "job_title": f"Title {i % 4}",
                "joined_on": dt.date(2031, 2, 1 + i % 20),
            }
        )


def queries(client: Any, path: str) -> int:
    with CaptureQueriesContext(connection) as captured:
        response = client.get(f"{V}{path}")
    assert response.status_code == 200, (path, response.content)
    return len(captured)


def test_the_reports_run_the_same_queries_however_many_people_there_are(rw: PayWorld) -> None:
    lw = rw.lw
    module_services.set_module("hr", True, actor=SYSTEM_ACTOR)
    lw.grant(
        "bob",
        ("organization.report.view", "organization"),
        ("people.report.view", "organization"),
        ("payroll.report.view", "organization"),
        ("leave.report.view", "organization"),
    )
    rw.new_run()
    client = lw.client("bob")
    mobile = lw.w.departments["Mobile"].pk
    paths = (
        "reports",
        "reports/employees?from=2031-01-01&to=2031-03-03",
        "reports/employees/export?group=job_title",
        "reports/departments",
        f"reports/departments/{mobile}?month=2031-03",
        f"reports/departments/{mobile}?month={FEB}",
        f"reports/departments/{mobile}/export?month=2031-03",
    )
    for path in paths:
        queries(client, path)  # warm-up: caches and lazily created rows
    small = {p: queries(client, p) for p in paths}
    grow(rw, 12, "Q")
    large = {p: queries(client, p) for p in paths}
    assert large == small


# --- the registration seam -------------------------------------------------------------------


def test_providers_are_asked_only_while_their_module_and_feature_are_on(rw: PayWorld) -> None:
    lw = rw.lw
    calls: list[str] = []

    def probe(ctx: DepartmentContext) -> Section:
        calls.append("asked")
        return Section("tasks", "probe", "Probe", (Figure("n", "N", 1),))

    ctx = DepartmentContext(
        department_id=lw.w.departments["Finance"].pk,
        department_ids=frozenset({lw.w.departments["Finance"].pk}),
        employee_ids=frozenset(),
        start=dt.date(2031, 3, 1),
        end=dt.date(2031, 3, 31),
        today=dt.date(2031, 3, 3),
        viewer=lw.user("bob"),
        reach=lw.w.scope("bob", "organization.report.view"),
    )
    register_department_provider("tasks", probe, feature="tasks.tasks", order=1)
    try:
        module_services.set_module("projects", False, actor=SYSTEM_ACTOR)
        module_services.set_module("tasks", False, actor=SYSTEM_ACTOR)
        assert "probe" not in {s.key for s in department_sections(ctx)[0]}
        assert calls == []
        module_services.set_module("tasks", True, actor=SYSTEM_ACTOR)
        assert "probe" in {s.key for s in department_sections(ctx)[0]}
        assert calls == ["asked"]
    finally:
        from orgflow.modules.tasks import department_summary

        register_department_provider(
            "tasks", department_summary.provider, feature="tasks.tasks", order=70
        )
