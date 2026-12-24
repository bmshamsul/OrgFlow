"""Check-in, check-out, records made on behalf of someone and automatic closing (BR-41).

Rules (DR-27 working assumptions, phase-2-implementation-plan.md section 8):

* Times are stored in UTC and shown in the organization time zone.
* One open check-in per employee at a time (database constraint and service check).
* A client may send a queued record later with ``recorded_at`` (device time) and ``client_id``
  (idempotency key). The server keeps ``received_at``, flags a record sent more than 5 minutes
  after it happened as ``offline`` and one sent more than 48 hours later as ``stale``.
* A record is never edited or deleted. It is only closed: by the check-out, or automatically
  after ``auto_close_after_hours`` without a check-out (then it is incomplete).
* A position is optional. A branch geofence only flags a record that is outside it.
"""

import datetime as dt
import math
import re
from collections.abc import Mapping
from decimal import Decimal, InvalidOperation
from typing import Any

from django.db import connection, transaction
from django.db.models import Q

from orgflow.common import clock
from orgflow.common.errors import NotFound, ValidationFailed
from orgflow.modules.attendance import policy, timeutil
from orgflow.modules.attendance.config import (
    CHECKIN,
    MODULE,
    get_settings,
    is_working_weekday,
    shift_for,
)
from orgflow.modules.attendance.errors import (
    AlreadyCheckedIn,
    NotCheckedIn,
    RecordOverlaps,
    SelfRecord,
    WebCheckinDisabled,
)
from orgflow.modules.attendance.models import AttendanceRecord, BranchGeofence, Shift
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.modules.interface import module_task, requires_module
from orgflow.modules.notifications.interface import notify
from orgflow.modules.people.interface import employee as find_employee

SKEW = dt.timedelta(minutes=5)
OFFLINE_AFTER = dt.timedelta(minutes=5)
STALE_AFTER = dt.timedelta(hours=48)
MAX_QUEUE_AGE = dt.timedelta(days=14)
MAX_SPAN = dt.timedelta(hours=24)
CLIENT_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{7,63}")
EARTH_RADIUS_M = 6_371_000
CHANNELS = ("mobile", "web")


def _bad(field: str, code: str, message: str) -> ValidationFailed:
    return ValidationFailed(details=[timeutil.error(field, code, message)])


def lock_employee(employee_id: Any) -> None:
    """Serialize attendance changes for one employee until the transaction ends."""
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", [f"attendance:{employee_id}"]
        )


def _employee(employee_id: Any) -> Any:
    employee = find_employee(employee_id) if employee_id else None
    if employee is None:
        raise ValidationFailed(
            details=[
                timeutil.error(
                    None, "NO_EMPLOYEE", "This account is not linked to an active employee."
                )
            ]
        )
    return employee


def _client_id(value: Any, field: str = "client_id") -> str:
    if value in (None, ""):
        return ""
    if not isinstance(value, str) or not CLIENT_ID.fullmatch(value):
        raise _bad(
            field, "INVALID", "Use 8 to 64 letters, digits, dots, colons, dashes or underscores."
        )
    return value


def _event_time(value: Any, now: dt.datetime) -> tuple[dt.datetime, bool, bool]:
    """The time of a check-in or check-out: now, or the device time of a queued record.
    Returns (time, offline, stale)."""
    if value in (None, ""):
        return now, False, False
    at = timeutil.parse_datetime(value, "recorded_at")
    if at > now + SKEW:
        raise _bad("recorded_at", "IN_FUTURE", "The time is in the future. Check the device clock.")
    if now - at > MAX_QUEUE_AGE:
        raise _bad(
            "recorded_at",
            "TOO_OLD",
            "This is too old to add. Ask for a correction of that day instead.",
        )
    return at, now - at > OFFLINE_AFTER, now - at > STALE_AFTER


def _number(value: Any, field: str, limit: int) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        raise _bad(field, "INVALID", "Give a number.")
    try:
        number = Decimal(str(value)).quantize(Decimal("0.000001"))
    except InvalidOperation:
        raise _bad(field, "INVALID", "Give a number.") from None
    if not -limit <= number <= limit:
        raise _bad(field, "INVALID", f"Use a value from -{limit} to {limit}.")
    return number


def _position(data: Mapping[str, Any]) -> tuple[Decimal | None, Decimal | None, int | None]:
    lat, lng, accuracy = data.get("latitude"), data.get("longitude"), data.get("accuracy_m")
    if lat is None and lng is None:
        if accuracy is not None:
            raise _bad("accuracy_m", "INVALID", "Send the accuracy with a position.")
        return None, None, None
    if lat is None or lng is None:
        raise _bad("longitude" if lng is None else "latitude", "REQUIRED", "Send both values.")
    acc: int | None = None
    if accuracy is not None:
        if (
            isinstance(accuracy, bool)
            or not isinstance(accuracy, (int, float))
            or not 0 <= accuracy <= 100_000
        ):
            raise _bad("accuracy_m", "INVALID", "Use metres from 0 to 100000.")
        acc = math.ceil(accuracy)
    return _number(lat, "latitude", 90), _number(lng, "longitude", 180), acc


def distance_m(lat1: Decimal, lng1: Decimal, lat2: Decimal, lng2: Decimal) -> float:
    p1, p2 = math.radians(float(lat1)), math.radians(float(lat2))
    d_lat = p2 - p1
    d_lng = math.radians(float(lng2) - float(lng1))
    a = math.sin(d_lat / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(d_lng / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(a)))


def _outside_fence(
    employee: Any, lat: Decimal | None, lng: Decimal | None, accuracy: int | None
) -> bool:
    """Whether a position is outside the check-in area of the employee's branch. The reported
    accuracy gives the benefit of the doubt. No position, no area: never flagged."""
    if lat is None or lng is None or employee.branch_id is None:
        return False
    fence = BranchGeofence.objects.filter(branch_id=employee.branch_id).first()
    if fence is None:
        return False
    return distance_m(lat, lng, fence.latitude, fence.longitude) - (accuracy or 0) > fence.radius_m


def work_date_of(employee_id: Any, at: dt.datetime) -> dt.date:
    """The work date of a check-in: the local date, except in the small hours of a night shift
    that started the evening before."""
    moment = timeutil.local(at)
    yesterday = moment.date() - dt.timedelta(days=1)
    shift = shift_for(employee_id, yesterday)
    if shift is not None and shift.crosses_midnight:
        if moment < timeutil.at_local(moment.date(), shift.end_time):
            return yesterday
    return moment.date()


def _is_late(shift: Shift | None, work_date: dt.date, at: dt.datetime, settings: Any) -> bool:
    """Later than the shift start plus the grace of its rules (settings: the company default)."""
    if shift is None or not is_working_weekday(shift, work_date, timeutil.weekly_off_indexes()):
        return False
    grace = policy.resolve(shift, settings).grace_minutes
    start = timeutil.at_local(work_date, shift.start_time)
    return at > start + dt.timedelta(minutes=grace)


def _leaves_early(shift: Shift | None, work_date: dt.date, at: dt.datetime, settings: Any) -> bool:
    if shift is None or not is_working_weekday(shift, work_date, timeutil.weekly_off_indexes()):
        return False
    minutes = policy.resolve(shift, settings).early_leave_minutes
    end_day = work_date + dt.timedelta(days=1 if shift.crosses_midnight else 0)
    return at < timeutil.at_local(end_day, shift.end_time) - dt.timedelta(minutes=minutes)


def _overlapping(employee_id: Any, start: dt.datetime, end: dt.datetime) -> bool:
    """Whether a record other than a correction overlaps ``start``..``end``. A record still open
    runs until now; one closed without a check-out counts as a moment."""
    return (
        AttendanceRecord.objects.filter(employee_id=employee_id)
        .exclude(source=AttendanceRecord.Source.CORRECTION)
        .filter(check_in_at__lt=end)
        .filter(
            Q(check_out_at__gt=start)
            | Q(check_out_at__isnull=True, auto_closed_at__isnull=True)
            | Q(check_out_at__isnull=True, auto_closed_at__isnull=False, check_in_at__gte=start)
        )
        .exists()
    )


def _has_record_after(employee_id: Any, at: dt.datetime) -> bool:
    return (
        AttendanceRecord.objects.filter(employee_id=employee_id, check_in_at__gt=at)
        .exclude(source=AttendanceRecord.Source.CORRECTION)
        .exists()
    )


def _open_record(employee_id: Any, *, lock: bool = False) -> AttendanceRecord | None:
    queryset = AttendanceRecord.objects.filter(
        employee_id=employee_id, check_out_at__isnull=True, auto_closed_at__isnull=True
    )
    return (queryset.select_for_update() if lock else queryset).first()


def _check_channel(channel: str) -> None:
    if channel not in CHANNELS:
        raise ValueError(f"unknown channel {channel!r}")
    if channel == "web" and not get_settings().web_checkin_enabled:
        raise WebCheckinDisabled()


@requires_module(MODULE, CHECKIN)
@transaction.atomic
def check_in(
    employee_id: Any, data: Mapping[str, Any], *, user: Any, channel: str
) -> tuple[AttendanceRecord, bool]:
    """Check an employee in. Returns (record, created); sending the same ``client_id`` again
    returns the first record unchanged (created is False)."""
    allowed = {"client_id", "recorded_at", "latitude", "longitude", "accuracy_m", "note"}
    unknown = sorted(set(data) - allowed)
    if unknown:
        raise _bad(unknown[0], "UNKNOWN", "This field does not exist.")
    employee = _employee(employee_id)
    _check_channel(channel)
    lock_employee(employee.pk)
    client_id = _client_id(data.get("client_id"))
    if client_id:
        again = AttendanceRecord.objects.filter(
            employee_id=employee.pk, client_id=client_id
        ).first()
        if again is not None:
            return again, False
    now = clock.now()
    at, offline, stale = _event_time(data.get("recorded_at"), now)
    lat, lng, accuracy = _position(data)
    note = _note(data.get("note"))
    if _open_record(employee.pk) is not None:
        raise AlreadyCheckedIn()
    if _overlapping(employee.pk, at, at + dt.timedelta(seconds=1)):
        raise RecordOverlaps()
    if _has_record_after(employee.pk, at):
        raise RecordOverlaps()
    settings = get_settings()
    work_date = work_date_of(employee.pk, at)
    created = AttendanceRecord.objects.create(
        employee_id=employee.pk,
        work_date=work_date,
        check_in_at=at,
        source=channel,
        client_id=client_id,
        received_at=now,
        check_in_latitude=lat,
        check_in_longitude=lng,
        check_in_accuracy_m=accuracy,
        outside_geofence_in=_outside_fence(employee, lat, lng, accuracy),
        late=_is_late(
            shift_for(employee.pk, work_date),
            work_date,
            timeutil.local(at),
            settings,
        ),
        offline=offline,
        stale=stale,
        note=note,
        created_by_id=user.pk,
    )
    return created, True


def _note(value: Any) -> str:
    if value in (None, ""):
        return ""
    if not isinstance(value, str) or len(value) > 300:
        raise _bad("note", "INVALID", "Use at most 300 characters.")
    return value.strip()


@requires_module(MODULE, CHECKIN)
@transaction.atomic
def check_out(
    employee_id: Any, data: Mapping[str, Any], *, user: Any, channel: str
) -> tuple[AttendanceRecord, bool]:
    """Close the employee's open check-in. Returns (record, closed_now); the same ``client_id``
    sent again returns the closed record unchanged."""
    allowed = {"client_id", "recorded_at", "latitude", "longitude", "accuracy_m", "note"}
    unknown = sorted(set(data) - allowed)
    if unknown:
        raise _bad(unknown[0], "UNKNOWN", "This field does not exist.")
    employee = _employee(employee_id)
    _check_channel(channel)
    lock_employee(employee.pk)
    client_id = _client_id(data.get("client_id"))
    if client_id:
        again = AttendanceRecord.objects.filter(
            employee_id=employee.pk, out_client_id=client_id
        ).first()
        if again is not None:
            return again, False
    open_record = _open_record(employee.pk, lock=True)
    if open_record is None:
        raise NotCheckedIn()
    now = clock.now()
    at, offline, stale = _event_time(data.get("recorded_at"), now)
    if at <= open_record.check_in_at:
        raise _bad("recorded_at", "INVALID", "The check-out must be after the check-in.")
    if at - open_record.check_in_at > MAX_SPAN:
        raise _bad(
            "recorded_at",
            "TOO_LONG",
            "This is more than 24 hours after the check-in. Ask for a correction instead.",
        )
    lat, lng, accuracy = _position(data)
    note = _note(data.get("note"))
    settings = get_settings()
    shift = shift_for(employee.pk, open_record.work_date)
    open_record.check_out_at = at
    open_record.check_out_source = channel
    open_record.out_client_id = client_id
    open_record.out_received_at = now
    open_record.check_out_latitude = lat
    open_record.check_out_longitude = lng
    open_record.check_out_accuracy_m = accuracy
    open_record.outside_geofence_out = _outside_fence(employee, lat, lng, accuracy)
    open_record.early_leave = _leaves_early(
        shift, open_record.work_date, timeutil.local(at), settings
    )
    open_record.offline = open_record.offline or offline
    open_record.stale = open_record.stale or stale
    if note:
        open_record.note = (f"{open_record.note} | {note}" if open_record.note else note)[:300]
    open_record.save()
    return open_record, True


@requires_module(MODULE, CHECKIN)
@transaction.atomic
def record_on_behalf(employee_id: Any, data: Mapping[str, Any], *, user: Any) -> AttendanceRecord:
    """Someone with ``attendance.record.manage`` adds a record for an employee (for example HR
    for a person without a phone). A reason is required and the record is audited."""
    allowed = {"check_in_at", "check_out_at", "note"}
    unknown = sorted(set(data) - allowed)
    if unknown:
        raise _bad(unknown[0], "UNKNOWN", "This field does not exist.")
    employee = _employee(employee_id)
    if getattr(user, "employee_id", None) == employee.pk:
        raise SelfRecord()  # BR-41, BR-63: your own days change only through an approved correction
    lock_employee(employee.pk)
    now = clock.now()
    start = timeutil.parse_datetime(data.get("check_in_at"), "check_in_at")
    end = (
        timeutil.parse_datetime(data["check_out_at"], "check_out_at")
        if data.get("check_out_at")
        else None
    )
    if start > now + SKEW or (end is not None and end > now + SKEW):
        raise _bad("check_in_at", "IN_FUTURE", "The time is in the future.")
    if end is not None and (end <= start or end - start > MAX_SPAN):
        raise _bad(
            "check_out_at", "INVALID", "The check-out must be within 24 hours after the check-in."
        )
    note = _note(data.get("note"))
    if not note:
        raise _bad("note", "REQUIRED", "Give the reason for adding this record.")
    if end is None and _open_record(employee.pk) is not None:
        raise AlreadyCheckedIn()
    if _overlapping(employee.pk, start, end or start + dt.timedelta(seconds=1)):
        raise RecordOverlaps()
    if end is None and _has_record_after(employee.pk, start):
        # an open record placed before later records would block the next check-in
        raise RecordOverlaps()
    settings = get_settings()
    work_date = work_date_of(employee.pk, start)
    shift = shift_for(employee.pk, work_date)
    created = AttendanceRecord.objects.create(
        employee_id=employee.pk,
        work_date=work_date,
        check_in_at=start,
        check_out_at=end,
        source=AttendanceRecord.Source.MANUAL,
        check_out_source=AttendanceRecord.CheckOutSource.MANUAL if end else "",
        received_at=now,
        out_received_at=now if end else None,
        late=_is_late(shift, work_date, timeutil.local(start), settings),
        early_leave=end is not None
        and _leaves_early(shift, work_date, timeutil.local(end), settings),
        note=note,
        created_by_id=user.pk,
    )
    record(
        module=MODULE,
        action="attendance_record.manual",
        entity_type="attendance_record",
        entity_id=created.pk,
        actor=Actor(user_id=user.pk),
        after={
            "employee": str(employee.pk),
            "check_in_at": start,
            "check_out_at": end,
            "note": note,
        },
    )
    return created


def get_record(record_id: Any) -> AttendanceRecord:
    try:
        found = AttendanceRecord.objects.select_related("employee").filter(pk=record_id).first()
    except (ValueError, TypeError):
        found = None
    if found is None:
        raise NotFound("Attendance record not found.")
    return found


def _tell_auto_closed(found: AttendanceRecord) -> None:
    from orgflow.common.errors import FeatureDisabled, ModuleDisabled
    from orgflow.modules.accounts.interface import active_user_for_employee

    user = active_user_for_employee(found.employee_id)
    if user is None:
        return
    when = timeutil.local(found.check_in_at).strftime("%d %b, %H:%M")
    try:
        notify(
            [user.pk],
            source_module=MODULE,
            kind="attendance.auto_closed",
            title="Your check-in was closed without a check-out",
            body=f"You checked in on {when} and did not check out. Ask for a correction if needed.",
            link="/attendance",
            subject_type="attendance.record",
            subject_id=found.pk,
        )
    except (ModuleDisabled, FeatureDisabled):
        return  # BR-98


@module_task(MODULE, CHECKIN)
def auto_close(*, now: dt.datetime | None = None) -> int:
    """Close check-ins open longer than ``auto_close_after_hours``. The record stays without a
    check-out (it is incomplete) and the employee can check in again. Safe to run repeatedly."""
    moment = now or clock.now()
    cutoff = moment - dt.timedelta(hours=get_settings().auto_close_after_hours)
    ids = list(
        AttendanceRecord.objects.filter(
            check_out_at__isnull=True, auto_closed_at__isnull=True, check_in_at__lt=cutoff
        )
        .order_by("check_in_at")
        .values_list("pk", flat=True)[:1000]
    )
    closed = 0
    for pk in ids:
        with transaction.atomic():
            found = (
                AttendanceRecord.objects.select_for_update(skip_locked=True)
                .filter(pk=pk, check_out_at__isnull=True, auto_closed_at__isnull=True)
                .first()
            )
            if found is None:
                continue
            found.auto_closed_at = moment
            found.save(update_fields=["auto_closed_at"])
            record(
                module=MODULE,
                action="attendance_record.auto_close",
                entity_type="attendance_record",
                entity_id=found.pk,
                actor=SYSTEM_ACTOR,
                after={"employee": str(found.employee_id), "check_in_at": found.check_in_at},
            )
            _tell_auto_closed(found)
            closed += 1
    return closed
