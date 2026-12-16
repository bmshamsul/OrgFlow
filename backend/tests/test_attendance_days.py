"""The status of a day (computed, never stored), the board, the monthly report and the inputs."""

import datetime as dt
from typing import Any

import pytest

from orgflow.modules.attendance import availability, config, daystatus
from orgflow.modules.attendance.models import AttendanceRecord
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.leave import services as leave
from orgflow.modules.leave.models import LeaveApplication
from orgflow.modules.modules import services as module_services
from orgflow.modules.people import interface as people
from tests.attendance_world import AttWorld, V, utc

pytestmark = pytest.mark.django_db
VIEW = ("attendance.record.view", "organization")
REPORT = ("attendance.report.view", "organization")


def rec(
    aw: AttWorld,
    name: str,
    day: dt.date,
    start: str = "09:00",
    end: str | None = "18:00",
    *,
    late: bool = False,
    **extra: Any,
) -> AttendanceRecord:
    moment = dt.datetime.fromisoformat(utc(day, start).replace("Z", "+00:00"))
    out = dt.datetime.fromisoformat(utc(day, end).replace("Z", "+00:00")) if end else None
    return AttendanceRecord.objects.create(
        employee_id=aw.emp(name),
        work_date=day,
        check_in_at=moment,
        check_out_at=out,
        source="mobile",
        received_at=moment,
        late=late,
        **extra,
    )


def approved_leave(aw: AttWorld, name: str, start: int, end: int | None = None) -> None:
    application = aw.lw.apply(name, start, end)
    LeaveApplication.objects.filter(pk=application.pk).update(status="approved")


def statuses(aw: AttWorld, day: dt.date) -> dict[str, str]:
    """Status of every person by first name on ``day``."""
    people_list = list(people.employees())
    days = daystatus.compute(people_list, day, day)
    return {
        e.first_name.lower(): days[(e.pk, day)].status for e in people_list if (e.pk, day) in days
    }


def test_present_late_absent_on_leave_and_not_yet(aw: AttWorld) -> None:
    aw.at(aw.day(), "12:00")
    rec(aw, "dina", aw.day(), "08:55")
    rec(aw, "carol", aw.day(), "09:40", late=True)
    approved_leave(aw, "alice", 0)
    found = statuses(aw, aw.day())
    assert found == {
        "dina": "present",
        "carol": "late",
        "alice": "on_leave",
        "bob": "absent",
        "fin": "absent",
    }


def test_before_the_shift_starts_nobody_is_absent_yet(aw: AttWorld) -> None:
    aw.at(aw.day(), "08:00")
    assert set(statuses(aw, aw.day()).values()) == {"not_yet"}
    aw.at(aw.day(), "09:16")  # past the grace
    assert set(statuses(aw, aw.day()).values()) == {"absent"}


def test_a_check_in_without_a_check_out_is_open_today_and_incomplete_later(aw: AttWorld) -> None:
    aw.at(aw.day(), "11:00")
    rec(aw, "dina", aw.day(), "09:00", None)
    today = daystatus.compute([people.employee(aw.emp("dina"))], aw.day(), aw.day())
    day = today[(aw.emp("dina"), aw.day())]
    assert day.open and not day.incomplete and day.status == "present"
    AttendanceRecord.objects.update(auto_closed_at=aw.at(aw.day(1), "02:00"))
    later = daystatus.compute([people.employee(aw.emp("dina"))], aw.day(), aw.day())
    day = later[(aw.emp("dina"), aw.day())]
    assert day.status == "incomplete" and day.incomplete and not day.open


def test_leave_is_asked_through_a_provider_and_attendance_works_with_leave_off(
    aw: AttWorld,
) -> None:
    aw.at(aw.day(), "12:00")
    approved_leave(aw, "alice", 0)
    assert statuses(aw, aw.day())["alice"] == "on_leave"
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    assert statuses(aw, aw.day())["alice"] == "absent"  # nothing known about leave
    module_services.set_module("leave", True, actor=SYSTEM_ACTOR)
    module_services.set_feature("leave.applications", False, actor=SYSTEM_ACTOR)
    assert statuses(aw, aw.day())["alice"] == "absent"


def test_a_half_day_of_leave_does_not_excuse_the_day(aw: AttWorld) -> None:
    aw.at(aw.day(), "12:00")
    application = aw.lw.apply("alice", 0, half_day=True)
    LeaveApplication.objects.filter(pk=application.pk).update(status="approved")
    assert statuses(aw, aw.day())["alice"] == "absent"


def test_holidays_come_from_leave_and_vanish_with_it(aw: AttWorld) -> None:
    aw.at(aw.day(), "12:00")
    leave.create_holiday({"date": str(aw.day()), "name": "Founders day"})
    assert set(statuses(aw, aw.day()).values()) == {"holiday"}
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    assert set(statuses(aw, aw.day()).values()) == {"absent"}


def test_working_on_a_holiday_is_off_day_work_not_a_present_day(aw: AttWorld) -> None:
    aw.at(aw.day(), "12:00")
    leave.create_holiday({"date": str(aw.day()), "name": "Founders day"})
    rec(aw, "dina", aw.day(), "10:00", late=True)
    day = daystatus.compute([people.employee(aw.emp("dina"))], aw.day(), aw.day())[
        (aw.emp("dina"), aw.day())
    ]
    assert day.status == "present" and day.off_day_work and not day.late
    assert not day.counts_as_present


def test_weekly_off_days_and_a_shift_with_its_own_working_days(aw: AttWorld) -> None:
    saturday = aw.day(5)
    aw.at(saturday, "12:00")
    assert set(statuses(aw, saturday).values()) == {"weekly_off"}
    six_days = config.create_shift(
        {
            "name": "Six days",
            "start_time": "09:00",
            "end_time": "18:00",
            "weekdays": ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday"],
        }
    )
    config.assign_shift(
        {
            "employee_id": str(aw.emp("dina")),
            "shift_id": str(six_days.pk),
            "valid_from": "2031-01-01",
        }
    )
    found = statuses(aw, saturday)
    assert found["dina"] == "absent" and found["bob"] == "weekly_off"


def test_the_future_and_days_outside_employment_have_no_status(aw: AttWorld) -> None:
    aw.at(aw.day(), "12:00")
    people.employee(aw.emp("dina"))
    from orgflow.modules.people.models import Employee

    Employee.objects.filter(pk=aw.emp("dina")).update(joined_on=aw.day(1))
    found = statuses(aw, aw.day())
    assert "dina" not in found
    assert statuses(aw, aw.day(1)) == {}


def test_a_failing_provider_does_not_break_attendance(
    aw: AttWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(ids: Any, on: Any) -> Any:
        raise RuntimeError("boom")

    monkeypatch.setitem(
        availability._on_leave, "leave", availability._Registered("leave", None, broken)
    )
    aw.at(aw.day(), "12:00")
    assert set(statuses(aw, aw.day()).values()) == {"absent"}


# --- board --------------------------------------------------------------------------------------


def board_world(aw: AttWorld) -> None:
    aw.at(aw.day(), "12:00")
    rec(aw, "dina", aw.day(), "08:55")
    rec(aw, "carol", aw.day(), "09:40", late=True)
    approved_leave(aw, "alice", 0)


def test_the_board_counts_each_status_and_filters(aw: AttWorld) -> None:
    board_world(aw)
    aw.grant("bob", VIEW)
    client = aw.client("bob")
    body = client.get(f"{V}attendance/board").json()
    assert body["date"] == str(aw.day())
    assert body["summary"] == {
        "present": 1,
        "late": 1,
        "incomplete": 0,
        "absent": 2,
        "on_leave": 1,
        "holiday": 0,
        "weekly_off": 0,
        "not_yet": 0,
        "total": 5,
    }
    assert body["count"] == 5
    only_late = client.get(f"{V}attendance/board?status=late").json()
    assert [r["employee"]["full_name"] for r in only_late["results"]] == ["Carol"]
    assert only_late["summary"]["total"] == 5  # the summary ignores the status filter
    named = client.get(f"{V}attendance/board?q=din").json()
    assert [r["employee"]["full_name"] for r in named["results"]] == ["Dina"]
    page = client.get(f"{V}attendance/board?page_size=2&page=2").json()
    assert page["count"] == 5 and len(page["results"]) == 2
    assert client.get(f"{V}attendance/board?status=nope").status_code == 400
    assert client.get(f"{V}attendance/board?date={aw.day(1)}").status_code == 400
    assert client.get(f"{V}attendance/board?colour=red").status_code == 400


def test_the_board_shows_only_people_in_scope(aw: AttWorld) -> None:
    board_world(aw)
    aw.grant("carol", ("attendance.record.view", "reports"))
    body = aw.client("carol").get(f"{V}attendance/board").json()
    assert [r["employee"]["full_name"] for r in body["results"]] == ["Dina"]
    assert body["summary"]["total"] == 1


def test_the_board_filters_by_department_and_branch(aw: AttWorld) -> None:
    board_world(aw)
    aw.grant("bob", VIEW)
    client = aw.client("bob")
    department = aw.lw.w.departments["Engineering"].pk  # Alice, Carol and Dina (sub-departments)
    body = client.get(f"{V}attendance/board?department={department}").json()
    assert sorted(r["employee"]["full_name"] for r in body["results"]) == [
        "Alice",
        "Carol",
        "Dina",
    ]
    plant = aw.lw.w.branches["Plant"].pk
    body = client.get(f"{V}attendance/board?branch={plant}").json()
    assert sorted(r["employee"]["full_name"] for r in body["results"]) == ["Carol", "Fin"]


def test_a_past_day_on_the_board(aw: AttWorld) -> None:
    aw.at(aw.day(2), "12:00")
    rec(aw, "dina", aw.day(), "08:55")
    aw.grant("bob", VIEW)
    body = aw.client("bob").get(f"{V}attendance/board?date={aw.day()}").json()
    assert body["summary"]["present"] == 1 and body["summary"]["absent"] == 4


# --- history ------------------------------------------------------------------------------------


def test_history_lists_days_up_to_today_with_a_summary(aw: AttWorld) -> None:
    aw.at(aw.day(2), "20:00")  # Wednesday evening
    rec(aw, "dina", aw.day(), "09:00", "18:00")
    rec(aw, "dina", aw.day(1), "09:30", "18:00", late=True)
    aw.grant("dina", ("attendance.record.checkin", "own"))
    body = aw.client("dina").get(f"{V}attendance/me/history?month=2031-03").json()
    assert body["month"] == "2031-03" and body["from"] == "2031-03-01"
    dates = [d["date"] for d in body["days"]]
    assert dates[0] == "2031-03-01" and dates[-1] == str(aw.day(2))
    by_date = {d["date"]: d for d in body["days"]}
    assert by_date["2031-03-01"]["status"] == "weekly_off"
    assert by_date[str(aw.day())]["worked_minutes"] == 480
    assert by_date[str(aw.day(1))]["status"] == "late"
    assert by_date[str(aw.day(2))]["status"] == "absent"
    summary = body["summary"]
    assert (summary["days_present"], summary["days_late"], summary["days_absent"]) == (2, 1, 1)
    assert summary["days_weekly_off"] == 2
    assert aw.client("dina").get(f"{V}attendance/me/history?month=2031-13").status_code == 400
    assert aw.client("dina").get(f"{V}attendance/me/history?month=oops").status_code == 400


def test_a_manager_reads_the_history_of_people_in_scope_only(aw: AttWorld) -> None:
    aw.at(aw.day(), "12:00")
    aw.grant("carol", ("attendance.record.view", "reports"))
    client = aw.client("carol")
    assert client.get(f"{V}attendance/employees/{aw.emp('dina')}/history").status_code == 200
    assert client.get(f"{V}attendance/employees/{aw.emp('bob')}/history").status_code == 404
    assert client.get(f"{V}attendance/employees/not-an-id/history").status_code == 404


# --- reports ------------------------------------------------------------------------------------


def report_world(aw: AttWorld) -> None:
    """Monday to Friday of the week of 2031-03-03; the clock is Friday evening."""
    aw.at(aw.day(4), "20:00")
    rec(aw, "dina", aw.day(0))  # present, 480 minutes
    rec(aw, "dina", aw.day(1), "09:30", late=True)  # late
    approved_leave(aw, "dina", 2)  # on leave Wednesday
    # nothing on Thursday: absent
    rec(
        aw, "dina", aw.day(4), "09:00", None, auto_closed_at=aw.at(aw.day(4), "20:00")
    )  # incomplete
    rec(aw, "carol", aw.day(0), "09:00", "18:00")
    aw.at(aw.day(4), "20:00")


def row_of(report: dict[str, Any], name: str) -> dict[str, Any]:
    return next(r for r in report["rows"] if r["employee"]["full_name"] == name)


def test_the_monthly_report_numbers(aw: AttWorld) -> None:
    report_world(aw)
    aw.grant("bob", REPORT)
    body = aw.client("bob").get(f"{V}attendance/reports/monthly?month=2031-03").json()
    assert body["through"] == str(aw.day(4)) and body["group"] == "employee"
    dina = row_of(body, "Dina")
    assert dina["days_present"] == 3  # Monday, Tuesday and the incomplete Friday
    assert dina["days_late"] == 1 and dina["days_incomplete"] == 1
    assert dina["days_absent"] == 1 and dina["days_on_leave"] == 1
    assert dina["days_weekly_off"] == 2  # 1 and 2 March
    assert dina["worked_minutes"] == 480 + (8 * 60 + 30 - 60)
    carol = row_of(body, "Carol")
    assert carol["days_present"] == 1 and carol["days_absent"] == 4
    bob = row_of(body, "Bob")
    assert bob["days_present"] == 0 and bob["days_absent"] == 5
    totals = body["totals"]
    assert totals["employees"] == 5 and totals["days_present"] == 4
    assert totals["days_absent"] == 1 + 4 + 5 + 5 + 5  # Dina, Carol, Alice, Bob, Fin


def test_work_on_a_day_off_is_counted_apart(aw: AttWorld) -> None:
    aw.at(aw.day(6), "12:00")  # Sunday
    rec(aw, "carol", aw.day(5), "10:00", "12:00")  # Saturday
    aw.grant("bob", REPORT)
    body = aw.client("bob").get(f"{V}attendance/reports/monthly?month=2031-03").json()
    carol = row_of(body, "Carol")
    assert carol["off_day_work_days"] == 1 and carol["worked_minutes"] == 120
    assert carol["days_present"] == 0 and carol["days_weekly_off"] == 3  # 1, 2 and 8 March


def test_the_report_groups_by_department_and_branch(aw: AttWorld) -> None:
    report_world(aw)
    aw.grant("bob", REPORT)
    client = aw.client("bob")
    by_department = client.get(
        f"{V}attendance/reports/monthly?month=2031-03&group=department"
    ).json()
    names = {r["department"]["name"]: r for r in by_department["rows"]}
    assert names["Mobile"]["employees"] == 1 and names["Mobile"]["days_present"] == 3
    assert names["Backend"]["days_present"] == 1
    by_branch = client.get(f"{V}attendance/reports/monthly?month=2031-03&group=branch").json()
    branch_names = {r["branch"]["name"]: r for r in by_branch["rows"]}
    assert branch_names["HQ"]["employees"] == 3 and branch_names["Plant"]["employees"] == 2
    one = client.get(
        f"{V}attendance/reports/monthly?month=2031-03&employee={aw.emp('dina')}"
    ).json()
    assert [r["employee"]["full_name"] for r in one["rows"]] == ["Dina"]
    assert client.get(f"{V}attendance/reports/monthly?group=nope").status_code == 400


def test_the_report_is_limited_to_the_scope(aw: AttWorld) -> None:
    report_world(aw)
    aw.grant("carol", ("attendance.report.view", "reports"))
    body = aw.client("carol").get(f"{V}attendance/reports/monthly?month=2031-03").json()
    assert [r["employee"]["full_name"] for r in body["rows"]] == ["Dina"]


def test_a_future_month_has_nothing_counted(aw: AttWorld) -> None:
    report_world(aw)
    aw.grant("bob", REPORT)
    body = aw.client("bob").get(f"{V}attendance/reports/monthly?month=2031-05").json()
    assert body["totals"]["days_present"] == 0 and body["totals"]["days_absent"] == 0


def test_the_csv_is_formula_safe_and_matches_the_report(aw: AttWorld) -> None:
    report_world(aw)
    people.create_employee(
        {
            "employee_code": "E90",
            "first_name": "=HYPERLINK(1)",
            "department_id": aw.lw.w.departments["HR"].pk,
            "branch_id": aw.lw.w.branches["HQ"].pk,
        }
    )
    aw.grant("bob", REPORT)
    response = aw.client("bob").get(f"{V}attendance/reports/monthly/export?month=2031-03")
    assert response.status_code == 200 and response["Content-Type"].startswith("text/csv")
    assert 'filename="attendance-2031-03-employee.csv"' in response["Content-Disposition"]
    text = response.content.decode()
    lines = text.strip().splitlines()
    assert lines[0].startswith("Code,Employee,Department,Branch,Present,Late")
    assert "'=HYPERLINK(1)" in text and ",=HYPERLINK" not in text
    assert any(line.startswith("E4,Dina,Mobile,HQ,3,1,1,1,1,0,2") for line in lines), lines
    grouped = aw.client("bob").get(
        f"{V}attendance/reports/monthly/export?month=2031-03&group=department"
    )
    assert grouped.content.decode().splitlines()[0].startswith("Department,Employees,Present")


def test_inputs_give_per_employee_days_for_payroll(aw: AttWorld) -> None:
    report_world(aw)
    aw.grant("bob", REPORT)
    client = aw.client("bob")
    body = client.get(f"{V}attendance/inputs?month=2031-03").json()
    assert body["complete"] is False and body["through"] == str(aw.day(4))
    dina = next(r for r in body["rows"] if r["full_name"] == "Dina")
    assert dina == {
        "employee_id": str(aw.emp("dina")),
        "employee_code": "E4",
        "full_name": "Dina",
        "days_present": 3,
        "days_absent": 1,
        "days_late": 1,
        "days_leave": 1,
        "days_incomplete": 1,
        "worked_minutes": 480 + 450,
    }
    aw.at(dt.date(2031, 4, 2), "09:00")
    done = client.get(f"{V}attendance/inputs?month=2031-03").json()
    assert done["complete"] is True and done["through"] == "2031-03-31"
    assert client.get(f"{V}attendance/inputs?month=bad").status_code == 400


def test_someone_who_left_during_the_month_stays_in_its_report_inputs_and_history(
    aw: AttWorld,
) -> None:
    report_world(aw)  # Dina: Monday and Tuesday present/late, Wednesday leave, Friday open
    people.deactivate_employee(aw.emp("dina"), left_on=aw.day(2))
    aw.grant("bob", REPORT, VIEW)
    client = aw.client("bob")
    report = client.get(f"{V}attendance/reports/monthly?month=2031-03").json()
    dina = row_of(report, "Dina")
    assert dina["days_present"] == 2 and dina["days_absent"] == 0  # nothing after the last day
    inputs = client.get(f"{V}attendance/inputs?month=2031-03").json()
    assert any(r["full_name"] == "Dina" for r in inputs["rows"])
    history = client.get(f"{V}attendance/employees/{aw.emp('dina')}/history?month=2031-03")
    assert history.status_code == 200
    # Next month she is gone from the report and her history is not found any more.
    april = client.get(f"{V}attendance/reports/monthly?month=2031-04").json()
    assert all(r["employee"]["full_name"] != "Dina" for r in april["rows"])
    gone = client.get(f"{V}attendance/employees/{aw.emp('dina')}/history?month=2031-04")
    assert gone.status_code == 404
    # The board of a day still lists active people only.
    board = client.get(f"{V}attendance/board?date={aw.day(4)}").json()
    assert all(r["employee"]["full_name"] != "Dina" for r in board["results"])


def test_payroll_does_not_depend_on_attendance() -> None:
    from orgflow.modules.modules.interface import current

    registry = current().registry
    assert "attendance" not in registry.get("payroll").requires
    assert registry.get("attendance").requires == ("people",)
    assert set(registry.get("attendance").optional) == {"leave", "hr"}
    # Payroll is the one that asks: both directions are soft (BR-50). The source is registered by
    # Attendance through Payroll's interface and consulted only while Attendance is enabled.
    assert set(registry.get("payroll").optional) == {"attendance", "leave"}
    assert "payroll" not in registry.get("attendance").requires
    assert "payroll" not in registry.get("attendance").optional
