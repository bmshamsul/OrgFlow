"""Check-in and check-out over HTTP: flags, offline records, geofence, time zones, shifts that
cross midnight, records on behalf and automatic closing."""

import datetime as dt
from typing import Any

import pytest
from django.core.management import call_command

from orgflow.common.errors import ModuleDisabled
from orgflow.modules.attendance import config, records
from orgflow.modules.attendance.models import AttendanceRecord
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from tests.attendance_world import AttWorld, V, utc

pytestmark = pytest.mark.django_db
OWN = [
    ("attendance.record.checkin", "own"),
    ("attendance.record.view", "own"),
    ("attendance.correction.request", "own"),
]


def code(response: Any) -> str:
    return str(response.json()["error"]["code"])


def check_in(client: Any, **data: Any) -> Any:
    return client.post(f"{V}attendance/me/check-in", data, format="json")


def check_out(client: Any, **data: Any) -> Any:
    return client.post(f"{V}attendance/me/check-out", data, format="json")


def test_check_in_and_out_store_utc_and_report_the_day(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    client = aw.client("dina")
    today = client.get(f"{V}attendance/me/today").json()
    assert today["can_check_in"] and not today["can_check_out"]
    assert today["day"]["status"] == "not_yet"  # 09:00, inside the grace of the 09:00 shift
    aw.at(aw.day(), "09:05")
    created = check_in(client)
    assert created.status_code == 201, created.content
    record = created.json()
    assert record["late"] is False and record["source"] == "mobile"
    assert record["work_date"] == str(aw.day())
    stored = AttendanceRecord.objects.get(pk=record["id"])
    assert stored.check_in_at.utcoffset() == dt.timedelta(0)
    mid = client.get(f"{V}attendance/me/today").json()
    assert mid["can_check_out"] and not mid["can_check_in"] and mid["day"]["open"]
    aw.at(aw.day(), "18:10")
    closed = check_out(client)
    assert closed.status_code == 200 and closed.json()["early_leave"] is False
    day = client.get(f"{V}attendance/me/today").json()["day"]
    assert day["status"] == "present" and day["worked_minutes"] == 9 * 60 + 5 - 60
    assert day["check_out_at"] is not None


def test_late_and_early_leave_follow_the_shift_and_grace(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    client = aw.client("dina")
    aw.at(aw.day(), "09:16")  # grace is 15 minutes
    assert check_in(client).json()["late"] is True
    aw.at(aw.day(), "17:30")  # more than 15 minutes before 18:00
    assert check_out(client).json()["early_leave"] is True
    day = client.get(f"{V}attendance/me/today").json()["day"]
    assert day["status"] == "late" and day["early_leave"] is True


def test_exactly_at_the_grace_limit_is_on_time(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    aw.at(aw.day(), "09:15")
    assert check_in(aw.client("dina")).json()["late"] is False


def test_only_one_open_check_in_and_check_out_needs_one(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    client = aw.client("dina")
    assert code(check_out(client)) == "NOT_CHECKED_IN"
    assert check_in(client).status_code == 201
    again = check_in(client)
    assert again.status_code == 409 and code(again) == "ALREADY_CHECKED_IN"
    assert AttendanceRecord.objects.count() == 1


def test_the_database_allows_one_open_check_in_per_employee(aw: AttWorld) -> None:
    from django.db import IntegrityError, transaction

    dina = aw.emp("dina")
    now = aw.at(aw.day())
    AttendanceRecord.objects.create(
        employee_id=dina, work_date=now.date(), check_in_at=now, source="mobile", received_at=now
    )
    with pytest.raises(IntegrityError), transaction.atomic():
        AttendanceRecord.objects.create(
            employee_id=dina,
            work_date=now.date(),
            check_in_at=now + dt.timedelta(hours=1),
            source="mobile",
            received_at=now,
        )


def test_a_queued_check_in_is_idempotent_and_flagged_offline(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    client = aw.client("dina")
    aw.at(aw.day(), "13:00")
    queued = {"client_id": "device-0001-aaaa", "recorded_at": utc(aw.day(), "09:02")}
    first = check_in(client, **queued)
    assert first.status_code == 201, first.content
    body = first.json()
    assert body["offline"] is True and body["stale"] is False and body["late"] is False
    assert body["check_in_at"].startswith(f"{aw.day()}T09:02:00")
    second = check_in(client, **queued)
    assert second.status_code == 200 and second.json()["id"] == body["id"]
    assert AttendanceRecord.objects.count() == 1
    out = {"client_id": "device-0002-bbbb", "recorded_at": utc(aw.day(), "12:00")}
    closed = check_out(client, **out)
    assert closed.status_code == 200 and closed.json()["check_out_at"].startswith(
        f"{aw.day()}T12:00:00"
    )
    replay = check_out(client, **out)
    assert replay.status_code == 200 and replay.json()["id"] == body["id"]
    assert AttendanceRecord.objects.count() == 1


def test_a_record_older_than_48_hours_is_flagged_stale_and_old_ones_are_refused(
    aw: AttWorld,
) -> None:
    aw.grant("dina", *OWN)
    client = aw.client("dina")
    aw.at(aw.day(), "10:00")
    old = check_in(client, client_id="device-3000-cccc", recorded_at=utc(aw.day(-4), "09:00"))
    assert old.status_code == 201
    assert old.json()["stale"] is True and old.json()["offline"] is True
    check_out(client, recorded_at=utc(aw.day(-4), "17:00"))
    refused = check_in(client, recorded_at=utc(aw.day(-20), "09:00"))
    assert refused.status_code == 400 and refused.json()["error"]["details"][0]["code"] == "TOO_OLD"
    future = check_in(client, recorded_at=utc(aw.day(), "11:00"))
    assert future.status_code == 400
    assert future.json()["error"]["details"][0]["code"] == "IN_FUTURE"


def test_a_queued_record_that_overlaps_existing_ones_is_refused(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    client = aw.client("dina")
    aw.at(aw.day(), "09:00")
    check_in(client)
    aw.at(aw.day(), "12:00")
    check_out(client)
    aw.at(aw.day(), "14:00")
    overlap = check_in(client, recorded_at=utc(aw.day(), "10:30"))
    assert overlap.status_code == 409 and code(overlap) == "RECORD_OVERLAPS"
    fine = check_in(client, recorded_at=utc(aw.day(), "13:00"), client_id="device-4000-dddd")
    assert fine.status_code == 201


def test_bad_input_is_rejected(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    client = aw.client("dina")
    assert check_in(client, client_id="x").status_code == 400
    assert check_in(client, latitude=95, longitude=0).status_code == 400
    assert check_in(client, latitude=10).status_code == 400
    assert check_in(client, colour="red").status_code == 400
    assert check_in(client, note="x" * 301).status_code == 400
    assert AttendanceRecord.objects.count() == 0


def test_location_is_optional_and_the_geofence_only_flags(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    hq = aw.lw.w.branches["HQ"]
    config.set_geofence(hq.pk, {"latitude": 23.7808, "longitude": 90.4161, "radius_m": 200})
    client = aw.client("dina")
    far = check_in(client, latitude=23.80, longitude=90.45, accuracy_m=20)
    assert far.status_code == 201  # flagged, never blocked
    assert far.json()["outside_geofence"] is True
    assert far.json()["check_in_location"]["latitude"] == "23.800000"
    aw.at(aw.day(), "17:00")
    near = check_out(client, latitude=23.7809, longitude=90.4162)
    assert near.json()["outside_geofence"] is True  # the check-in stays flagged
    stored = AttendanceRecord.objects.get()
    assert stored.outside_geofence_in and not stored.outside_geofence_out
    aw.at(aw.day(1), "09:00")
    inside = check_in(client, latitude=23.7809, longitude=90.4162, accuracy_m=10)
    assert inside.json()["outside_geofence"] is False
    aw.at(aw.day(1), "17:00")
    check_out(client)
    aw.at(aw.day(2), "09:00")
    no_position = check_in(client)
    assert no_position.json()["outside_geofence"] is False
    assert no_position.json()["check_in_location"] is None


def test_the_reported_accuracy_gives_the_benefit_of_the_doubt(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    config.set_geofence(
        aw.lw.w.branches["HQ"].pk, {"latitude": 23.7808, "longitude": 90.4161, "radius_m": 100}
    )
    # About 150 m north-east of the centre: outside 100 m, inside with 80 m of accuracy.
    spot = {"latitude": 23.7819, "longitude": 90.4170}
    flagged = check_in(aw.client("dina"), **spot, accuracy_m=5).json()
    assert flagged["outside_geofence"] is True
    aw.at(aw.day(), "17:00")
    check_out(aw.client("dina"))
    aw.at(aw.day(1), "09:00")
    assert check_in(aw.client("dina"), **spot, accuracy_m=80).json()["outside_geofence"] is False


def test_web_check_in_is_off_by_default_and_configurable(aw: AttWorld) -> None:
    dina = aw.user("dina")
    with pytest.raises(Exception) as refused:
        records.check_in(dina.employee_id, {}, user=dina, channel="web")
    assert getattr(refused.value, "code", "") == "WEB_CHECKIN_DISABLED"
    config.update_settings({"web_checkin_enabled": True})
    created, is_new = records.check_in(dina.employee_id, {}, user=dina, channel="web")
    assert is_new and created.source == "web"
    aw.at(aw.day(), "17:00")
    closed, _ = records.check_out(dina.employee_id, {}, user=dina, channel="web")
    assert closed.check_out_source == "web"


def test_today_tells_a_web_user_when_web_check_in_is_off(aw: AttWorld) -> None:
    from tests.auth_helpers import PASSWORD, web_login

    user = aw.user("dina")
    user.password = __import__(
        "orgflow.modules.accounts.passwords", fromlist=["hash_password"]
    ).hash_password(PASSWORD)
    user.save()
    aw.grant("dina", *OWN)
    client, token, response = web_login("dina@example.invalid", PASSWORD)
    assert response.status_code == 200, response.content
    today = client.get(f"{V}attendance/me/today").json()
    assert today["web_checkin_enabled"] is False and today["can_check_in"] is False
    blocked = client.post(f"{V}attendance/me/check-in", {}, format="json", HTTP_X_CSRFTOKEN=token)
    assert blocked.status_code == 403 and code(blocked) == "WEB_CHECKIN_DISABLED"
    config.update_settings({"web_checkin_enabled": True})
    allowed = client.post(f"{V}attendance/me/check-in", {}, format="json", HTTP_X_CSRFTOKEN=token)
    assert allowed.status_code == 201 and allowed.json()["source"] == "web"


def test_times_are_shown_in_the_organization_time_zone(aw: AttWorld) -> None:
    aw.timezone("Asia/Dhaka")  # UTC+6: the 09:00 shift starts at 03:00 UTC
    aw.grant("dina", *OWN)
    client = aw.client("dina")
    aw.at(aw.day(), "02:45")  # 08:45 local
    early = check_in(client).json()
    assert early["late"] is False and early["work_date"] == str(aw.day())
    aw.at(aw.day(), "12:30")  # 18:30 local
    check_out(client)
    aw.at(aw.day(1), "03:30")  # 09:30 local on Tuesday
    assert check_in(client).json()["late"] is True
    # 20:00 UTC on Monday is already Tuesday 02:00 in Dhaka: the day follows the local date.
    aw.at(aw.day(1), "12:30")
    check_out(client)
    aw.at(aw.day(1), "20:00")
    assert check_in(client).json()["work_date"] == str(aw.day(2))


def test_a_night_shift_that_crosses_midnight_belongs_to_the_day_it_started(
    aw: AttWorld,
) -> None:
    night = config.create_shift(
        {"name": "Night", "start_time": "22:00", "end_time": "06:00", "crosses_midnight": True}
    )
    config.assign_shift(
        {
            "employee_ids": [str(aw.emp("dina"))],
            "shift_id": str(night.pk),
            "valid_from": "2031-01-01",
        }
    )
    aw.grant("dina", *OWN)
    client = aw.client("dina")
    aw.at(aw.day(), "21:50")
    on_time = check_in(client).json()
    assert on_time["late"] is False and on_time["work_date"] == str(aw.day())
    aw.at(aw.day(1), "06:05")
    assert check_out(client).json()["early_leave"] is False
    # Coming in at 00:30 for the shift that began the evening before: still Monday's shift.
    aw.at(aw.day(2), "00:30")
    late = check_in(client).json()
    assert late["work_date"] == str(aw.day(1)) and late["late"] is True
    aw.at(aw.day(2), "03:00")
    assert check_out(client).json()["early_leave"] is True


def test_on_behalf_needs_a_reason_and_is_audited(aw: AttWorld) -> None:
    aw.grant("bob", ("attendance.record.manage", "organization"))
    client = aw.client("bob")
    path = f"{V}attendance/employees/{aw.emp('dina')}/records"
    payload = {"check_in_at": utc(aw.day(-1), "09:00"), "check_out_at": utc(aw.day(-1), "17:30")}
    assert client.post(path, payload, format="json").status_code == 400
    created = client.post(path, {**payload, "note": "No phone"}, format="json")
    assert created.status_code == 201, created.content
    assert created.json()["source"] == "manual" and created.json()["check_out_source"] == "manual"
    assert AuditEntry.objects.filter(action="attendance_record.manual").count() == 1
    clash = client.post(path, {**payload, "note": "Again"}, format="json")
    assert clash.status_code == 409 and code(clash) == "RECORD_OVERLAPS"
    open_one = client.post(
        path, {"check_in_at": utc(aw.day(), "08:00"), "note": "Left open"}, format="json"
    )
    assert open_one.status_code == 201 and open_one.json()["check_out_at"] is None


def test_nobody_adds_a_record_for_themselves(aw: AttWorld) -> None:
    """BR-41, BR-63: your own days change only through a correction someone else approves."""
    aw.grant("bob", ("attendance.record.manage", "organization"))
    client = aw.client("bob")
    payload = {
        "check_in_at": utc(aw.day(-1), "09:00"),
        "check_out_at": utc(aw.day(-1), "17:30"),
        "note": "Forgot to check in",
    }
    own = client.post(f"{V}attendance/employees/{aw.emp('bob')}/records", payload, format="json")
    assert own.status_code == 403 and code(own) == "SELF_RECORD"
    assert AttendanceRecord.objects.count() == 0
    assert AuditEntry.objects.filter(action="attendance_record.manual").count() == 0
    other = client.post(f"{V}attendance/employees/{aw.emp('dina')}/records", payload, format="json")
    assert other.status_code == 201  # for someone else it is still allowed


def test_an_open_record_cannot_be_added_before_later_records(aw: AttWorld) -> None:
    """Otherwise the employee could not check in until auto-close ran."""
    aw.grant("bob", ("attendance.record.manage", "organization"))
    client = aw.client("bob")
    path = f"{V}attendance/employees/{aw.emp('dina')}/records"
    later = {
        "check_in_at": utc(aw.day(-1), "09:00"),
        "check_out_at": utc(aw.day(-1), "17:30"),
        "note": "Later day",
    }
    assert client.post(path, later, format="json").status_code == 201
    early_open = {"check_in_at": utc(aw.day(-3), "09:00"), "note": "Left open"}
    refused = client.post(path, early_open, format="json")
    assert refused.status_code == 409 and code(refused) == "RECORD_OVERLAPS"
    assert AttendanceRecord.objects.count() == 1
    # A closed record before the later one is fine.
    closed = {**early_open, "check_out_at": utc(aw.day(-3), "17:00")}
    assert client.post(path, closed, format="json").status_code == 201


def test_on_behalf_is_limited_to_the_scope_of_the_manager(aw: AttWorld) -> None:
    aw.grant("carol", ("attendance.record.manage", "reports"))
    client = aw.client("carol")
    payload = {"check_in_at": utc(aw.day(-1), "09:00"), "note": "x"}
    assert (
        client.post(
            f"{V}attendance/employees/{aw.emp('dina')}/records", payload, format="json"
        ).status_code
        == 201
    )
    outside = client.post(
        f"{V}attendance/employees/{aw.emp('bob')}/records", payload, format="json"
    )
    assert outside.status_code == 404


def test_auto_close_marks_old_open_check_ins_incomplete_and_frees_the_person(
    aw: AttWorld,
) -> None:
    aw.grant("dina", *OWN)
    client = aw.client("dina")
    aw.at(aw.day(), "09:00")
    check_in(client)
    aw.at(aw.day(), "20:00")  # 11 hours: not yet
    assert call_command("attendance_auto_close") is None
    assert AttendanceRecord.objects.get().auto_closed_at is None
    aw.at(aw.day(1), "02:00")  # 17 hours > 16
    call_command("attendance_auto_close")
    stored = AttendanceRecord.objects.get()
    assert stored.auto_closed_at is not None and stored.check_out_at is None
    assert AuditEntry.objects.filter(action="attendance_record.auto_close").count() == 1
    assert Notification.objects.filter(kind="attendance.auto_closed").count() == 1
    assert records.auto_close() == 0  # safe to run again
    history = client.get(f"{V}attendance/me/history?month=2031-03").json()
    monday = next(d for d in history["days"] if d["date"] == str(aw.day()))
    assert monday["status"] == "incomplete" and monday["incomplete"] is True
    assert monday["worked_minutes"] == 0
    assert check_in(client).status_code == 201  # may check in again


def test_auto_close_uses_the_configured_hours(aw: AttWorld) -> None:
    config.update_settings({"auto_close_after_hours": 4})
    aw.grant("dina", *OWN)
    aw.at(aw.day(), "09:00")
    check_in(aw.client("dina"))
    aw.at(aw.day(), "12:59")
    assert records.auto_close() == 0
    aw.at(aw.day(), "13:01")
    assert records.auto_close() == 1


def test_auto_close_is_skipped_while_attendance_is_off(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    aw.at(aw.day(), "09:00")
    check_in(aw.client("dina"))
    module_services.set_module("attendance", False, actor=SYSTEM_ACTOR)
    aw.at(aw.day(1), "09:00")
    result = records.auto_close()
    assert getattr(result, "reason", "")  # a JobSkipped
    assert AttendanceRecord.objects.get().auto_closed_at is None


def test_services_refuse_when_the_module_is_off(aw: AttWorld) -> None:
    dina = aw.user("dina")
    module_services.set_module("attendance", False, actor=SYSTEM_ACTOR)
    with pytest.raises(ModuleDisabled):
        records.check_in(dina.employee_id, {}, user=dina, channel="mobile")
    with pytest.raises(ModuleDisabled):
        config.create_shift({"name": "X", "start_time": "08:00", "end_time": "16:00"})


def test_a_deactivated_employee_cannot_check_in(aw: AttWorld) -> None:
    from orgflow.modules.people import interface as people

    aw.grant("dina", *OWN)
    people.deactivate_employee(aw.emp("dina"))
    response = check_in(aw.client("dina"))
    assert response.status_code in (400, 401, 403)
    assert AttendanceRecord.objects.count() == 0


def test_routine_check_ins_leave_no_audit_noise(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    before = AuditEntry.objects.count()
    check_in(aw.client("dina"))
    assert AuditEntry.objects.count() == before


# --- two check-ins at the same moment (advisory lock plus the unique index) ----------------------


def _race(aw: AttWorld, ids: tuple[str, str]) -> list[Any]:
    import threading

    from django.db import connections

    user, employee = aw.user("dina"), aw.emp("dina")
    results: list[Any] = [None, None]
    barrier = threading.Barrier(2)

    def work(slot: int) -> None:
        try:
            barrier.wait(timeout=10)
            results[slot] = records.check_in(
                employee, {"client_id": ids[slot]}, user=user, channel="mobile"
            )
        except BaseException as exc:  # reported by the test
            results[slot] = exc
        finally:
            connections.close_all()

    threads = [threading.Thread(target=work, args=(i,)) for i in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=60)
    return results


@pytest.mark.django_db(transaction=True)
def test_two_simultaneous_check_ins_with_different_ids_make_one_record(aw: AttWorld) -> None:
    aw.at(aw.day(), "09:05")
    outcomes = _race(
        aw, ("11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222")
    )
    created = [o for o in outcomes if isinstance(o, tuple) and o[1]]
    refused = [o for o in outcomes if getattr(o, "code", "") == "ALREADY_CHECKED_IN"]
    assert len(created) == 1 and len(refused) == 1, outcomes
    assert AttendanceRecord.objects.count() == 1


@pytest.mark.django_db(transaction=True)
def test_two_simultaneous_check_ins_with_the_same_id_make_one_record(aw: AttWorld) -> None:
    aw.at(aw.day(), "09:05")
    same = "33333333-3333-4333-8333-333333333333"
    outcomes = _race(aw, (same, same))
    assert all(isinstance(o, tuple) for o in outcomes), outcomes
    assert sorted(o[1] for o in outcomes) == [False, True]
    assert outcomes[0][0].pk == outcomes[1][0].pk
    assert AttendanceRecord.objects.count() == 1
