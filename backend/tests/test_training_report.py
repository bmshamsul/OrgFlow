"""The training report: hours, completion rate, expiring certificates, scope and the CSV export."""

import csv
import datetime as dt
import io
from typing import Any

import pytest

from orgflow.modules.people.models import Employee
from tests.leave_world import NOW
from tests.train_world import TrainWorld, V

pytestmark = pytest.mark.django_db


def complete(tw: TrainWorld, session: Any, name: str, outcome: str = "completed") -> None:
    row = tw.row(session, name)
    tw.client("bob").put(
        f"{V}training/enrolments/{row.pk}/attendance", {"attendance": "present"}, format="json"
    )
    tw.client("bob").put(
        f"{V}training/enrolments/{row.pk}/completion", {"outcome": outcome}, format="json"
    )


@pytest.fixture
def held(tw: TrainWorld) -> TrainWorld:
    """Two sessions held last week and an upcoming one. Carol and Dina complete the first (3 hours),
    Fin is enrolled in the first but does not complete, Alice is in the second but does not
    complete, Dina completes the second (5 hours); the upcoming session does not count towards
    the rate."""
    first = tw.session(tw.course(validity_months=12), start=-7)
    second = tw.session(
        tw.course("Maintenance", provider="ZOJE", duration_hours="5"), start=-6, hours=5
    )
    upcoming = tw.session(tw.course("Later course", provider="Q"), start=10)
    tw.travel(first.starts_at - dt.timedelta(days=1))
    tw.enrol(first, "carol", "dina", "fin")
    tw.enrol(second, "dina", "alice")
    tw.enrol(upcoming, "carol")
    tw.travel(second.starts_at + dt.timedelta(hours=1))
    complete(tw, first, "carol")
    complete(tw, first, "dina")
    complete(tw, first, "fin", "not_completed")
    complete(tw, second, "dina")
    tw.travel(NOW)
    return tw


def rows(found: Any) -> dict[str, dict[str, Any]]:
    assert found.status_code == 200, found.content
    return {r["group"]["name"]: r for r in found.json()["rows"]}


def test_the_report_counts_hours_places_and_the_completion_rate(held: TrainWorld) -> None:
    found = held.client("bob").get(
        f"{V}training/reports/summary?group=employee&from=2031-01-01&to=2031-12-31"
    )
    by = rows(found)
    assert set(by) == {"Carol", "Dina", "Fin", "Alice"}
    assert (by["Dina"]["places"], by["Dina"]["completed"], by["Dina"]["hours"]) == (2, 2, "8.00")
    assert by["Dina"]["completion_rate"] == 1.0
    assert (by["Carol"]["places"], by["Carol"]["held"], by["Carol"]["completed"]) == (2, 1, 1)
    assert by["Carol"]["completion_rate"] == 1.0  # the upcoming session is not "held" yet
    assert (by["Fin"]["completed"], by["Fin"]["hours"], by["Fin"]["completion_rate"]) == (
        0,
        "0.00",
        0.0,
    )
    assert by["Alice"]["held"] == 1 and by["Alice"]["completion_rate"] == 0.0
    totals = found.json()["totals"]
    assert totals["people"] == 4 and totals["held"] == 5 and totals["completed"] == 3
    assert totals["hours"] == "11.00" and totals["completion_rate"] == 0.6


def test_the_report_groups_by_department(held: TrainWorld) -> None:
    by = rows(held.client("bob").get(f"{V}training/reports/summary?group=department"))
    assert by["Backend"]["completed"] == 1 and by["Mobile"]["completed"] == 2
    assert by["Finance"]["completed"] == 0 and by["Engineering"]["held"] == 1
    assert held.client("bob").get(f"{V}training/reports/summary").json()["group"] == "department"


def test_the_period_limits_the_report(held: TrainWorld) -> None:
    only_second = held.client("bob").get(
        f"{V}training/reports/summary?group=employee&from=2031-02-27&to=2031-02-27"
    )
    assert only_second.json()["rows"] == []  # nothing on that day
    first_day = held.client("bob").get(
        f"{V}training/reports/summary?group=employee&from=2031-02-24&to=2031-02-24"
    )
    assert {r["group"]["name"] for r in first_day.json()["rows"]} == {"Carol", "Dina", "Fin"}


def test_the_report_is_limited_to_the_reach_of_the_viewer(held: TrainWorld) -> None:
    assert held.client("alice").get(f"{V}training/reports/summary").status_code == 403
    held.grant("alice", ("training.report.view", "department"))
    by = rows(held.client("alice").get(f"{V}training/reports/summary?group=employee"))
    assert set(by) == {"Alice", "Carol", "Dina"}  # Engineering only
    held.grant("carol", ("training.report.view", "reports"))
    assert set(rows(held.client("carol").get(f"{V}training/reports/summary?group=employee"))) == {
        "Dina"
    }
    for who in ("dina", "fin", "dan"):
        assert held.client(who).get(f"{V}training/reports/summary").status_code == 403, who
    assert held.client("alice").get(f"{V}training/reports/summary/export").status_code == 200


def test_certificates_running_out_are_listed_with_their_days_left(held: TrainWorld) -> None:
    from orgflow.modules.training.models import Certificate

    cert = Certificate.objects.get(employee=held.emp("carol"))
    cert.expires_on = NOW.date() + dt.timedelta(days=12)
    cert.save()
    found = held.client("bob").get(f"{V}training/reports/summary?group=employee").json()
    listed = found["certificates"]
    assert listed["expiring_count"] == 1 and listed["expired_count"] == 0
    assert listed["expiring"][0]["employee"]["name"] == "Carol"
    assert listed["expiring"][0]["days_left"] == 12
    cert.expires_on = NOW.date() - dt.timedelta(days=1)
    cert.save()
    again = held.client("bob").get(f"{V}training/reports/summary?group=employee").json()
    assert again["certificates"]["expired_count"] == 1
    assert again["certificates"]["expiring_count"] == 0


@pytest.mark.parametrize(
    "query",
    [
        "from=2031-03-05&to=2031-03-01",
        "from=nope",
        "group=team",
        "from=2000-01-01&to=2031-03-01",
        "extra=1",
    ],
)
def test_the_report_refuses_bad_filters(held: TrainWorld, query: str) -> None:
    assert held.client("bob").get(f"{V}training/reports/summary?{query}").status_code == 400
    assert held.client("bob").get(f"{V}training/reports/summary/export?{query}").status_code == 400


def test_the_csv_export_matches_the_report_and_is_a_download(held: TrainWorld) -> None:
    found = held.client("bob").get(f"{V}training/reports/summary/export?group=employee")
    assert found.status_code == 200
    assert found["Content-Type"].startswith("text/csv")
    assert (
        "attachment" in found["Content-Disposition"]
        and found["X-Content-Type-Options"] == "nosniff"
    )
    table = list(csv.reader(io.StringIO(found.content.decode())))
    assert table[0] == [
        "Employee",
        "Places taken",
        "Sessions held",
        "Completed",
        "Hours",
        "Completion rate",
    ]
    dina = next(r for r in table if r[0] == "Dina")
    assert dina[1:] == ["2", "2", "2", "8.00", "100.0%"]


def test_a_name_that_looks_like_a_formula_is_neutralized_in_the_export(held: TrainWorld) -> None:
    from orgflow.modules.training.models import Certificate

    Employee.objects.filter(pk=held.emp("dina").pk).update(first_name="=cmd|'/C calc'!A0")
    cert = Certificate.objects.get(employee=held.emp("carol"))
    cert.expires_on = NOW.date() + dt.timedelta(days=3)
    cert.save()
    from orgflow.modules.training.models import Course

    Course.objects.filter(pk=cert.course_id).update(title="@SUM(1+1)")
    for group in ("employee", "department"):
        content = (
            held.client("bob")
            .get(f"{V}training/reports/summary/export?group={group}")
            .content.decode()
        )
        for row in csv.reader(io.StringIO(content)):
            for cell in row:
                assert not cell.startswith(("=", "+", "@", "\t", "\r")), cell
                if cell.startswith("-"):
                    assert cell[1:].replace(".", "", 1).replace("%", "").isdigit(), cell
    assert (
        "'=cmd|"
        in held.client("bob")
        .get(f"{V}training/reports/summary/export?group=employee")
        .content.decode()
    )
    assert (
        "'@SUM(1+1)"
        in held.client("bob").get(f"{V}training/reports/summary/export").content.decode()
    )
