"""The board and the reports run the same number of queries however many people there are."""

import datetime as dt
from typing import Any

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from orgflow.modules.people import interface as people
from tests.attendance_world import AttWorld, V
from tests.test_attendance_days import approved_leave, rec

pytestmark = pytest.mark.django_db
PATHS = (
    "attendance/board?page_size=100",
    "attendance/reports/monthly?month=2031-03",
    "attendance/reports/monthly?month=2031-03&group=department",
    "attendance/reports/monthly/export?month=2031-03",
    "attendance/inputs?month=2031-03",
)


def grow(aw: AttWorld, count: int, tag: str) -> None:
    department = aw.lw.w.departments["Backend"].pk
    branch = aw.lw.w.branches["HQ"].pk
    for i in range(count):
        person = people.create_employee(
            {
                "employee_code": f"{tag}{i:03d}",
                "first_name": f"Extra{tag}{i}",
                "department_id": department,
                "branch_id": branch,
                "manager_id": aw.emp("alice"),
            }
        )
        for offset in range(3):
            moment = dt.datetime(2031, 3, 3 + offset, 9, 0, tzinfo=dt.UTC)
            from orgflow.modules.attendance.models import AttendanceRecord

            AttendanceRecord.objects.create(
                employee=person,
                work_date=moment.date(),
                check_in_at=moment,
                check_out_at=moment + dt.timedelta(hours=9),
                source="mobile",
                received_at=moment,
            )


def count(client: Any, path: str) -> int:
    with CaptureQueriesContext(connection) as queries:
        response = client.get(f"{V}{path}")
    assert response.status_code == 200, (path, response.content)
    return len(queries)


@pytest.mark.parametrize("path", PATHS)
def test_query_count_does_not_grow_with_the_number_of_people(aw: AttWorld, path: str) -> None:
    aw.at(dt.date(2031, 3, 7), "20:00")
    aw.grant(
        "bob",
        ("attendance.record.view", "organization"),
        ("attendance.report.view", "organization"),
    )
    rec(aw, "dina", dt.date(2031, 3, 3))
    approved_leave(aw, "alice", 2)
    client = aw.client("bob")
    count(client, path)  # warm-up: lazily created rows and caches
    small = count(client, path)
    grow(aw, 12, "A")
    approved_leave(aw, "carol", 3)
    large = count(client, path)
    if large != small:
        with CaptureQueriesContext(connection) as queries:
            client.get(f"{V}{path}")
        import collections

        shapes = collections.Counter(q["sql"][:150] for q in queries)
        raise AssertionError(f"{path}: {small} -> {large}; {shapes.most_common(3)}")
