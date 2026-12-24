"""HTTP API for attendance.

Own routes (``/attendance/me/...``) act on the caller's own employee record and need the matching
own permission. The other routes work on any employee in the caller's scope for the route's
permission; an employee outside the scope is reported as not found (authorization-model.md 4
rule 6). Shifts, settings and geofences are organization-wide management.
"""

import datetime as dt
from collections.abc import Mapping
from typing import Any

from django.db.models import Q
from django.http import HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.api import (
    PAGE_DOC,
    PAGE_PARAMS,
    body,
    choice_param,
    date_param,
    page,
    paged,
    params,
    plain,
    query,
    uuid_param,
)
from orgflow.common.errors import InvalidFilter, NotFound, ValidationFailed
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import actor, in_scope_or_404, scope
from orgflow.modules.attendance import (
    config,
    corrections,
    daystatus,
    explanations,
    policy,
    records,
    reports,
    timeutil,
)
from orgflow.modules.attendance.models import (
    AttendanceCorrection,
    AttendanceExplanation,
    AttendanceRecord,
    BranchGeofence,
    Shift,
    ShiftAssignment,
)
from orgflow.modules.modules.interface import AUTHENTICATED, DeclaredAPIView, RequiresPermission
from orgflow.modules.people.interface import employee as find_employee
from orgflow.modules.people.interface import employees as people_employees

CHECKIN = "attendance.record.checkin"
VIEW = "attendance.record.view"
MANAGE = "attendance.record.manage"
REQUEST = "attendance.correction.request"
SHIFT_MANAGE = "attendance.shift.manage"
SETTINGS_MANAGE = "attendance.settings.manage"
REPORT_VIEW = "attendance.report.view"
CORRECTION_STATUSES = [c for c, _ in AttendanceCorrection.Status.choices]
EXPLANATION_KINDS = [c for c, _ in AttendanceExplanation.Kind.choices]
EXPLANATION_STATUSES = [c for c, _ in AttendanceExplanation.Status.choices]
MAX_REPORT_EMPLOYEES = 2000

_Obj = serializers.DictField()
_Location = serializers.DictField(allow_null=True)
_Record = inline_serializer(
    "AttendanceRecord",
    {
        "id": serializers.UUIDField(),
        "work_date": serializers.DateField(),
        "check_in_at": serializers.DateTimeField(),
        "check_out_at": serializers.DateTimeField(allow_null=True),
        "source": serializers.CharField(),
        "check_out_source": serializers.CharField(),
        "auto_closed": serializers.BooleanField(),
        "late": serializers.BooleanField(),
        "early_leave": serializers.BooleanField(),
        "outside_geofence": serializers.BooleanField(),
        "offline": serializers.BooleanField(),
        "stale": serializers.BooleanField(),
        "note": serializers.CharField(),
        "correction_id": serializers.UUIDField(allow_null=True),
        "superseded": serializers.BooleanField(),
        "check_in_location": _Location,
        "check_out_location": _Location,
        "created_at": serializers.DateTimeField(),
    },
)
_CheckWrite = inline_serializer(
    "AttendanceCheckWrite",
    {
        "client_id": serializers.CharField(required=False),
        "recorded_at": serializers.DateTimeField(required=False),
        "latitude": serializers.FloatField(required=False),
        "longitude": serializers.FloatField(required=False),
        "accuracy_m": serializers.FloatField(required=False),
        "note": serializers.CharField(required=False),
    },
)
_Day = inline_serializer(
    "AttendanceDay",
    {
        "date": serializers.DateField(),
        "status": serializers.CharField(),
        "classification": serializers.CharField(),
        "outcome": serializers.CharField(),
        "late_minutes": serializers.IntegerField(),
        "early_minutes": serializers.IntegerField(),
        "needs_explanation": serializers.ListField(child=serializers.CharField()),
        "explain_by": serializers.DateField(allow_null=True),
        "explanations": serializers.ListField(child=serializers.DictField()),
        "shift": _Obj,
        "late": serializers.BooleanField(),
        "early_leave": serializers.BooleanField(),
        "incomplete": serializers.BooleanField(),
        "open": serializers.BooleanField(),
        "off_day_work": serializers.BooleanField(),
        "adjusted": serializers.BooleanField(),
        "flagged": serializers.BooleanField(),
        "worked_minutes": serializers.IntegerField(),
        "check_in_at": serializers.DateTimeField(allow_null=True),
        "check_out_at": serializers.DateTimeField(allow_null=True),
        "records": serializers.ListField(child=serializers.DictField()),
    },
)
_Today = inline_serializer(
    "AttendanceToday",
    {
        "date": serializers.DateField(),
        "time_zone": serializers.CharField(),
        "web_checkin_enabled": serializers.BooleanField(),
        "can_check_in": serializers.BooleanField(),
        "can_check_out": serializers.BooleanField(),
        "open_record": _Obj,
        "day": _Day,
    },
)
_History = inline_serializer(
    "AttendanceHistory",
    {
        "month": serializers.CharField(),
        "from": serializers.DateField(),
        "to": serializers.DateField(),
        "employee": _Obj,
        "summary": _Obj,
        "days": serializers.ListField(child=_Day),
    },
)
_BoardRow = inline_serializer(
    "AttendanceBoardRow",
    {
        "employee": _Obj,
        "status": serializers.CharField(),
        "shift": _Obj,
        "late": serializers.BooleanField(),
        "classification": serializers.CharField(),
        "outcome": serializers.CharField(),
        "flagged": serializers.BooleanField(),
        "check_in_at": serializers.DateTimeField(allow_null=True),
        "check_out_at": serializers.DateTimeField(allow_null=True),
        "worked_minutes": serializers.IntegerField(),
    },
)
_Board = inline_serializer(
    "AttendanceBoard",
    {
        "date": serializers.DateField(),
        "summary": _Obj,
        "count": serializers.IntegerField(),
        "page": serializers.IntegerField(),
        "page_size": serializers.IntegerField(),
        "results": serializers.ListField(child=_BoardRow),
    },
)
_Correction = inline_serializer(
    "AttendanceCorrection",
    {
        "id": serializers.UUIDField(),
        "employee": _Obj,
        "work_date": serializers.DateField(),
        "check_in_at": serializers.DateTimeField(),
        "check_out_at": serializers.DateTimeField(allow_null=True),
        "reason": serializers.CharField(),
        "status": serializers.ChoiceField(choices=CORRECTION_STATUSES),
        "approval_request_id": serializers.UUIDField(allow_null=True),
        "created_at": serializers.DateTimeField(),
        "can_cancel": serializers.BooleanField(),
        "records": serializers.ListField(child=serializers.DictField()),
    },
)
_CorrectionWrite = inline_serializer(
    "AttendanceCorrectionWrite",
    {
        "employee_id": serializers.UUIDField(required=False),
        "work_date": serializers.DateField(),
        "check_in_at": serializers.DateTimeField(),
        "check_out_at": serializers.DateTimeField(),
        "reason": serializers.CharField(),
    },
)
_RecordWrite = inline_serializer(
    "AttendanceRecordWrite",
    {
        "check_in_at": serializers.DateTimeField(),
        "check_out_at": serializers.DateTimeField(required=False),
        "note": serializers.CharField(),
    },
)
_Shift = inline_serializer(
    "AttendanceShift",
    {
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "start_time": serializers.CharField(),
        "end_time": serializers.CharField(),
        "crosses_midnight": serializers.BooleanField(),
        "break_minutes": serializers.IntegerField(),
        "weekdays": serializers.ListField(child=serializers.CharField(), allow_null=True),
        "is_active": serializers.BooleanField(),
        "is_default": serializers.BooleanField(),
    },
)
_ShiftWrite = inline_serializer(
    "AttendanceShiftWrite",
    {
        "name": serializers.CharField(required=False),
        "start_time": serializers.CharField(required=False),
        "end_time": serializers.CharField(required=False),
        "crosses_midnight": serializers.BooleanField(required=False),
        "break_minutes": serializers.IntegerField(required=False),
        "weekdays": serializers.ListField(
            child=serializers.CharField(), required=False, allow_null=True
        ),
        "is_active": serializers.BooleanField(required=False),
    },
)
_Assignment = inline_serializer(
    "AttendanceShiftAssignment",
    {
        "id": serializers.UUIDField(),
        "employee": _Obj,
        "shift": _Obj,
        "valid_from": serializers.DateField(),
        "valid_to": serializers.DateField(allow_null=True),
    },
)
_AssignmentWrite = inline_serializer(
    "AttendanceShiftAssignmentWrite",
    {
        "employee_ids": serializers.ListField(child=serializers.UUIDField(), required=False),
        "employee_id": serializers.UUIDField(required=False),
        "shift_id": serializers.UUIDField(),
        "valid_from": serializers.DateField(),
        "valid_to": serializers.DateField(required=False, allow_null=True),
    },
)
_AssignmentEnd = inline_serializer(
    "AttendanceShiftAssignmentEnd", {"valid_to": serializers.DateField(allow_null=True)}
)
_Settings = inline_serializer(
    "AttendanceSettings",
    {
        "web_checkin_enabled": serializers.BooleanField(),
        "late_after_minutes": serializers.IntegerField(),
        "grace_minutes": serializers.IntegerField(),
        "late_limit_minutes": serializers.IntegerField(),
        "very_late_minutes": serializers.IntegerField(),
        "early_leave_minutes": serializers.IntegerField(),
        "explanation_deadline_mode": serializers.CharField(),
        "explanation_deadline_days": serializers.IntegerField(),
        "explain_very_late": serializers.BooleanField(),
        "explain_early_leave": serializers.BooleanField(),
        "auto_close_after_hours": serializers.IntegerField(),
        "default_shift_id": serializers.UUIDField(allow_null=True),
    },
)
_SettingsWrite = inline_serializer(
    "AttendanceSettingsWrite",
    {
        "web_checkin_enabled": serializers.BooleanField(required=False),
        "late_after_minutes": serializers.IntegerField(required=False),
        "grace_minutes": serializers.IntegerField(required=False),
        "late_limit_minutes": serializers.IntegerField(required=False),
        "very_late_minutes": serializers.IntegerField(required=False),
        "early_leave_minutes": serializers.IntegerField(required=False),
        "explanation_deadline_mode": serializers.CharField(required=False),
        "explanation_deadline_days": serializers.IntegerField(required=False),
        "explain_very_late": serializers.BooleanField(required=False),
        "explain_early_leave": serializers.BooleanField(required=False),
        "auto_close_after_hours": serializers.IntegerField(required=False),
        "default_shift_id": serializers.UUIDField(required=False, allow_null=True),
    },
)
_PolicyShift = inline_serializer(
    "AttendancePolicyShift",
    {
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "start_time": serializers.CharField(),
        "end_time": serializers.CharField(),
        "is_active": serializers.BooleanField(),
        "overrides": _Obj,
        "rules": _Obj,
    },
)
_Policy = inline_serializer(
    "AttendancePolicy",
    {"company": _Obj, "shifts": serializers.ListField(child=_PolicyShift)},
)
_PolicyWrite = inline_serializer(
    "AttendancePolicyWrite",
    {
        "grace_minutes": serializers.IntegerField(required=False, allow_null=True),
        "late_limit_minutes": serializers.IntegerField(required=False, allow_null=True),
        "very_late_minutes": serializers.IntegerField(required=False, allow_null=True),
        "early_leave_minutes": serializers.IntegerField(required=False, allow_null=True),
        "explanation_deadline_mode": serializers.CharField(required=False, allow_null=True),
        "explanation_deadline_days": serializers.IntegerField(required=False, allow_null=True),
        "explain_very_late": serializers.BooleanField(required=False, allow_null=True),
        "explain_early_leave": serializers.BooleanField(required=False, allow_null=True),
    },
)
_Explanation = inline_serializer(
    "AttendanceExplanation",
    {
        "id": serializers.UUIDField(),
        "work_date": serializers.DateField(),
        "kind": serializers.CharField(),
        "reason": serializers.CharField(),
        "status": serializers.CharField(),
        "deadline": serializers.DateField(),
        "attachment_file_id": serializers.UUIDField(allow_null=True),
        "approval_request_id": serializers.UUIDField(allow_null=True),
        "decided_at": serializers.DateTimeField(allow_null=True),
        "note": serializers.CharField(),
        "created_at": serializers.DateTimeField(),
        "employee": _Obj,
    },
)
_ExplanationWrite = inline_serializer(
    "AttendanceExplanationWrite",
    {
        "work_date": serializers.DateField(),
        "kind": serializers.CharField(),
        "reason": serializers.CharField(),
        "attachment_file_id": serializers.UUIDField(required=False, allow_null=True),
    },
)
_Geofence = inline_serializer(
    "AttendanceGeofence",
    {
        "branch": _Obj,
        "latitude": serializers.CharField(),
        "longitude": serializers.CharField(),
        "radius_m": serializers.IntegerField(),
    },
)
_GeofenceWrite = inline_serializer(
    "AttendanceGeofenceWrite",
    {
        "latitude": serializers.FloatField(),
        "longitude": serializers.FloatField(),
        "radius_m": serializers.IntegerField(),
    },
)
_Report = inline_serializer(
    "AttendanceReport",
    {
        "month": serializers.CharField(),
        "from": serializers.DateField(),
        "to": serializers.DateField(),
        "through": serializers.DateField(),
        "group": serializers.CharField(),
        "rows": serializers.ListField(child=serializers.DictField()),
        "totals": _Obj,
    },
)
_Inputs = inline_serializer(
    "AttendanceInputs",
    {
        "month": serializers.CharField(),
        "from": serializers.DateField(),
        "to": serializers.DateField(),
        "through": serializers.DateField(),
        "complete": serializers.BooleanField(),
        "rows": serializers.ListField(child=serializers.DictField()),
    },
)


# --- bodies -------------------------------------------------------------------------------------


def employee_summary(e: Any) -> dict[str, Any]:
    return {
        "id": e.pk,
        "employee_code": e.employee_code,
        "full_name": e.full_name,
        "department": {"id": e.department.pk, "name": e.department.name} if e.department else None,
        "branch": {"id": e.branch.pk, "name": e.branch.name} if e.branch else None,
    }


def _location(lat: Any, lng: Any, accuracy: Any) -> dict[str, Any] | None:
    if lat is None or lng is None:
        return None
    return {"latitude": lat, "longitude": lng, "accuracy_m": accuracy}


def record_body(r: AttendanceRecord, *, superseded: bool = False) -> dict[str, Any]:
    return {
        "id": r.pk,
        "work_date": r.work_date,
        "check_in_at": r.check_in_at,
        "check_out_at": r.check_out_at,
        "source": r.source,
        "check_out_source": r.check_out_source,
        "auto_closed": r.auto_closed_at is not None,
        "late": r.late,
        "early_leave": r.early_leave,
        "outside_geofence": r.outside_geofence_in or r.outside_geofence_out,
        "offline": r.offline,
        "stale": r.stale,
        "note": r.note,
        "correction_id": r.correction_id,
        "superseded": superseded,
        "check_in_location": _location(
            r.check_in_latitude, r.check_in_longitude, r.check_in_accuracy_m
        ),
        "check_out_location": _location(
            r.check_out_latitude, r.check_out_longitude, r.check_out_accuracy_m
        ),
        "created_at": r.created_at,
    }


def shift_summary(s: Any) -> dict[str, Any] | None:
    if s is None:
        return None
    return {
        "id": s.pk,
        "name": s.name,
        "start_time": s.start_time.strftime("%H:%M"),
        "end_time": s.end_time.strftime("%H:%M"),
        "crosses_midnight": s.crosses_midnight,
    }


def day_body(day: daystatus.Day, *, with_records: bool = True) -> dict[str, Any]:
    result: dict[str, Any] = {
        "date": day.date,
        "status": day.status,
        "shift": shift_summary(day.shift),
        "late": day.late,
        "early_leave": day.early_leave,
        "incomplete": day.incomplete,
        "open": day.open,
        "off_day_work": day.off_day_work,
        "adjusted": day.adjusted,
        "flagged": day.flagged,
        "worked_minutes": day.worked_minutes,
        "check_in_at": day.check_in_at,
        "check_out_at": day.check_out_at,
        "classification": day.classification,
        "outcome": day.outcome,
        "late_minutes": day.late_minutes,
        "early_minutes": day.early_minutes,
        "needs_explanation": list(day.needs),
        "explain_by": day.explain_by,
        "explanations": [
            {
                "id": e.pk,
                "kind": e.kind,
                "status": e.status,
                "reason": e.reason,
                "note": e.note,
                "deadline": e.deadline,
            }
            for e in day.explanations.values()
        ],
    }
    if with_records:
        effective = {r.pk for r in day.effective}
        result["records"] = [
            record_body(r, superseded=day.adjusted and r.pk not in effective) for r in day.records
        ]
    return result


def shift_body(s: Shift, default_id: Any) -> dict[str, Any]:
    return {
        "id": s.pk,
        "name": s.name,
        "start_time": s.start_time.strftime("%H:%M"),
        "end_time": s.end_time.strftime("%H:%M"),
        "crosses_midnight": s.crosses_midnight,
        "break_minutes": s.break_minutes,
        "weekdays": s.weekdays,
        "is_active": s.is_active,
        "is_default": s.pk == default_id,
    }


def assignment_body(a: ShiftAssignment) -> dict[str, Any]:
    return {
        "id": a.pk,
        "employee": employee_summary(a.employee),
        "shift": shift_summary(a.shift),
        "valid_from": a.valid_from,
        "valid_to": a.valid_to,
    }


def settings_body(s: Any) -> dict[str, Any]:
    snapshot = config.settings_snapshot(s)
    # ``late_after_minutes`` is the old name of the grace; clients may still read it.
    return {**snapshot, "late_after_minutes": snapshot["grace_minutes"]}


def geofence_body(g: BranchGeofence) -> dict[str, Any]:
    return {
        "branch": {"id": g.branch_id, "name": g.branch.name},
        "latitude": g.latitude,
        "longitude": g.longitude,
        "radius_m": g.radius_m,
    }


def correction_body(
    c: AttendanceCorrection,
    *,
    as_owner: bool = False,
    as_manager: bool = False,
    detail: bool = False,
) -> dict[str, Any]:
    result: dict[str, Any] = {
        "id": c.pk,
        "employee": employee_summary(c.employee),
        "work_date": c.work_date,
        "check_in_at": c.requested_check_in_at,
        "check_out_at": c.requested_check_out_at,
        "reason": c.reason,
        "status": c.status,
        "approval_request_id": c.approval_request_id,
        "created_at": c.created_at,
        "can_cancel": c.status == AttendanceCorrection.Status.PENDING and (as_owner or as_manager),
        "records": [],
    }
    if detail:
        result["records"] = [
            record_body(r)
            for r in AttendanceRecord.objects.filter(
                employee_id=c.employee_id, work_date=c.work_date
            ).order_by("check_in_at")
        ]
    return result


# --- helpers ------------------------------------------------------------------------------------


def _own_employee_id(request: Request) -> Any:
    employee_id = getattr(request.user, "employee_id", None)
    if employee_id is None or find_employee(employee_id) is None:
        raise ValidationFailed(
            details=[
                {
                    "field": None,
                    "code": "NO_EMPLOYEE",
                    "message": "Your account is not linked to an active employee.",
                }
            ]
        )
    return employee_id


def _own_employee(request: Request) -> Any:
    employee = find_employee(_own_employee_id(request))
    if employee is None:
        raise NotFound("Employee not found.")
    return employee


def _employee_in_scope(
    request: Request, code: str, employee_id: Any, *, leavers: bool = False
) -> Any:
    employee = None
    if employee_id:
        employee = find_employee(employee_id, include_inactive=leavers)
    in_scope_or_404(
        employee is not None and scope(request, code).contains_employee(employee),
        "Employee not found.",
    )
    return employee


def _channel(request: Request) -> str:
    """Web sessions use the cookie; the mobile app uses its own tokens."""
    return "web" if getattr(request.auth, "kind", "") == "web" else "mobile"


def _month(found: Mapping[str, str]) -> tuple[dt.date, dt.date]:
    raw = found.get("month")
    if not raw:
        today = timeutil.today()
        raw = f"{today.year:04d}-{today.month:02d}"
    return timeutil.parse_month(raw)


def _history(employee: Any, start: dt.date, end: dt.date) -> dict[str, Any]:
    through = min(end, timeutil.today())
    days = daystatus.compute([employee], start, through) if through >= start else {}
    ordered = [days[key] for key in sorted(days, key=lambda k: k[1])]
    return {
        "month": start.strftime("%Y-%m"),
        "from": start,
        "to": end,
        "employee": employee_summary(employee),
        "summary": reports.summarize(ordered),
        "days": [day_body(d) for d in ordered],
    }


def _scoped_employees(
    request: Request,
    code: str,
    found: Mapping[str, str],
    *,
    left_since: dt.date | None = None,
) -> list[Any]:
    """The employees in scope. With ``left_since`` people who left on or after that day are
    kept too, so a month's report and the Payroll inputs still cover them."""
    queryset = people_employees(
        q=found.get("q") or None,
        department_id=uuid_param(found, "department"),
        include_sub_departments=True,
        branch_id=uuid_param(found, "branch"),
        include_inactive=left_since is not None,
    ).filter(scope(request, code).employee_q())
    if left_since is not None:
        queryset = queryset.filter(Q(status="active") | Q(left_on__gte=left_since))
    rows = list(
        queryset.order_by("first_name", "last_name", "employee_code")[: MAX_REPORT_EMPLOYEES + 1]
    )
    if len(rows) > MAX_REPORT_EMPLOYEES:
        raise InvalidFilter(
            details=[
                {
                    "field": "department",
                    "code": "TOO_MANY",
                    "message": "Narrow the list with a department or branch.",
                }
            ]
        )
    return rows


class _View(DeclaredAPIView):
    module = "attendance"


class _Checkin(_View):
    feature = "attendance.checkin"


class _Corrections(_View):
    feature = "attendance.corrections"


class _Shifts(_View):
    feature = "attendance.shifts"


class _Reports(_View):
    feature = "attendance.reports"


# --- my day -------------------------------------------------------------------------------------


class MyTodayView(_Checkin):
    access = RequiresPermission(CHECKIN)

    @extend_schema(
        operation_id="attendanceMyToday",
        summary="My attendance today and what I can do now",
        responses={200: _Today, 400: error_response("VALIDATION_ERROR")},
    )
    def get(self, request: Request) -> Response:
        employee = _own_employee(request)
        today = timeutil.today()
        days = daystatus.compute([employee], today - dt.timedelta(days=1), today)
        # Work of a night shift that started yesterday belongs to yesterday's day.
        day = days.get((employee.pk, today))
        yesterday = days.get((employee.pk, today - dt.timedelta(days=1)))
        open_record = records._open_record(employee.pk)
        if open_record is not None and open_record.work_date != today and yesterday is not None:
            day = yesterday
        settings = config.get_settings()
        channel = _channel(request)
        allowed = channel == "mobile" or settings.web_checkin_enabled
        return Response(
            plain(
                {
                    "date": today,
                    "time_zone": str(timeutil.zone()),
                    "web_checkin_enabled": settings.web_checkin_enabled,
                    "can_check_in": allowed and open_record is None,
                    "can_check_out": allowed and open_record is not None,
                    "open_record": record_body(open_record) if open_record else None,
                    "day": day_body(day) if day else None,
                }
            )
        )


class _CheckView(_Checkin):
    access = RequiresPermission(CHECKIN)


class MyCheckInView(_CheckView):
    @extend_schema(
        operation_id="attendanceMyCheckIn",
        summary="Check in (a queued record is sent with recorded_at and client_id)",
        request=_CheckWrite,
        responses={
            200: _Record,
            201: _Record,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("WEB_CHECKIN_DISABLED"),
            409: error_response("ALREADY_CHECKED_IN"),
        },
    )
    def post(self, request: Request) -> Response:
        created, is_new = records.check_in(
            _own_employee_id(request),
            body(request) if request.data else {},
            user=request.user,
            channel=_channel(request),
        )
        return Response(plain(record_body(created)), status=201 if is_new else 200)


class MyCheckOutView(_CheckView):
    @extend_schema(
        operation_id="attendanceMyCheckOut",
        summary="Check out",
        request=_CheckWrite,
        responses={
            200: _Record,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("WEB_CHECKIN_DISABLED"),
            409: error_response("NOT_CHECKED_IN"),
        },
    )
    def post(self, request: Request) -> Response:
        closed, _ = records.check_out(
            _own_employee_id(request),
            body(request) if request.data else {},
            user=request.user,
            channel=_channel(request),
        )
        return Response(plain(record_body(closed)))


class MyHistoryView(_Checkin):
    access = RequiresPermission(CHECKIN)

    @extend_schema(
        operation_id="attendanceMyHistory",
        summary="My attendance for a month",
        parameters=params(("month", str, "Month as YYYY-MM (default: this month)")),
        responses={200: _History, 400: error_response("VALIDATION_ERROR")},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"month"})
        start, end = _month(found)
        employee = _own_employee(request)
        return Response(plain(_history(employee, start, end)))


# --- my corrections -----------------------------------------------------------------------------


class _MeCorrections(_Corrections):
    access = RequiresPermission(REQUEST)


def _own_correction_or_404(request: Request, correction_id: str) -> AttendanceCorrection:
    found = corrections.get_correction(correction_id)
    if found is None or found.employee_id != getattr(request.user, "employee_id", None):
        raise NotFound("Correction not found.")
    return found


class MyCorrectionsView(_MeCorrections):
    @extend_schema(
        operation_id="attendanceMyCorrectionsList",
        summary="My correction requests",
        parameters=PAGE_DOC + params(("status", str, "pending, approved, rejected or cancelled")),
        responses={200: paged("AttendanceCorrectionPage", _Correction)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"status"})
        queryset = AttendanceCorrection.objects.select_related(
            "employee", "employee__department", "employee__branch"
        ).filter(employee_id=_own_employee_id(request))
        if found.get("status"):
            queryset = queryset.filter(
                status=choice_param(found, "status", CORRECTION_STATUSES, "")
            )
        return page(request, self, queryset, lambda c: plain(correction_body(c, as_owner=True)))

    @extend_schema(
        operation_id="attendanceMyCorrectionsCreate",
        summary="Ask for a correction of one of my days (goes to approval)",
        request=_CorrectionWrite,
        responses={
            201: _Correction,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        data = dict(body(request))
        data.pop("employee_id", None)
        created = corrections.request_correction(_own_employee_id(request), data, user=request.user)
        return Response(plain(correction_body(_reload(created), as_owner=True)), status=201)


def _reload(correction: AttendanceCorrection) -> AttendanceCorrection:
    found = corrections.get_correction(correction.pk)
    if found is None:
        raise NotFound("Correction not found.")
    return found


def _correction_in_scope(request: Request, code: str, correction_id: str) -> AttendanceCorrection:
    found = corrections.get_correction(correction_id)
    if found is None or not scope(request, code).contains_employee(found.employee):
        raise NotFound("Correction not found.")
    return found


class MyCorrectionDetailView(_MeCorrections):
    @extend_schema(
        operation_id="attendanceMyCorrectionsGet",
        summary="One of my correction requests",
        responses={200: _Correction, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, correction_id: str) -> Response:
        found = _own_correction_or_404(request, correction_id)
        return Response(plain(correction_body(found, as_owner=True, detail=True)))


class MyCorrectionCancelView(_MeCorrections):
    @extend_schema(
        operation_id="attendanceMyCorrectionsCancel",
        summary="Withdraw my correction request while it is pending",
        request=None,
        responses={
            200: _Correction,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, correction_id: str) -> Response:
        found = _own_correction_or_404(request, correction_id)
        corrections.cancel(found.pk, user=request.user, as_owner=True, as_manager=False)
        return Response(plain(correction_body(_reload(found), as_owner=True)))


# --- people in scope ----------------------------------------------------------------------------


class BoardView(_Checkin):
    access = RequiresPermission(VIEW)

    @extend_schema(
        operation_id="attendanceBoard",
        summary="Who is present, late, absent or on leave on a day",
        parameters=PAGE_DOC
        + params(
            ("date", str, "Day (YYYY-MM-DD, default today)"),
            ("status", str, "Only this status"),
            ("department", str, "Department ID (with its sub-departments)"),
            ("branch", str, "Branch ID"),
            ("q", str, "Name or code"),
        ),
        responses={200: _Board, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"date", "status", "department", "branch", "q"})
        today = timeutil.today()
        day = date_param(found, "date") or today
        if day > today or (today - day).days > 366:
            raise InvalidFilter(
                details=[
                    {
                        "field": "date",
                        "code": "INVALID",
                        "message": "Use today or a day in the past year.",
                    }
                ]
            )
        status = (
            choice_param(found, "status", daystatus.STATUSES, "") if found.get("status") else ""
        )
        people = _scoped_employees(request, VIEW, found)
        days = daystatus.compute(people, day, day)
        summary = dict.fromkeys(daystatus.STATUSES, 0)
        rows: list[dict[str, Any]] = []
        for person in people:
            entry = days.get((person.pk, day))
            if entry is None:
                continue
            summary[entry.status] += 1
            if status and entry.status != status:
                continue
            rows.append(
                {
                    "employee": employee_summary(person),
                    **{
                        k: v
                        for k, v in day_body(entry, with_records=False).items()
                        if k
                        in (
                            "status",
                            "classification",
                            "outcome",
                            "shift",
                            "late",
                            "flagged",
                            "check_in_at",
                            "check_out_at",
                            "worked_minutes",
                        )
                    },
                }
            )
        response = page(request, self, rows, plain)
        response.data = {
            "date": day,
            "summary": {**summary, "total": sum(summary.values())},
            **response.data,
        }
        return response


class EmployeeHistoryView(_Checkin):
    access = RequiresPermission(VIEW)

    @extend_schema(
        operation_id="attendanceEmployeeHistory",
        summary="An employee's attendance for a month (originals and corrections)",
        parameters=params(("month", str, "Month as YYYY-MM (default: this month)")),
        responses={200: _History, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        found = query(request, {"month"})
        start, end = _month(found)
        employee = _employee_in_scope(request, VIEW, employee_id, leavers=True)
        if employee.status != "active" and (employee.left_on is None or employee.left_on < start):
            raise NotFound("Employee not found.")
        return Response(plain(_history(employee, start, end)))


class EmployeeRecordsView(_Checkin):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="attendanceEmployeeRecordCreate",
        summary="Add a record on behalf of an employee (a reason is required)",
        request=_RecordWrite,
        responses={
            201: _Record,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("SELF_RECORD"),
            404: error_response("NOT_FOUND"),
            409: error_response("RECORD_OVERLAPS"),
        },
    )
    def post(self, request: Request, employee_id: str) -> Response:
        employee = _employee_in_scope(request, MANAGE, employee_id)
        created = records.record_on_behalf(employee.pk, body(request), user=request.user)
        return Response(plain(record_body(created)), status=201)


class CorrectionListView(_Corrections):
    access = {"GET": RequiresPermission(VIEW), "POST": RequiresPermission(MANAGE)}

    @extend_schema(
        operation_id="attendanceCorrectionsList",
        summary="Correction requests of the people I may see",
        parameters=PAGE_DOC
        + params(
            ("status", str, "pending, approved, rejected or cancelled"),
            ("employee", str, "Employee ID"),
            ("department", str, "Department ID"),
            ("branch", str, "Branch ID"),
            ("from", str, "Days from (YYYY-MM-DD)"),
            ("to", str, "Days up to (YYYY-MM-DD)"),
        ),
        responses={200: paged("AttendanceCorrectionScopedPage", _Correction)},
    )
    def get(self, request: Request) -> Response:
        found = query(
            request, PAGE_PARAMS | {"status", "employee", "department", "branch", "from", "to"}
        )
        view_scope = scope(request, VIEW)
        queryset = AttendanceCorrection.objects.select_related(
            "employee", "employee__department", "employee__branch"
        ).filter(view_scope.employee_q("employee__"))
        if found.get("status"):
            queryset = queryset.filter(
                status=choice_param(found, "status", CORRECTION_STATUSES, "")
            )
        for name, lookup in (
            ("employee", "employee_id"),
            ("department", "employee__department_id"),
            ("branch", "employee__branch_id"),
        ):
            value = uuid_param(found, name)
            if value is not None:
                queryset = queryset.filter(**{lookup: value})
        if (start := date_param(found, "from")) is not None:
            queryset = queryset.filter(work_date__gte=start)
        if (end := date_param(found, "to")) is not None:
            queryset = queryset.filter(work_date__lte=end)
        manage = scope(request, MANAGE)
        return page(
            request,
            self,
            queryset,
            lambda c: plain(correction_body(c, as_manager=manage.contains_employee(c.employee))),
        )

    @extend_schema(
        operation_id="attendanceCorrectionsCreate",
        summary="Ask for a correction on behalf of an employee",
        request=_CorrectionWrite,
        responses={
            201: _Correction,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        data = body(request)
        employee = _employee_in_scope(request, MANAGE, data.get("employee_id"))
        created = corrections.request_correction(employee.pk, data, user=request.user)
        return Response(plain(correction_body(_reload(created), as_manager=True)), status=201)


class CorrectionDetailView(_Corrections):
    access = RequiresPermission(VIEW)

    @extend_schema(
        operation_id="attendanceCorrectionsGet",
        summary="A correction request of someone I may see",
        responses={200: _Correction, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, correction_id: str) -> Response:
        found = _correction_in_scope(request, VIEW, correction_id)
        return Response(
            plain(
                correction_body(
                    found,
                    as_manager=scope(request, MANAGE).contains_employee(found.employee),
                    detail=True,
                )
            )
        )


class CorrectionCancelView(_Corrections):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="attendanceCorrectionsCancel",
        summary="Withdraw someone's correction request while it is pending",
        request=None,
        responses={
            200: _Correction,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, correction_id: str) -> Response:
        found = _correction_in_scope(request, MANAGE, correction_id)
        corrections.cancel(found.pk, user=request.user, as_owner=False, as_manager=True)
        return Response(plain(correction_body(_reload(found), as_manager=True)))


# --- shifts and assignments ---------------------------------------------------------------------


def _shift_or_404(shift_id: str) -> Shift:
    found = config._find_shift(shift_id)
    if found is None:
        raise NotFound("Shift not found.")
    return found


class ShiftListView(_Shifts):
    access = RequiresPermission(SHIFT_MANAGE)

    @extend_schema(
        operation_id="attendanceShiftsList",
        summary="Shifts",
        responses={200: _Shift.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        default_id = config.get_settings().default_shift_id
        return Response(plain([shift_body(s, default_id) for s in Shift.objects.all()]))

    @extend_schema(
        operation_id="attendanceShiftsCreate",
        summary="Create a shift",
        request=_ShiftWrite,
        responses={
            201: _Shift,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        created = config.create_shift(body(request), actor=actor(request))
        return Response(
            plain(shift_body(created, config.get_settings().default_shift_id)), status=201
        )


class ShiftDetailView(_Shifts):
    access = RequiresPermission(SHIFT_MANAGE)

    @extend_schema(
        operation_id="attendanceShiftsGet",
        summary="A shift",
        responses={200: _Shift, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, shift_id: str) -> Response:
        return Response(
            plain(shift_body(_shift_or_404(shift_id), config.get_settings().default_shift_id))
        )

    @extend_schema(
        operation_id="attendanceShiftsUpdate",
        summary="Change a shift",
        request=_ShiftWrite,
        responses={200: _Shift, 404: error_response("NOT_FOUND"), 409: error_response("CONFLICT")},
    )
    def patch(self, request: Request, shift_id: str) -> Response:
        updated = config.update_shift(shift_id, body(request), actor=actor(request))
        return Response(plain(shift_body(updated, config.get_settings().default_shift_id)))

    @extend_schema(
        operation_id="attendanceShiftsDelete",
        summary="Delete a shift that was never used",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("DEPENDENCY_VIOLATION"),
        },
    )
    def delete(self, request: Request, shift_id: str) -> Response:
        config.delete_shift(shift_id, actor=actor(request))
        return Response(status=204)


class AssignmentListView(_Shifts):
    access = RequiresPermission(SHIFT_MANAGE)

    @extend_schema(
        operation_id="attendanceShiftAssignmentsList",
        summary="Shift assignments",
        parameters=PAGE_DOC
        + params(
            ("employee", str, "Employee ID"),
            ("shift", str, "Shift ID"),
            ("current", bool, "Only assignments in effect today"),
        ),
        responses={200: paged("AttendanceShiftAssignmentPage", _Assignment)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"employee", "shift", "current"})
        queryset = ShiftAssignment.objects.select_related(
            "employee", "employee__department", "employee__branch", "shift"
        )
        for name, lookup in (("employee", "employee_id"), ("shift", "shift_id")):
            value = uuid_param(found, name)
            if value is not None:
                queryset = queryset.filter(**{lookup: value})
        if found.get("current") in ("true", "1"):
            today = timeutil.today()
            queryset = queryset.filter(valid_from__lte=today).exclude(valid_to__lt=today)
        return page(request, self, queryset, lambda a: plain(assignment_body(a)))

    @extend_schema(
        operation_id="attendanceShiftAssignmentsCreate",
        summary="Give one or more employees a shift from a date",
        request=_AssignmentWrite,
        responses={
            201: _Assignment.__class__(many=True),
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        created = config.assign_shift(body(request), actor=actor(request))
        rows = ShiftAssignment.objects.select_related(
            "employee", "employee__department", "employee__branch", "shift"
        ).filter(pk__in=[a.pk for a in created])
        return Response(plain([assignment_body(a) for a in rows]), status=201)


class AssignmentDetailView(_Shifts):
    access = RequiresPermission(SHIFT_MANAGE)

    @extend_schema(
        operation_id="attendanceShiftAssignmentsEnd",
        summary="Set the last day of an assignment (null makes it open-ended)",
        request=_AssignmentEnd,
        responses={
            200: _Assignment,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, assignment_id: str) -> Response:
        updated = config.end_assignment(assignment_id, body(request), actor=actor(request))
        found = ShiftAssignment.objects.select_related(
            "employee", "employee__department", "employee__branch", "shift"
        ).get(pk=updated.pk)
        return Response(plain(assignment_body(found)))

    @extend_schema(
        operation_id="attendanceShiftAssignmentsDelete",
        summary="Remove an assignment that has not started",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("DEPENDENCY_VIOLATION"),
        },
    )
    def delete(self, request: Request, assignment_id: str) -> Response:
        config.remove_assignment(assignment_id, actor=actor(request))
        return Response(status=204)


# --- settings and geofences ---------------------------------------------------------------------


class SettingsView(_View):
    access = RequiresPermission(SETTINGS_MANAGE)

    @extend_schema(
        operation_id="attendanceSettingsGet",
        summary="Attendance settings",
        responses={200: _Settings},
    )
    def get(self, request: Request) -> Response:
        return Response(plain(settings_body(config.get_settings())))

    @extend_schema(
        operation_id="attendanceSettingsUpdate",
        summary="Change attendance settings",
        request=_SettingsWrite,
        responses={200: _Settings, 400: error_response("VALIDATION_ERROR")},
    )
    def patch(self, request: Request) -> Response:
        updated = config.update_settings(body(request), actor=actor(request))
        return Response(plain(settings_body(updated)))


class _Explanations(_View):
    feature = "attendance.explanations"


class PolicyView(_View):
    access = RequiresPermission(SETTINGS_MANAGE)

    @staticmethod
    def _body() -> dict[str, Any]:
        settings = config.get_settings()
        return {
            "company": policy.from_settings(settings).as_dict(),
            "shifts": [
                {
                    "id": shift.pk,
                    "name": shift.name,
                    "start_time": shift.start_time.strftime("%H:%M"),
                    "end_time": shift.end_time.strftime("%H:%M"),
                    "is_active": shift.is_active,
                    "overrides": shift.policy or {},
                    "rules": policy.resolve(shift, settings).as_dict(),
                }
                for shift in Shift.objects.all()
            ],
        }

    @extend_schema(
        operation_id="attendancePolicyGet",
        summary="The attendance rules: the company default and what each shift overrides",
        responses={200: _Policy},
    )
    def get(self, request: Request) -> Response:
        return Response(plain(self._body()))

    @extend_schema(
        operation_id="attendancePolicyUpdate",
        summary="Change the company default of the attendance rules",
        request=_PolicyWrite,
        responses={200: _Policy, 400: error_response("VALIDATION_ERROR")},
    )
    def put(self, request: Request) -> Response:
        config.update_settings(body(request), actor=actor(request))
        return Response(plain(self._body()))


class ShiftPolicyView(_View):
    access = RequiresPermission(SETTINGS_MANAGE)

    @extend_schema(
        operation_id="attendanceShiftPolicyGet",
        summary="The rules of one shift (what it overrides and what applies)",
        responses={200: _PolicyShift, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, shift_id: str) -> Response:
        shift = _shift_or_404(shift_id)
        return Response(plain(self._shift_body(shift)))

    @staticmethod
    def _shift_body(shift: Shift) -> dict[str, Any]:
        return {
            "id": shift.pk,
            "name": shift.name,
            "start_time": shift.start_time.strftime("%H:%M"),
            "end_time": shift.end_time.strftime("%H:%M"),
            "is_active": shift.is_active,
            "overrides": shift.policy or {},
            "rules": policy.resolve(shift, config.get_settings()).as_dict(),
        }

    @extend_schema(
        operation_id="attendanceShiftPolicyUpdate",
        summary="Set the rules a shift overrides (an empty body returns it to the company default)",
        request=_PolicyWrite,
        responses={
            200: _PolicyShift,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
        },
    )
    def put(self, request: Request, shift_id: str) -> Response:
        updated = config.set_shift_policy(shift_id, body(request), actor=actor(request))
        return Response(plain(self._shift_body(updated)))


# --- explanations -------------------------------------------------------------------------------


class MyExplanationsView(_Explanations):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="attendanceMyExplanationsList",
        summary="My explanations of late arrivals and early leaves",
        parameters=PAGE_DOC + params(("status", str, "pending, accepted, rejected or expired")),
        responses={200: paged("AttendanceExplanationPage", _Explanation)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"status"})
        # A person without an employee record has no explanations (an empty list, not an error).
        own = getattr(request.user, "employee_id", None)
        base = AttendanceExplanation.objects.select_related("employee")
        queryset = base.filter(employee_id=own) if own else base.none()
        if found.get("status"):
            queryset = queryset.filter(
                status=choice_param(found, "status", EXPLANATION_STATUSES, "")
            )
        return page(request, self, queryset, lambda e: plain(explanations.body(e)))

    @extend_schema(
        operation_id="attendanceMyExplanationsCreate",
        summary="Explain a very late arrival or an early leave (goes to approval)",
        request=_ExplanationWrite,
        responses={
            201: _Explanation,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        created = explanations.create(_own_employee_id(request), body(request), user=request.user)
        return Response(plain(explanations.body(created)), status=201)


class ExplanationListView(_Explanations):
    access = RequiresPermission(VIEW)

    @extend_schema(
        operation_id="attendanceExplanationsList",
        summary="Explanations of the people I may see",
        parameters=PAGE_DOC
        + params(
            ("status", str, "pending, accepted, rejected or expired"),
            ("employee", str, "Employee ID"),
            ("department", str, "Department ID"),
            ("branch", str, "Branch ID"),
            ("from", str, "Days from (YYYY-MM-DD)"),
            ("to", str, "Days up to (YYYY-MM-DD)"),
        ),
        responses={200: paged("AttendanceExplanationScopedPage", _Explanation)},
    )
    def get(self, request: Request) -> Response:
        found = query(
            request, PAGE_PARAMS | {"status", "employee", "department", "branch", "from", "to"}
        )
        queryset = AttendanceExplanation.objects.select_related(
            "employee", "employee__department", "employee__branch"
        ).filter(scope(request, VIEW).employee_q("employee__"))
        if found.get("status"):
            queryset = queryset.filter(
                status=choice_param(found, "status", EXPLANATION_STATUSES, "")
            )
        for name, lookup in (
            ("employee", "employee_id"),
            ("department", "employee__department_id"),
            ("branch", "employee__branch_id"),
        ):
            value = uuid_param(found, name)
            if value is not None:
                queryset = queryset.filter(**{lookup: value})
        if (start := date_param(found, "from")) is not None:
            queryset = queryset.filter(work_date__gte=start)
        if (end := date_param(found, "to")) is not None:
            queryset = queryset.filter(work_date__lte=end)
        return page(
            request, self, queryset, lambda e: plain(explanations.body(e, with_employee=True))
        )


class GeofenceListView(_Checkin):
    access = RequiresPermission(SETTINGS_MANAGE)

    @extend_schema(
        operation_id="attendanceGeofencesList",
        summary="Check-in areas of branches",
        responses={200: _Geofence.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        rows = BranchGeofence.objects.select_related("branch").order_by("branch__name")
        return Response(plain([geofence_body(g) for g in rows]))


class GeofenceDetailView(_Checkin):
    access = RequiresPermission(SETTINGS_MANAGE)

    @extend_schema(
        operation_id="attendanceGeofenceSet",
        summary="Set the check-in area of a branch (records outside it are flagged, not blocked)",
        request=_GeofenceWrite,
        responses={
            200: _Geofence,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
        },
    )
    def put(self, request: Request, branch_id: str) -> Response:
        fence = config.set_geofence(branch_id, body(request), actor=actor(request))
        fence = BranchGeofence.objects.select_related("branch").get(pk=fence.pk)
        return Response(plain(geofence_body(fence)))

    @extend_schema(
        operation_id="attendanceGeofenceRemove",
        summary="Remove the check-in area of a branch",
        responses={204: None, 404: error_response("NOT_FOUND")},
    )
    def delete(self, request: Request, branch_id: str) -> Response:
        config.remove_geofence(branch_id, actor=actor(request))
        return Response(status=204)


# --- reports ------------------------------------------------------------------------------------

_REPORT_PARAMS = params(
    ("month", str, "Month as YYYY-MM (default: this month)"),
    ("group", str, "employee (default), department or branch"),
    ("department", str, "Department ID (with its sub-departments)"),
    ("branch", str, "Branch ID"),
    ("employee", str, "Employee ID"),
)


def _report(request: Request) -> dict[str, Any]:
    found = query(request, {"month", "group", "department", "branch", "employee"})
    start, end = _month(found)
    group = choice_param(found, "group", reports.GROUPS, "employee")
    people = _scoped_employees(request, REPORT_VIEW, found, left_since=start)
    only = uuid_param(found, "employee")
    if only is not None:
        people = [p for p in people if p.pk == only]
    return reports.monthly(people, start, end, group)


class MonthlyReportView(_Reports):
    access = RequiresPermission(REPORT_VIEW)

    @extend_schema(
        operation_id="attendanceReportMonthly",
        summary="Attendance of a month per employee, department or branch",
        parameters=_REPORT_PARAMS,
        responses={200: _Report, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        return Response(plain(_report(request)))


class MonthlyReportExportView(_Reports):
    access = RequiresPermission(REPORT_VIEW)

    @extend_schema(
        operation_id="attendanceReportMonthlyExport",
        summary="The same report as a CSV file",
        parameters=_REPORT_PARAMS,
        responses={(200, "text/csv"): OpenApiTypes.STR, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> HttpResponse:
        report = _report(request)
        response = HttpResponse(reports.to_csv(report), content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = (
            f'attachment; filename="attendance-{report["month"]}-{report["group"]}.csv"'
        )
        response["X-Content-Type-Options"] = "nosniff"
        return response


class InputsView(_Reports):
    access = RequiresPermission(REPORT_VIEW)

    @extend_schema(
        operation_id="attendanceInputs",
        summary="Days present, absent, late and on leave per employee for a month",
        parameters=params(
            ("month", str, "Month as YYYY-MM (default: this month)"),
            ("department", str, "Department ID (with its sub-departments)"),
            ("branch", str, "Branch ID"),
        ),
        responses={200: _Inputs, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"month", "department", "branch"})
        start, end = _month(found)
        people = _scoped_employees(request, REPORT_VIEW, found, left_since=start)
        return Response(plain(reports.inputs(people, start, end)))
