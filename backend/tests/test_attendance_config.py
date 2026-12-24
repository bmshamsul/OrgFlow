"""Shifts, assignments, settings and geofences; permissions, gates and the demo data."""

import datetime as dt
from io import StringIO
from typing import Any

import pytest
from django.core.management import call_command
from django.test import override_settings

from orgflow.modules.accounts.baseline import ADMINISTRATOR_BASELINE, ORGANIZATION_ONLY
from orgflow.modules.attendance import config
from orgflow.modules.attendance.models import (
    AttendanceRecord,
    AttendanceSettings,
    BranchGeofence,
    ShiftAssignment,
)
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules import services as module_services
from orgflow.modules.modules.interface import current
from tests.attendance_world import AttWorld, V

pytestmark = pytest.mark.django_db
SHIFTS = ("attendance.shift.manage", "organization")
SETTINGS = ("attendance.settings.manage", "organization")
CODES = [p.code for p in current().registry.get("attendance").permissions]


def code(response: Any) -> str:
    return str(response.json()["error"]["code"])


def test_shift_crud_over_http(aw: AttWorld) -> None:
    aw.grant("bob", SHIFTS)
    client = aw.client("bob")
    body = {"name": "Early", "start_time": "07:00", "end_time": "15:00", "break_minutes": 30}
    created = client.post(f"{V}attendance/shifts", body, format="json")
    assert created.status_code == 201, created.content
    shift = created.json()
    assert shift["start_time"] == "07:00" and shift["is_default"] is False
    assert shift["weekdays"] is None
    names = [s["name"] for s in client.get(f"{V}attendance/shifts").json()]
    assert names == ["Early", "General"]
    assert (
        client.post(f"{V}attendance/shifts", {**body, "name": "early"}, format="json").status_code
        == 409
    )
    changed = client.patch(
        f"{V}attendance/shifts/{shift['id']}",
        {"weekdays": ["monday", "tuesday"], "break_minutes": 45},
        format="json",
    )
    assert (
        changed.json()["weekdays"] == ["monday", "tuesday"]
        and changed.json()["break_minutes"] == 45
    )
    assert client.get(f"{V}attendance/shifts/{shift['id']}").status_code == 200
    assert client.delete(f"{V}attendance/shifts/{shift['id']}").status_code == 204
    assert client.get(f"{V}attendance/shifts/{shift['id']}").status_code == 404
    actions = set(AuditEntry.objects.values_list("action", flat=True))
    assert {
        "attendance_shift.create",
        "attendance_shift.update",
        "attendance_shift.delete",
    } <= actions


def test_shift_validation(aw: AttWorld) -> None:
    aw.grant("bob", SHIFTS)
    client = aw.client("bob")

    def post(**changes: Any) -> Any:
        data = {"name": "S", "start_time": "09:00", "end_time": "17:00", **changes}
        return client.post(f"{V}attendance/shifts", data, format="json")

    assert post(end_time="08:00").status_code == 400  # ends before it starts without crossing
    assert post(end_time="09:00").status_code == 400
    assert post(crosses_midnight=True).status_code == 400  # 17:00 is after 09:00
    assert post(start_time="22:00", end_time="06:00", crosses_midnight=True).status_code == 201
    assert post(name="T", start_time="9am").status_code == 400
    assert post(name="U", break_minutes=999).status_code == 400
    assert post(name="V", weekdays=["funday"]).status_code == 400
    assert post(name="W", weekdays=[]).status_code == 400
    assert post(name="X", colour=1).status_code == 400
    assert post(name="").status_code == 400


def test_a_shift_in_use_is_deactivated_not_deleted(aw: AttWorld) -> None:
    aw.grant("bob", SHIFTS)
    client = aw.client("bob")
    assert client.delete(f"{V}attendance/shifts/{aw.shift.pk}").status_code == 409  # the default
    other = config.create_shift({"name": "Other", "start_time": "08:00", "end_time": "16:00"})
    config.assign_shift(
        {"employee_id": str(aw.emp("dina")), "shift_id": str(other.pk), "valid_from": "2031-01-01"}
    )
    assert client.delete(f"{V}attendance/shifts/{other.pk}").status_code == 409
    assert (
        client.patch(
            f"{V}attendance/shifts/{aw.shift.pk}", {"is_active": False}, format="json"
        ).status_code
        == 409
    )  # still the default
    off = client.patch(f"{V}attendance/shifts/{other.pk}", {"is_active": False}, format="json")
    assert off.status_code == 200
    again = client.post(
        f"{V}attendance/shift-assignments",
        {"employee_id": str(aw.emp("bob")), "shift_id": str(other.pk), "valid_from": "2031-01-01"},
        format="json",
    )
    assert again.status_code == 400  # an inactive shift cannot be assigned


def test_assignments_replace_each_other_from_a_date(aw: AttWorld) -> None:
    aw.grant("bob", SHIFTS)
    client = aw.client("bob")
    early = config.create_shift({"name": "Early", "start_time": "07:00", "end_time": "15:00"})
    base = {"employee_ids": [str(aw.emp("dina")), str(aw.emp("carol"))], "shift_id": str(early.pk)}
    first = client.post(
        f"{V}attendance/shift-assignments", {**base, "valid_from": "2031-02-01"}, format="json"
    )
    assert first.status_code == 201 and len(first.json()) == 2
    second = client.post(
        f"{V}attendance/shift-assignments",
        {**base, "shift_id": str(aw.shift.pk), "valid_from": "2031-03-10"},
        format="json",
    )
    assert second.status_code == 201
    ended = ShiftAssignment.objects.get(employee_id=aw.emp("dina"), shift=early)
    assert ended.valid_to == dt.date(2031, 3, 9)
    before = config.shift_for(aw.emp("dina"), dt.date(2031, 3, 9))
    after = config.shift_for(aw.emp("dina"), dt.date(2031, 3, 10))
    assert before is not None and before.pk == early.pk
    assert after is not None and after.pk == aw.shift.pk
    clash = client.post(
        f"{V}attendance/shift-assignments", {**base, "valid_from": "2031-03-10"}, format="json"
    )
    assert clash.status_code == 409
    listing = client.get(f"{V}attendance/shift-assignments?employee={aw.emp('dina')}").json()
    assert listing["count"] == 2
    current_only = client.get(f"{V}attendance/shift-assignments?current=true").json()
    # On the test day (2031-03-03) the early shift is still in effect; the new one starts later.
    assert current_only["count"] == 2
    assert {r["shift"]["name"] for r in current_only["results"]} == {"Early"}


def test_ending_and_removing_assignments(aw: AttWorld) -> None:
    aw.grant("bob", SHIFTS)
    client = aw.client("bob")
    config.assign_shift(
        {
            "employee_id": str(aw.emp("dina")),
            "shift_id": str(aw.shift.pk),
            "valid_from": "2031-01-01",
        }
    )
    started = ShiftAssignment.objects.get()
    ended = client.patch(
        f"{V}attendance/shift-assignments/{started.pk}", {"valid_to": "2031-06-30"}, format="json"
    )
    assert ended.status_code == 200 and ended.json()["valid_to"] == "2031-06-30"
    assert (
        client.patch(
            f"{V}attendance/shift-assignments/{started.pk}",
            {"valid_to": "2030-01-01"},
            format="json",
        ).status_code
        == 400
    )
    assert client.delete(f"{V}attendance/shift-assignments/{started.pk}").status_code == 409
    future = config.assign_shift(
        {
            "employee_id": str(aw.emp("bob")),
            "shift_id": str(aw.shift.pk),
            "valid_from": "2031-09-01",
        }
    )[0]
    assert client.delete(f"{V}attendance/shift-assignments/{future.pk}").status_code == 204
    assert client.delete(f"{V}attendance/shift-assignments/{future.pk}").status_code == 404


def test_assignment_validation(aw: AttWorld) -> None:
    aw.grant("bob", SHIFTS)
    client = aw.client("bob")
    path = f"{V}attendance/shift-assignments"
    ok = {
        "employee_id": str(aw.emp("dina")),
        "shift_id": str(aw.shift.pk),
        "valid_from": "2031-01-01",
    }
    assert client.post(path, {**ok, "employee_id": None}, format="json").status_code == 400
    assert client.post(path, {**ok, "employee_id": "nope"}, format="json").status_code == 400
    assert client.post(path, {**ok, "shift_id": "nope"}, format="json").status_code == 400
    assert client.post(path, {**ok, "valid_from": "x"}, format="json").status_code == 400
    assert client.post(path, {**ok, "valid_to": "2030-01-01"}, format="json").status_code == 400
    too_many = {**ok, "employee_ids": [str(aw.emp("dina"))] * 2}
    assert client.post(path, too_many, format="json").status_code == 201  # duplicates collapse
    assert ShiftAssignment.objects.count() == 1


def test_settings_over_http_and_their_limits(aw: AttWorld) -> None:
    aw.grant("bob", SETTINGS)
    client = aw.client("bob")
    current_settings = client.get(f"{V}attendance/settings").json()
    assert current_settings == {
        "web_checkin_enabled": False,
        "late_after_minutes": 10,  # the old name of the grace
        "grace_minutes": 10,
        "late_limit_minutes": 30,
        "very_late_minutes": 60,
        "early_leave_minutes": 30,
        "explanation_deadline_mode": "next_month_end",
        "explanation_deadline_days": 30,
        "explain_very_late": True,
        "explain_early_leave": True,
        "auto_close_after_hours": 16,
        "default_shift_id": str(aw.shift.pk),
    }
    changed = client.patch(
        f"{V}attendance/settings",
        {"web_checkin_enabled": True, "late_after_minutes": 5, "auto_close_after_hours": 12},
        format="json",
    )
    assert changed.status_code == 200 and changed.json()["web_checkin_enabled"] is True
    assert AttendanceSettings.objects.count() == 1
    for bad in (
        {"late_after_minutes": -1},
        {"late_after_minutes": 241},
        {"auto_close_after_hours": 0},
        {"auto_close_after_hours": 49},
        {"web_checkin_enabled": "yes"},
        {"default_shift_id": "nope"},
        {"colour": 1},
    ):
        assert client.patch(f"{V}attendance/settings", bad, format="json").status_code == 400, bad
    cleared = client.patch(f"{V}attendance/settings", {"default_shift_id": None}, format="json")
    assert cleared.json()["default_shift_id"] is None
    entry = AuditEntry.objects.filter(action="attendance_settings.update").first()
    assert entry is not None


def test_geofences_over_http(aw: AttWorld) -> None:
    aw.grant("bob", SETTINGS)
    client = aw.client("bob")
    hq = aw.lw.w.branches["HQ"].pk
    path = f"{V}attendance/branches/{hq}/geofence"
    assert client.get(f"{V}attendance/geofences").json() == []
    saved = client.put(
        path, {"latitude": 23.78, "longitude": 90.41, "radius_m": 150}, format="json"
    )
    assert saved.status_code == 200, saved.content
    assert saved.json()["branch"]["name"] == "HQ" and saved.json()["radius_m"] == 150
    client.put(path, {"latitude": 23.79, "longitude": 90.41, "radius_m": 300}, format="json")
    assert BranchGeofence.objects.count() == 1 and BranchGeofence.objects.get().radius_m == 300
    assert len(client.get(f"{V}attendance/geofences").json()) == 1
    for bad in (
        {"latitude": 95, "longitude": 0, "radius_m": 100},
        {"latitude": 0, "longitude": 181, "radius_m": 100},
        {"latitude": 0, "longitude": 0, "radius_m": 5},
        {"latitude": 0, "longitude": 0, "radius_m": 60000},
        {"latitude": "x", "longitude": 0, "radius_m": 100},
        {"latitude": 0, "radius_m": 100},
    ):
        assert client.put(path, bad, format="json").status_code == 400, bad
    missing = client.put(
        f"{V}attendance/branches/nope/geofence",
        {"latitude": 0, "longitude": 0, "radius_m": 100},
        format="json",
    )
    assert missing.status_code == 404
    assert client.delete(path).status_code == 204
    assert client.delete(path).status_code == 404


def test_management_routes_need_their_permissions(aw: AttWorld) -> None:
    aw.grant("carol", ("attendance.record.view", "organization"))
    client = aw.client("carol")
    for method, path in (
        ("get", "attendance/shifts"),
        ("get", "attendance/settings"),
        ("get", "attendance/geofences"),
        ("get", "attendance/shift-assignments"),
        ("get", "attendance/reports/monthly"),
        ("get", "attendance/inputs"),
        ("get", "attendance/me/today"),
        ("post", "attendance/me/check-in"),
        ("get", "attendance/me/corrections"),
    ):
        assert getattr(client, method)(f"{V}{path}").status_code == 403, path


def test_feature_gates(aw: AttWorld) -> None:
    aw.grant("dina", ("attendance.record.checkin", "own"))
    aw.grant("bob", SHIFTS, ("attendance.report.view", "organization"))
    for feature, who, path in (
        ("attendance.checkin", "dina", "attendance/me/today"),
        ("attendance.shifts", "bob", "attendance/shifts"),
        ("attendance.reports", "bob", "attendance/reports/monthly"),
    ):
        module_services.set_feature(feature, False, actor=SYSTEM_ACTOR)
        response = aw.client(who).get(f"{V}{path}")
        assert response.status_code == 403 and code(response) == "FEATURE_DISABLED", path
        module_services.set_feature(feature, True, actor=SYSTEM_ACTOR)
        assert aw.client(who).get(f"{V}{path}").status_code == 200, path


def test_module_off_blocks_every_route(aw: AttWorld) -> None:
    aw.grant("bob", SHIFTS, SETTINGS)
    module_services.set_module("attendance", False, actor=SYSTEM_ACTOR)
    for path in ("attendance/shifts", "attendance/settings", "attendance/board"):
        response = aw.client("bob").get(f"{V}{path}")
        assert response.status_code == 403 and code(response) == "MODULE_DISABLED", path


def test_the_administrator_gets_no_attendance_permission() -> None:
    assert not set(CODES) & set(ADMINISTRATOR_BASELINE)
    assert {"attendance.shift.manage", "attendance.settings.manage"} <= ORGANIZATION_ONLY
    registry = current().registry
    module = registry.get("attendance")
    assert module.available and module.kind == "optional"
    assert module.requires == ("people",)
    assert module.consumes["approvals"] == ("attendance.correction", "attendance.explanation")
    assert sorted(CODES) == sorted(
        [
            "attendance.record.checkin",
            "attendance.record.view",
            "attendance.record.manage",
            "attendance.correction.request",
            "attendance.correction.approve",
            "attendance.shift.manage",
            "attendance.settings.manage",
            "attendance.report.view",
        ]
    )


def test_the_database_keeps_records_and_corrections_for_good(aw: AttWorld) -> None:
    """The runtime role may not delete records or corrections (migration attendance.0002)."""
    from django.conf import settings
    from django.db import connection

    role = settings.ORGFLOW_DB_APP_ROLE
    with connection.cursor() as cursor:
        cursor.execute("SELECT count(*) FROM pg_roles WHERE rolname = %s", [role])
        if cursor.fetchone()[0] == 0:
            pytest.skip("the runtime role does not exist in this database")
        for table in ("attendance_attendancerecord", "attendance_attendancecorrection"):
            cursor.execute("SELECT has_table_privilege(%s, %s, 'DELETE')", [role, table])
            assert cursor.fetchone()[0] is False
            cursor.execute("SELECT has_table_privilege(%s, %s, 'UPDATE')", [role, table])
            assert cursor.fetchone()[0] is True
        cursor.execute("SELECT has_table_privilege(%s, 'attendance_shift', 'DELETE')", [role])
        assert cursor.fetchone()[0] is True


# --- demo data ----------------------------------------------------------------------------------


@override_settings(ORGFLOW_ENV="test")
def test_the_demo_setup_and_history_are_idempotent(aw: AttWorld) -> None:
    AttendanceRecord.objects.all().delete()
    out = StringIO()
    # The fixture already created the General shift; a second run creates nothing.
    call_command("seed_demo_attendance", stdout=out)
    assert "already exist" in out.getvalue()
    call_command("seed_demo_attendance_history", stdout=StringIO())
    first = AttendanceRecord.objects.count()
    assert first > 0
    assert AttendanceRecord.objects.filter(work_date__gte=aw.day()).count() == 0  # not today
    call_command("seed_demo_attendance_history", stdout=StringIO())
    assert AttendanceRecord.objects.count() == first
    assert not AttendanceRecord.objects.filter(work_date__week_day__in=[1, 7]).exists()  # Sat/Sun


@override_settings(ORGFLOW_ENV="production")
def test_the_demo_commands_refuse_to_run_in_production(aw: AttWorld) -> None:
    from django.core.management.base import CommandError

    for name in ("seed_demo_attendance", "seed_demo_attendance_history"):
        with pytest.raises(CommandError):
            call_command(name)


def test_the_auto_close_runs_hourly_as_a_periodic_job_and_the_command_remains() -> None:
    from pathlib import Path

    from orgflow.modules.jobs import registry

    spec = registry.get("attendance.auto_close")
    assert spec is not None and spec.every == dt.timedelta(hours=1)
    assert spec.module == "attendance" and spec.feature == "attendance.checkin"
    systemd = Path(__file__).resolve().parents[2] / "deploy/systemd"
    worker = (systemd / "orgflow-worker.service").read_text()
    assert "jobs_worker" in worker and "Restart=always" in worker
    assert "ReadWritePaths=/var/lib/orgflow/files" in worker
    assert "ProtectSystem=strict" in worker and "NoNewPrivileges=yes" in worker
    assert not (systemd / "orgflow-attendance-autoclose.timer").exists()  # the worker runs it
    guide = (systemd.parents[1] / "docs/operations/deployment-guide.md").read_text()
    assert "orgflow-worker" in guide
