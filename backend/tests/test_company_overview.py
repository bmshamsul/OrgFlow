"""The company overview for leadership: providers, scope, money rights, filters and cost.

Clock: Monday 2031-03-03. The world: Alice (Engineering, HQ), Bob (HR, HQ), Carol (Backend, Plant),
Dina (Mobile, HQ), Fin (Finance, Plant). February 2031 is paid and finalized first; then Bob joins
on 1 March, Dina on 2 March and Fin leaves on 2 March, so on 3 March there are four people against
three at the end of February.
"""

import datetime as dt
import json
from decimal import Decimal
from typing import Any

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.finance.models import (
    Advance,
    AdvanceRepayment,
    Budget,
    BudgetLine,
    ExpenseCategory,
    ExpenseClaim,
    ExpenseItem,
)
from orgflow.modules.leave.models import LeaveApplication
from orgflow.modules.modules import services as module_services
from orgflow.modules.modules.interface import (
    MIN_PEOPLE,
    OverviewContext,
    active_providers,
    register_overview_provider,
)
from orgflow.modules.payroll import runs
from orgflow.modules.payroll.models import RunLine
from orgflow.modules.payroll.overview import SMALL, _fold
from orgflow.modules.people import interface as people
from orgflow.modules.people.models import Employee
from orgflow.modules.sales import invoices
from orgflow.modules.tasks.models import Task
from tests.attendance_world import AttWorld
from tests.fin_world import FinWorld
from tests.pay_world import PayWorld
from tests.sales_world import SalesWorld

V = "/api/v1/"
URL = f"{V}reports/overview"
pytestmark = pytest.mark.django_db
MARCH = dt.date(2031, 3, 3)


@pytest.fixture
def world(pw: PayWorld, fw: FinWorld, sw: SalesWorld, aw: AttWorld) -> PayWorld:
    for key in ("requisitions", "tasks"):
        module_services.set_module(key, True, actor=SYSTEM_ACTOR)
    # February is paid and final before people move.
    run = pw.new_run()
    runs.finalize_run(run.pk)
    people.update_employee(pw.lw.emp("bob"), {"joined_on": "2031-03-01"})
    people.update_employee(pw.lw.emp("dina"), {"joined_on": "2031-03-02"})
    people.deactivate_employee(pw.lw.emp("fin"), left_on=dt.date(2031, 3, 2))
    return pw


def get(world: PayWorld, who: str, query: str = "", *grants: tuple[str, str]) -> Any:
    if grants:
        world.lw.grant(who, *grants)
    return world.lw.client(who).get(f"{URL}?{query}" if query else URL)


def cards(response: Any) -> dict[str, Any]:
    assert response.status_code == 200, response.content
    return {c["key"]: c for c in response.json()["cards"]}


def sections(response: Any) -> dict[str, Any]:
    return {s["id"]: s for s in response.json()["sections"]}


PEOPLE = ("people.report.view", "organization")
PAY = ("payroll.cost.view", "organization")


# --- people -----------------------------------------------------------------------------------


def test_people_numbers_change_trend_and_sentence(world: PayWorld) -> None:
    response = get(world, "bob", "", PEOPLE)
    body = response.json()
    assert body["period"]["key"] == "month"
    assert body["period"]["from"] == "2031-03-01" and body["period"]["to"] == "2031-03-31"
    assert body["previous_period"] == {"from": "2031-02-01", "to": "2031-02-28"}
    found = cards(response)
    head = found["headcount"]
    assert (head["value"], head["previous"], head["change"]) == ("4", "3", "1")
    assert head["change_percent"] == "33.3"
    assert len(head["trend"]) == 12 and head["trend"][-1] == "4" and head["trend"][-2] == "3"
    assert head["link"].startswith("/reports/employees")
    assert found["joiners"]["value"] == "2" and found["joiners"]["previous"] == "0"
    assert found["leavers"]["value"] == "1" and found["leavers"]["trend"][-1] == "1"
    # 1 leaver on the average of 3 (end of February) and 4 (now) people.
    turnover = found["turnover"]
    assert (turnover["value"], turnover["unit"], turnover["previous"]) == ("28.6", "percent", "0")
    assert sections(response)["people-headcount"]["sentence"] == (
        "Headcount rose by 1 since last month, mostly in HR."
    )
    chart = sections(response)["people-headcount"]["chart"]
    assert chart["type"] == "stacked_bars"
    assert sum(sum(s["values"]) for s in chart["series"]) == 4


def test_scope_department_branch_and_whole_company(world: PayWorld) -> None:
    lw = world.lw
    lw.grant("bob", PEOPLE)
    lw.grant("alice", ("people.report.view", "department"))
    lw.grant("dina", ("people.report.view", "branch"))
    assert cards(get(world, "bob"))["headcount"]["value"] == "4"
    # Alice's range is Engineering with Backend and Mobile: herself, Carol and Dina.
    assert cards(get(world, "alice"))["headcount"]["value"] == "3"
    # Dina's office is HQ: Alice, Bob and Dina.
    assert cards(get(world, "dina"))["headcount"]["value"] == "3"


def test_filters_narrow_and_outside_reach_is_not_found(world: PayWorld) -> None:
    lw = world.lw
    lw.grant("bob", PEOPLE)
    lw.grant("alice", ("people.report.view", "department"))
    eng, fin = lw.w.departments["Engineering"], lw.w.departments["Finance"]
    plant = lw.w.branches["Plant"]
    both = get(world, "bob", f"department={eng.pk}&branch={plant.pk}")
    assert cards(both)["headcount"]["value"] == "1"  # Carol
    assert both.json()["filters_applied"]["department"]["name"] == "Engineering"
    assert cards(both)["headcount"]["link"].endswith(f"branch={plant.pk}&department={eng.pk}") or (
        f"department={eng.pk}" in cards(both)["headcount"]["link"]
    )
    # Alice cannot ask for Finance (outside her range) and gets the same answer as for nothing.
    assert get(world, "alice", f"department={fin.pk}").status_code == 404
    assert get(world, "alice", f"department={eng.pk}").status_code == 200
    assert get(world, "bob", "department=00000000-0000-0000-0000-000000000000").status_code == 404
    assert get(world, "bob", "branch=nope").status_code == 400
    assert get(world, "bob", "surprise=1").status_code == 400


def test_periods(world: PayWorld) -> None:
    lw = world.lw
    lw.grant("bob", PEOPLE)
    quarter = get(world, "bob", "period=quarter").json()
    assert quarter["period"]["from"] == "2031-01-01" and quarter["period"]["to"] == "2031-03-31"
    assert quarter["previous_period"] == {"from": "2030-10-01", "to": "2030-12-31"}
    year = get(world, "bob", "period=year").json()
    assert year["previous_period"] == {"from": "2030-01-01", "to": "2030-12-31"}
    custom = get(world, "bob", "from=2031-02-01&to=2031-02-10").json()
    assert custom["period"]["key"] == "custom"
    assert custom["previous_period"] == {"from": "2031-01-22", "to": "2031-01-31"}
    assert get(world, "bob", "period=week").status_code == 400
    assert get(world, "bob", "from=2031-02-01").status_code == 400
    assert get(world, "bob", "from=2031-02-10&to=2031-02-01").status_code == 400
    assert get(world, "bob", "from=nope&to=2031-02-01").status_code == 400


# --- access ------------------------------------------------------------------------------------


def test_the_administrator_and_nobody_get_403_and_anonymous_401(world: PayWorld) -> None:
    from rest_framework.test import APIClient

    assert world.lw.client("dan").get(URL).status_code == 403
    assert world.lw.client("dina").get(URL).status_code == 403
    assert APIClient().get(URL).status_code in (401, 403)


def test_a_disabled_module_hides_its_provider(world: PayWorld) -> None:
    lw = world.lw
    lw.grant("bob", PEOPLE, ("sales.report.view", "organization"))
    assert "invoiced" in cards(get(world, "bob"))
    module_services.set_module("sales", False, actor=SYSTEM_ACTOR)
    found = cards(get(world, "bob"))
    assert "invoiced" not in found and "headcount" in found
    # Somebody whose only right belongs to the module that is off has nothing to open.
    lw.grant("carol", ("sales.report.view", "organization"))
    assert get(world, "carol").status_code == 403


# --- payroll: totals only ---------------------------------------------------------------------


def test_payroll_cost_needs_the_aggregate_right_and_is_a_total(world: PayWorld) -> None:
    lw = world.lw
    lw.grant("bob", PEOPLE, ("payroll.report.view", "organization"))
    assert "payroll_cost" not in cards(get(world, "bob", "period=quarter"))
    lw.grant("bob", PAY)
    response = get(world, "bob", "period=quarter")
    card = cards(response)["payroll_cost"]
    from orgflow.modules.payroll.models import PayrollRun

    run = PayrollRun.objects.get()
    total = sum(RunLine.objects.filter(run=run).values_list("gross", flat=True))
    assert card["unit"] == "money" and card["currency"] == "BDT"
    assert Decimal(card["value"]) == total
    assert card["previous"] is None
    assert card["trend"][10] == card["value"] and card["trend"].count(None) == 11
    section = sections(response)["money-payroll"]
    assert section["chart"]["type"] == "columns" and section["chart"]["currency"] == "BDT"
    assert section["sentence"].startswith(f"Payroll cost was BDT {total:,.0f} for February 2031")
    # No person is named anywhere in what payroll adds.
    text = json.dumps([card, section])
    for person in ("Alice", "Bob", "Carol", "Dina", "Fin", "E1", "E2", "E3", "E4", "E5"):
        assert person not in text
    for e in Employee.objects.all():
        assert str(e.pk) not in text


def test_small_groups_fold_so_nobody_can_be_subtracted() -> None:
    # Two people in each of two departments: both are too small, together they are enough.
    folded = _fold({"A": (Decimal(100), 2), "B": (Decimal(50), 2)})
    assert folded == {SMALL: Decimal(150)}
    # A big group stays, a small one that is too small alone joins the smallest kept group.
    folded = _fold({"Big": (Decimal(300), 3), "Mid": (Decimal(200), 4), "One": (Decimal(10), 1)})
    assert folded == {"Big": Decimal(300), "Mid": Decimal(210)}
    assert _fold({"Two": (Decimal(5), 2)}) == {"Everyone": Decimal(5)}
    assert sum(_fold({"A": (Decimal(1), 1), "B": (Decimal(2), 5)}).values()) == Decimal(3)
    assert MIN_PEOPLE == 3


def test_payroll_over_too_few_people_is_not_shown(world: PayWorld) -> None:
    lw = world.lw
    # Carol's reports are Dina alone: one person, so no card and no chart at all.
    lw.grant("carol", ("payroll.cost.view", "reports"))
    response = get(world, "carol", "period=quarter")
    assert response.status_code == 200
    assert response.json()["cards"] == [] and response.json()["sections"] == []
    # Alice's department range has Alice, Carol and Dina: three people, shown.
    lw.grant("alice", ("payroll.cost.view", "department"))
    assert "payroll_cost" in cards(get(world, "alice", "period=quarter"))
    run = RunLine.objects.filter(
        employee_id__in=[world.emp(n).pk for n in ("alice", "carol", "dina")]
    )
    assert Decimal(cards(get(world, "alice", "period=quarter"))["payroll_cost"]["value"]) == sum(
        r.gross for r in run
    )


# --- finance -----------------------------------------------------------------------------------


@pytest.fixture
def finance(world: PayWorld) -> PayWorld:
    lw = world.lw
    category = ExpenseCategory.objects.get(name="Meals")
    mobile, hq = lw.w.departments["Mobile"], lw.w.branches["HQ"]
    dina, bob = lw.user("dina"), lw.user("bob")

    def claim(
        status: str, total: str, approved: dt.datetime, reimbursed: dt.datetime | None
    ) -> Any:
        made = ExpenseClaim.objects.create(
            employee=lw.w.employees["dina"],
            title="Visit",
            status=status,
            total=Decimal(total),
            currency="BDT",
            department=mobile,
            branch=hq,
            approved_at=approved,
            reimbursed_at=reimbursed,
            created_by=dina,
        )
        ExpenseItem.objects.create(
            claim=made, date=dt.date(2031, 3, 1), category=category, description="x", amount=total
        )
        return made

    utc = dt.UTC
    claim("approved", "400", dt.datetime(2031, 3, 1, 9, tzinfo=utc), None)
    claim(
        "reimbursed",
        "300",
        dt.datetime(2031, 2, 10, 9, tzinfo=utc),
        dt.datetime(2031, 3, 1, 9, tzinfo=utc),
    )
    budget = Budget.objects.create(
        name="Mobile 2031",
        department=mobile,
        currency="BDT",
        start_date=dt.date(2031, 1, 1),
        end_date=dt.date(2031, 12, 31),
        status="active",
        created_by=bob,
    )
    BudgetLine.objects.create(budget=budget, category=None, allocated=Decimal("1000"))
    advance = Advance.objects.create(
        employee=lw.w.employees["dina"],
        purpose="Fair",
        amount=Decimal("5000"),
        currency="BDT",
        requested_on=dt.date(2031, 2, 1),
        expected_settlement_on=dt.date(2031, 4, 1),
        status="partly_repaid",
        department=mobile,
        branch=hq,
        created_by=dina,
    )
    AdvanceRepayment.objects.create(
        advance=advance, date=MARCH, amount=Decimal("1000"), method="cash", recorded_by=bob
    )
    return world


def test_finance_claims_advances_and_budget(finance: PayWorld) -> None:
    response = get(finance, "bob", "", ("finance.report.view", "organization"))
    found = cards(response)
    assert (found["claims_to_pay"]["value"], found["claims_to_pay"]["previous"]) == ("1", "1")
    assert (found["claims_to_pay_amount"]["value"], found["claims_to_pay_amount"]["previous"]) == (
        "400",
        "300",
    )
    assert found["claims_to_pay_amount"]["trend"][-1] == "400"
    assert found["advances_out"]["value"] == "4000"
    # The budget right is separate: report.view alone shows no budget.
    assert "budget_used" not in found and "money-budgets" not in sections(response)
    summary = get(finance, "bob", "", ("finance.budget_summary.view", "organization"))
    found = cards(summary)
    assert found["budget_used"]["value"] == "70" and found["budget_used"]["unit"] == "percent"
    section = sections(summary)["money-budgets"]
    assert section["chart"]["type"] == "paired_bars"
    assert section["chart"]["categories"] == ["Mobile"]
    assert [s["values"] for s in section["chart"]["series"]] == [[1000.0], [700.0]]
    assert section["sentence"] == (
        "Spending is BDT 700 of BDT 1,000 budgeted (70%); Mobile has used the most at 70%."
    )


def test_budget_totals_follow_the_department_and_never_an_office(finance: PayWorld) -> None:
    lw = world = finance.lw
    # The summary right alone gives only the budget part, to the department that owns it.
    lw.grant("dina", ("finance.budget_summary.view", "department"))
    only = get(finance, "dina")
    assert set(cards(only)) == {"budget_used"}
    # Carol's department (Backend) does not own the Mobile budget.
    lw.grant("carol", ("finance.budget_summary.view", "department"))
    assert cards(get(finance, "carol")) == {}
    # An office scope reaches people, not a department's budget.
    lw.grant("alice", ("finance.budget_summary.view", "branch"))
    assert cards(get(finance, "alice")) == {}
    # An office filter hides budgets even from the company-wide right (they have no office).
    lw.grant("bob", ("finance.budget_summary.view", "organization"))
    plant = world.w.branches["HQ"]
    assert cards(get(finance, "bob", f"branch={plant.pk}")) == {}


# --- sales, leave, work ------------------------------------------------------------------------


def test_sales_invoiced_collected_customers_and_quotations(world: PayWorld, sw: SalesWorld) -> None:
    sw.exec("dina")
    sw.grant("dina", ("sales.payment.record", "own"))
    invoice = sw.issued("dina")  # 2 x 1000 + 15% VAT = 2300
    invoices.record_payment(
        invoice.pk,
        {"paid_on": MARCH.isoformat(), "amount": "1000", "method": "bank"},
        user=sw.user("dina"),
    )
    sent = sw.quote("dina")
    from orgflow.modules.sales import quotations

    quotations.send(sent.pk, user=sw.user("dina"))
    sw.quote("dina")
    response = get(world, "bob", "", ("sales.report.view", "organization"))
    found = cards(response)
    assert (found["invoiced"]["value"], found["invoiced"]["previous"]) == ("2300", "0")
    assert found["collected"]["value"] == "1000" and found["invoiced"]["trend"][-1] == "2300"
    assert found["open_quotations"]["value"] == "2"
    money = sections(response)["sales-money"]
    assert money["chart"]["type"] == "paired_bars"
    assert money["chart"]["series"][0]["values"][-1] == 2300.0
    assert money["sentence"] == "Invoiced BDT 2,300 and collected BDT 1,000."
    customers = sections(response)["sales-customers"]
    assert customers["chart"]["categories"] == ["Acme Traders"]
    assert customers["sentence"] == (
        "Acme Traders is the biggest customer with BDT 2,300, 100% of what was invoiced."
    )
    quotes = sections(response)["sales-quotations"]
    assert (
        quotes["sentence"] == "2 quotations are open, 1 of them waiting for the customer's answer."
    )
    # A salesperson sees only the documents of their own scope.
    sw.grant("carol", ("sales.report.view", "own"))
    assert cards(get(world, "carol"))["invoiced"]["value"] == "0"


def test_leave_today_and_days_by_type(world: PayWorld) -> None:
    lw = world.lw
    for who, days in (("carol", 1), ("alice", 2)):
        LeaveApplication.objects.create(
            employee=lw.w.employees[who],
            leave_type=lw.annual,
            start_date=MARCH,
            end_date=MARCH + dt.timedelta(days=days - 1),
            days=Decimal(days),
            status="approved",
            created_by=lw.user(who),
        )
    response = get(world, "bob", "", ("leave.report.view", "organization"))
    found = cards(response)
    assert found["on_leave_today"]["value"] == "2"
    # Alice's second day is tomorrow: only the days up to today are counted.
    assert found["leave_days"]["value"] == "2" and found["leave_days"]["previous"] == "0"
    section = sections(response)["time-leave"]
    assert section["chart"]["categories"] == ["Annual"]
    assert section["sentence"] == "People took 2 days of leave, 2 days more than last month."


def test_attendance_rate_and_present_today(world: PayWorld) -> None:
    from orgflow.modules.attendance.models import AttendanceRecord

    lw = world.lw
    for who in ("alice", "carol"):
        AttendanceRecord.objects.create(
            employee=lw.w.employees[who],
            work_date=MARCH,
            check_in_at=dt.datetime(2031, 3, 3, 9, 0, tzinfo=dt.UTC),
            check_out_at=dt.datetime(2031, 3, 3, 18, 0, tzinfo=dt.UTC),
            source="web",
            received_at=dt.datetime(2031, 3, 3, 9, 0, tzinfo=dt.UTC),
        )
    response = get(world, "bob", "", ("attendance.report.view", "organization"))
    found = cards(response)
    assert found["present_today"]["value"] == "2"
    assert Decimal(found["present_today"]["of"]) >= 2
    assert found["attendance_rate"]["unit"] == "percent"
    assert len(found["attendance_rate"]["trend"]) == 12
    section = sections(response)["time-attendance"]
    assert section["chart"]["type"] == "line" and len(section["chart"]["categories"]) == 12
    assert section["sentence"].startswith("Attendance was ")


def test_tasks_requisitions_and_approvals(world: PayWorld) -> None:
    from orgflow.modules.requisitions.models import Requisition, RequisitionType

    lw = world.lw
    dina = lw.w.employees["dina"]
    Task.objects.create(
        title="Late",
        assignee=dina,
        created_by=lw.user("dina"),
        creator_employee=dina,
        status="todo",
        due_on=dt.date(2031, 3, 1),
    )
    Task.objects.create(
        title="Fine",
        assignee=dina,
        created_by=lw.user("dina"),
        creator_employee=dina,
        status="todo",
        due_on=dt.date(2031, 3, 9),
    )
    kind = RequisitionType.objects.create(name="Supplies")
    Requisition.objects.create(
        requisition_type=kind,
        requester=dina,
        department=dina.department,
        branch=dina.branch,
        title="Paper",
        status="submitted",
        created_by=lw.user("dina"),
    )
    lw.apply("dina", 1)  # a leave request waiting for approval
    response = get(
        world,
        "bob",
        "",
        ("tasks.report.view", "organization"),
        ("requisitions.report.view", "organization"),
        ("organization.report.view", "organization"),
    )
    found = cards(response)
    assert found["overdue_tasks"]["value"] == "1" and found["overdue_tasks"]["of"] == "2"
    assert found["open_requisitions"]["value"] == "1"
    assert found["waiting_approvals"]["value"] == "1"
    assert sections(response)["work-tasks"]["sentence"] == "1 task is overdue out of 2 open."
    assert sections(response)["work-tasks"]["chart"]["categories"] == ["Mobile"]
    keys = [s["key"] for s in response.json()["sections"]]
    assert keys == sorted(keys, key=["people", "time", "money", "sales", "work"].index)


# --- the registry and cost ---------------------------------------------------------------------


def test_registry_refuses_unknown_things_and_a_failing_provider_is_isolated(
    world: PayWorld,
) -> None:
    def never(ctx: OverviewContext) -> None:
        raise RuntimeError("boom")

    with pytest.raises(ValueError):
        register_overview_provider("x", "nope", None, never, permissions=("people.report.view",))
    with pytest.raises(ValueError):
        register_overview_provider("x", "people", None, never, permissions=("people.nope.view",))
    with pytest.raises(ValueError):
        register_overview_provider("x", "people", None, never, permissions=())
    with pytest.raises(ValueError):
        register_overview_provider(
            "x", "people", "people.nope", never, permissions=("people.report.view",)
        )
    register_overview_provider("broken", "people", None, never, permissions=("people.report.view",))
    try:
        world.lw.grant("bob", PEOPLE)
        response = get(world, "bob")
        assert response.status_code == 200
        assert response.json()["unavailable"] == ["people"]
        assert "headcount" in cards(response)
    finally:
        from orgflow.modules.modules import overview

        overview._providers.pop("broken")
    assert {e.key for e in active_providers(world.lw.user("dan"))} == set()


def test_query_count_does_not_grow_with_people(finance: PayWorld) -> None:
    lw = finance.lw
    lw.grant(
        "bob",
        PEOPLE,
        PAY,
        ("attendance.report.view", "organization"),
        ("leave.report.view", "organization"),
        ("finance.report.view", "organization"),
        ("finance.budget_summary.view", "organization"),
        ("sales.report.view", "organization"),
        ("tasks.report.view", "organization"),
        ("requisitions.report.view", "organization"),
        ("organization.report.view", "organization"),
    )
    client = lw.client("bob")
    client.get(URL)  # warm caches (permissions, module state)

    def count() -> int:
        with CaptureQueriesContext(connection) as ctx:
            assert client.get(f"{URL}?period=quarter").status_code == 200
        # The tests read the module-state version on every check (no cache time), in production
        # it is read every few seconds; those reads say nothing about the overview's own cost.
        return len([q for q in ctx if "modules_stateversion" not in q["sql"]])

    before = count()
    template = lw.w.employees["alice"]
    Employee.objects.bulk_create(
        [
            Employee(
                employee_code=f"X{i}",
                first_name=f"Extra{i}",
                department=template.department,
                branch=template.branch,
                joined_on=dt.date(2030, 6, 1),
            )
            for i in range(40)
        ]
    )
    after = count()
    assert after == before, (before, after)
    # About one query per working day of the window (Attendance asks Leave day by day) and a
    # few dozen aggregates; none per person.
    assert before < 450, before


def test_filter_choices_list_only_what_the_viewer_reaches(world: PayWorld) -> None:
    lw = world.lw
    lw.grant("bob", PEOPLE)
    lw.grant("alice", ("people.report.view", "department"))
    everything = get(world, "bob").json()["filter_choices"]
    assert {b["name"] for b in everything["branches"]} == set(lw.w.branches)
    assert {d["name"] for d in everything["departments"]} == set(lw.w.departments)
    narrow = get(world, "alice").json()["filter_choices"]
    names = {d["name"] for d in narrow["departments"]}
    assert "Engineering" in names and "Finance" not in names
    # Every choice offered is accepted by the filter itself.
    for item in narrow["departments"]:
        assert get(world, "alice", f"department={item['id']}").status_code == 200
    for item in narrow["branches"]:
        assert get(world, "alice", f"branch={item['id']}").status_code == 200
