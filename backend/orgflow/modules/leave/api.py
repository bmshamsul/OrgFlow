"""HTTP API for leave.

Own-leave routes (``/leave/me/...``) need ``leave.application.apply`` and always act on the
caller's own employee record. The other routes work on any employee in the caller's scope for the
route's permission; an employee outside the scope is reported as not found (authorization-model.md
4 rule 6).
"""

import datetime as dt
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Any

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
    bool_param,
    choice_param,
    date_param,
    page,
    paged,
    params,
    plain,
    query,
    uuid_param,
)
from orgflow.common.errors import FeatureDisabled, InvalidFilter, NotFound, ValidationFailed
from orgflow.common.schema import error_response
from orgflow.common.shapes import file_brief
from orgflow.modules.accounts.interface import actor, in_scope_or_404, resolve, scope
from orgflow.modules.approvals.interface import asked_request_ids, notice_request_ids
from orgflow.modules.files.interface import links_of_many
from orgflow.modules.leave import pdfdocs, reports, selectors, services
from orgflow.modules.leave.models import Holiday, LeaveApplication, LeaveType
from orgflow.modules.modules.interface import (
    AUTHENTICATED,
    DeclaredAPIView,
    RequiresPermission,
    current,
)
from orgflow.modules.people.interface import employee as find_employee
from orgflow.modules.people.interface import reports_of

APPLY = "leave.application.apply"
VIEW = "leave.application.view"
MANAGE = "leave.application.manage"
BALANCE_VIEW = "leave.balance.view"
BALANCE_ADJUST = "leave.balance.adjust"
TYPE_MANAGE = "leave.type.manage"
REPORT_VIEW = "leave.report.view"
VIEW_DETAIL = "leave.application.view_detail"
STATUSES = [c for c, _ in LeaveApplication.Status.choices]
MAX_CALENDAR_DAYS = 93

_Obj = serializers.DictField()
_Type = inline_serializer(
    "LeaveType",
    {
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "code": serializers.CharField(),
        "paid": serializers.BooleanField(),
        "annual_days": serializers.DecimalField(max_digits=6, decimal_places=2),
        "carry_forward_max": serializers.DecimalField(max_digits=6, decimal_places=2),
        "allows_half_day": serializers.BooleanField(),
        "allow_negative": serializers.BooleanField(),
        "requires_attachment": serializers.BooleanField(),
        "color": serializers.IntegerField(),
        "is_active": serializers.BooleanField(),
    },
)
_TypeWrite = inline_serializer(
    "LeaveTypeWrite",
    {
        "name": serializers.CharField(required=False),
        "code": serializers.CharField(required=False),
        "paid": serializers.BooleanField(required=False),
        "annual_days": serializers.DecimalField(max_digits=6, decimal_places=2, required=False),
        "carry_forward_max": serializers.DecimalField(
            max_digits=6, decimal_places=2, required=False
        ),
        "allows_half_day": serializers.BooleanField(required=False),
        "allow_negative": serializers.BooleanField(required=False),
        "requires_attachment": serializers.BooleanField(required=False),
        "color": serializers.IntegerField(required=False),
        "is_active": serializers.BooleanField(required=False),
    },
)
_Holiday = inline_serializer(
    "Holiday",
    {
        "id": serializers.UUIDField(),
        "date": serializers.DateField(),
        "name": serializers.CharField(),
    },
)
_HolidayWrite = inline_serializer(
    "HolidayWrite",
    {"date": serializers.DateField(required=False), "name": serializers.CharField(required=False)},
)
_Application = inline_serializer(
    "LeaveApplication",
    {
        "id": serializers.UUIDField(),
        "employee": _Obj,
        "leave_type": _Obj,
        "start_date": serializers.DateField(),
        "end_date": serializers.DateField(),
        "half_day": serializers.BooleanField(),
        "days": serializers.DecimalField(max_digits=6, decimal_places=2),
        "reason": serializers.CharField(),
        "status": serializers.ChoiceField(choices=STATUSES),
        "attachments": serializers.ListField(child=serializers.DictField()),
        "approval_request_id": serializers.UUIDField(allow_null=True),
        "is_notice": serializers.BooleanField(),
        "resubmission_of": serializers.UUIDField(allow_null=True),
        "created_at": serializers.DateTimeField(),
        "can_cancel": serializers.BooleanField(),
        "can_resubmit": serializers.BooleanField(),
    },
)
_ApplicationWrite = inline_serializer(
    "LeaveApplicationWrite",
    {
        "employee_id": serializers.UUIDField(required=False),
        "leave_type_id": serializers.UUIDField(),
        "start_date": serializers.DateField(),
        "end_date": serializers.DateField(),
        "half_day": serializers.BooleanField(required=False),
        "reason": serializers.CharField(required=False),
        "attachment_file_id": serializers.UUIDField(required=False, allow_null=True),
    },
)
_Preview = inline_serializer(
    "LeavePreview",
    {
        "days": serializers.DecimalField(max_digits=6, decimal_places=2),
        "years": serializers.ListField(child=serializers.DictField()),
        "ok": serializers.BooleanField(),
        "problems": serializers.ListField(child=serializers.DictField()),
        "notice_only": serializers.BooleanField(),
    },
)
_Balance = inline_serializer(
    "LeaveBalance",
    {
        "leave_type": _Obj,
        "year": serializers.IntegerField(),
        "entitlement": serializers.DecimalField(max_digits=7, decimal_places=2),
        "carried": serializers.DecimalField(max_digits=7, decimal_places=2),
        "used": serializers.DecimalField(max_digits=7, decimal_places=2),
        "adjusted": serializers.DecimalField(max_digits=7, decimal_places=2),
        "available": serializers.DecimalField(max_digits=7, decimal_places=2),
    },
)
_Entry = inline_serializer(
    "LeaveLedgerEntry",
    {
        "id": serializers.UUIDField(),
        "leave_type": _Obj,
        "year": serializers.IntegerField(),
        "delta": serializers.DecimalField(max_digits=7, decimal_places=2),
        "reason": serializers.CharField(),
        "ref": serializers.CharField(),
        "note": serializers.CharField(),
        "created_at": serializers.DateTimeField(),
    },
)
_AdjustWrite = inline_serializer(
    "LeaveAdjustmentWrite",
    {
        "leave_type_id": serializers.UUIDField(),
        "year": serializers.IntegerField(),
        "days": serializers.DecimalField(max_digits=7, decimal_places=2),
        "note": serializers.CharField(),
    },
)
_CalendarItem = inline_serializer(
    "LeaveCalendarItem",
    {
        "application_id": serializers.UUIDField(),
        "employee": _Obj,
        "leave_type": _Obj,
        "start_date": serializers.DateField(),
        "end_date": serializers.DateField(),
        "half_day": serializers.BooleanField(),
        "days": serializers.DecimalField(max_digits=6, decimal_places=2),
        "status": serializers.CharField(),
    },
)
_Report = inline_serializer(
    "LeaveReport",
    {
        "from": serializers.DateField(),
        "to": serializers.DateField(),
        "status": serializers.CharField(),
        "rows": serializers.ListField(child=serializers.DictField()),
        "total_days": serializers.DecimalField(max_digits=8, decimal_places=2),
    },
)
_Empty = inline_serializer("LeaveEmpty", {})


# --- bodies -------------------------------------------------------------------------------------


def type_body(t: LeaveType) -> dict[str, Any]:
    return {name: getattr(t, name) for name in ("id", *services.TYPE_FIELDS)}


def holiday_body(h: Holiday) -> dict[str, Any]:
    return {"id": h.pk, "date": h.date, "name": h.name}


def _type_summary(t: LeaveType) -> dict[str, Any]:
    return {"id": t.pk, "name": t.name, "code": t.code, "color": t.color, "paid": t.paid}


def _employee_summary(e: Any) -> dict[str, Any]:
    return {
        "id": e.pk,
        "employee_code": e.employee_code,
        "full_name": e.full_name,
        "department": {"id": e.department.pk, "name": e.department.name} if e.department else None,
        "branch": {"id": e.branch.pk, "name": e.branch.name} if e.branch else None,
    }


@dataclass(frozen=True)
class BodyContext:
    """What serializing a page of applications needs, loaded once for the whole page."""

    today: dt.date
    files: Mapping[str, list[Any]]
    resubmitted: frozenset[Any]
    notices: frozenset[Any] = frozenset()
    # The applications whose reason and documents the reader may see; ``None`` shows all (the
    # person's own, or a caller with no reader).
    detail: frozenset[Any] | None = None


def _detail_ids(viewer: Any, rows: list[LeaveApplication]) -> frozenset[Any]:
    """One lookup for a page: whose reason and documents ``viewer`` may read (F4)."""
    mine = getattr(viewer, "employee_id", None)
    reports = frozenset(reports_of(mine)) if mine else frozenset()
    asked = asked_request_ids(viewer, [r.approval_request_id for r in rows])
    full = resolve(viewer, VIEW_DETAIL)
    return frozenset(
        r.pk
        for r in rows
        if r.employee_id == mine
        or r.created_by_id == viewer.pk
        or r.employee_id in reports
        or r.approval_request_id in asked
        or full.contains_employee(r.employee)
    )


def body_context(rows: Iterable[LeaveApplication], viewer: Any = None) -> BodyContext:
    rows = list(rows)
    ids = [r.pk for r in rows]
    again = frozenset(
        LeaveApplication.objects.filter(resubmission_of_id__in=ids).values_list(
            "resubmission_of_id", flat=True
        )
    )
    notices = notice_request_ids(r.approval_request_id for r in rows)
    detail = None if viewer is None else _detail_ids(viewer, rows)
    return BodyContext(
        services.today(), links_of_many(services.SUBJECT, ids), again, notices, detail
    )


def application_body(
    a: LeaveApplication,
    *,
    as_owner: bool = False,
    as_manager: bool = False,
    ctx: BodyContext | None = None,
    viewer: Any = None,
) -> dict[str, Any]:
    ctx = ctx or body_context([a], viewer)
    shown = ctx.detail is None or a.pk in ctx.detail
    return {
        "id": a.pk,
        "employee": _employee_summary(a.employee),
        "leave_type": _type_summary(a.leave_type),
        "start_date": a.start_date,
        "end_date": a.end_date,
        "half_day": a.half_day,
        "days": a.days,
        "reason": a.reason if shown else "",
        "status": a.status,
        "attachments": [file_brief(f) for f in ctx.files.get(str(a.pk), [])] if shown else [],
        "approval_request_id": a.approval_request_id,
        "is_notice": a.approval_request_id in ctx.notices,
        "resubmission_of": a.resubmission_of_id,
        "created_at": a.created_at,
        "can_cancel": services.cancel_rule(
            a, as_owner=as_owner, as_manager=as_manager, on=ctx.today
        ),
        "can_resubmit": as_owner
        and a.status == LeaveApplication.Status.REJECTED
        and a.pk not in ctx.resubmitted,
    }


def _application_page(
    request: Request,
    view: Any,
    queryset: Any,
    *,
    as_owner: bool = False,
    manage: Any = None,
) -> Response:
    """A page of applications with the shared lookups loaded once (no query per row)."""
    holder: dict[str, BodyContext] = {}

    def prepare(rows: list[LeaveApplication]) -> None:
        holder["ctx"] = body_context(rows, None if as_owner else request.user)

    def serialize(a: LeaveApplication) -> dict[str, Any]:
        body: dict[str, Any] = plain(
            application_body(
                a,
                as_owner=as_owner,
                as_manager=manage is not None and manage.contains_employee(a.employee),
                ctx=holder["ctx"],
            )
        )
        return body

    return page(request, view, queryset, serialize, prepare)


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


def _employee_in_scope(
    request: Request, code: str, employee_id: Any, *, include_inactive: bool = False
) -> Any:
    employee = None
    if employee_id:
        employee = find_employee(employee_id, include_inactive=include_inactive)
    in_scope_or_404(
        employee is not None and scope(request, code).contains_employee(employee),
        "Employee not found.",
    )
    return employee


def _year(params_: Mapping[str, str]) -> int:
    raw = params_.get("year", "")
    if not raw:
        return services.today().year
    if not raw.isdigit() or not 2000 <= int(raw) <= 2100:
        raise InvalidFilter(
            details=[{"field": "year", "code": "INVALID", "message": "Use a year such as 2027."}]
        )
    return int(raw)


def balance_body(b: services.Balance) -> dict[str, Any]:
    return {
        "leave_type": _type_summary(b.leave_type),
        "year": b.year,
        "entitlement": b.entitlement,
        "carried": b.carried,
        "used": b.used,
        "adjusted": b.adjusted,
        "available": b.available,
    }


def _application_or_404(application_id: str) -> LeaveApplication:
    found = services.get_application(application_id)
    if found is None:
        raise NotFound("Leave application not found.")
    return found


class _View(DeclaredAPIView):
    module = "leave"


# --- leave types and holidays -------------------------------------------------------------------


class _TypesView(_View):
    feature = "leave.types"


# Leave types and holidays are read by every part of Leave that needs them (applying, balances),
# so reading is open while any of those features is on. Changing them needs ``leave.types``: the
# services enforce that (the gate cannot depend on the method).
_READ_FEATURES = ("leave.types", "leave.applications", "leave.balances")


def _require_a_leave_feature() -> None:
    state = current().state
    if not any(state.is_feature_enabled(f) for f in _READ_FEATURES):
        raise FeatureDisabled()


class _TypesReadView(_View):
    feature = None


class LeaveTypeListView(_TypesReadView):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(TYPE_MANAGE)}

    @extend_schema(
        operation_id="leaveTypesList",
        summary="Leave types (inactive ones only for managers)",
        parameters=params(("include_inactive", bool, "Include inactive types (managers only)")),
        responses={200: _Type.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        _require_a_leave_feature()
        found = query(request, {"include_inactive"})
        include = bool_param(found, "include_inactive") and not scope(request, TYPE_MANAGE).empty
        return Response(
            plain([type_body(t) for t in selectors.leave_types(include_inactive=include)])
        )

    @extend_schema(
        operation_id="leaveTypesCreate",
        summary="Create a leave type",
        request=_TypeWrite,
        responses={
            201: _Type,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        created = services.create_type(body(request), actor=actor(request))
        return Response(plain(type_body(created)), status=201)


class LeaveTypeDetailView(_TypesReadView):
    access = {
        "GET": AUTHENTICATED,
        "PATCH": RequiresPermission(TYPE_MANAGE),
        "DELETE": RequiresPermission(TYPE_MANAGE),
    }

    @extend_schema(
        operation_id="leaveTypesGet",
        summary="A leave type",
        responses={200: _Type, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, type_id: str) -> Response:
        _require_a_leave_feature()
        found = selectors.leave_types(include_inactive=not scope(request, TYPE_MANAGE).empty)
        try:
            leave_type = found.filter(pk=type_id).first()
        except Exception:
            leave_type = None
        if leave_type is None:
            raise NotFound("Leave type not found.")
        return Response(plain(type_body(leave_type)))

    @extend_schema(
        operation_id="leaveTypesUpdate",
        summary="Update a leave type",
        request=_TypeWrite,
        responses={200: _Type, 404: error_response("NOT_FOUND"), 409: error_response("CONFLICT")},
    )
    def patch(self, request: Request, type_id: str) -> Response:
        return Response(
            type_body(services.update_type(type_id, body(request), actor=actor(request)))
        )

    @extend_schema(
        operation_id="leaveTypesDelete",
        summary="Delete a leave type that was never used",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("DEPENDENCY_VIOLATION"),
        },
    )
    def delete(self, request: Request, type_id: str) -> Response:
        services.delete_type(type_id, actor=actor(request))
        return Response(status=204)


class HolidayListView(_TypesReadView):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(TYPE_MANAGE)}

    @extend_schema(
        operation_id="holidaysList",
        summary="Holidays (all, or one year)",
        parameters=params(("year", int, "Only this year")),
        responses={200: _Holiday.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        _require_a_leave_feature()
        found = query(request, {"year"})
        year = _year(found) if found.get("year") else None
        return Response([holiday_body(h) for h in selectors.holidays(year)])

    @extend_schema(
        operation_id="holidaysCreate",
        summary="Add a holiday",
        request=_HolidayWrite,
        responses={
            201: _Holiday,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        return Response(
            holiday_body(services.create_holiday(body(request), actor=actor(request))), status=201
        )


class HolidayDetailView(_TypesView):
    access = RequiresPermission(TYPE_MANAGE)

    @extend_schema(
        operation_id="holidaysUpdate",
        summary="Change a holiday",
        request=_HolidayWrite,
        responses={
            200: _Holiday,
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, holiday_id: str) -> Response:
        return Response(
            holiday_body(services.update_holiday(holiday_id, body(request), actor=actor(request)))
        )

    @extend_schema(
        operation_id="holidaysDelete",
        summary="Remove a holiday",
        responses={204: None, 404: error_response("NOT_FOUND")},
    )
    def delete(self, request: Request, holiday_id: str) -> Response:
        services.delete_holiday(holiday_id, actor=actor(request))
        return Response(status=204)


# --- my leave -----------------------------------------------------------------------------------


class _MeBalances(_View):
    feature = "leave.balances"
    access = RequiresPermission(APPLY)


class MyBalancesView(_MeBalances):
    @extend_schema(
        operation_id="leaveMyBalances",
        summary="My leave balances for a year",
        parameters=params(("year", int, "Leave year (default: this year)")),
        responses={200: _Balance.__class__(many=True), 400: error_response("VALIDATION_ERROR")},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"year"})
        rows = services.balances_for(_own_employee_id(request), _year(found))
        return Response(plain([balance_body(b) for b in rows]))


class _MeApplications(_View):
    feature = "leave.applications"
    access = RequiresPermission(APPLY)


class MyApplicationsView(_MeApplications):
    access = RequiresPermission(APPLY)

    @extend_schema(
        operation_id="leaveMyApplicationsList",
        summary="My leave applications",
        parameters=PAGE_DOC + params(("status", str, "pending, approved, rejected or cancelled")),
        responses={200: paged("LeaveApplicationPage", _Application)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"status"})
        queryset = selectors.applications().filter(employee_id=_own_employee_id(request))
        if found.get("status"):
            queryset = queryset.filter(status=choice_param(found, "status", STATUSES, ""))
        return _application_page(request, self, queryset, as_owner=True)

    @extend_schema(
        operation_id="leaveMyApplicationsCreate",
        summary="Apply for leave",
        request=_ApplicationWrite,
        responses={201: _Application, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        data = dict(body(request))
        data.pop("employee_id", None)
        application = services.apply(_own_employee_id(request), data, user=request.user)
        return Response(plain(application_body(_reload(application), as_owner=True)), status=201)


def _reload(application: LeaveApplication) -> LeaveApplication:
    found = services.get_application(application.pk)
    if found is None:
        raise NotFound("Leave application not found.")
    return found


class MyPreviewView(_MeApplications):
    @extend_schema(
        operation_id="leaveMyPreview",
        summary="Count the days of an application and show the balance left",
        request=_ApplicationWrite,
        responses={200: _Preview, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        return Response(plain(services.preview(_own_employee_id(request), body(request))))


def _own_application_or_404(request: Request, application_id: str) -> LeaveApplication:
    found = _application_or_404(application_id)
    in_scope_or_404(found.employee_id == getattr(request.user, "employee_id", None))
    return found


class MyApplicationDetailView(_MeApplications):
    @extend_schema(
        operation_id="leaveMyApplicationsGet",
        summary="One of my leave applications",
        responses={200: _Application, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, application_id: str) -> Response:
        return Response(
            plain(application_body(_own_application_or_404(request, application_id), as_owner=True))
        )


class MyApplicationCancelView(_MeApplications):
    @extend_schema(
        operation_id="leaveMyApplicationsCancel",
        summary="Cancel my application (pending, or approved before it starts)",
        request=None,
        responses={
            200: _Application,
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, application_id: str) -> Response:
        found = _own_application_or_404(request, application_id)
        services.cancel(found.pk, user=request.user, as_owner=True, as_manager=False)
        return Response(plain(application_body(_reload(found), as_owner=True)))


class MyApplicationResubmitView(_MeApplications):
    @extend_schema(
        operation_id="leaveMyApplicationsResubmit",
        summary="Apply again after a rejection (a new application linked to the old one)",
        request=_ApplicationWrite,
        responses={
            201: _Application,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, application_id: str) -> Response:
        found = _own_application_or_404(request, application_id)
        data = dict(body(request)) if request.data else {}
        data.pop("employee_id", None)
        created = services.resubmit(found.pk, data, user=request.user)
        return Response(plain(application_body(_reload(created), as_owner=True)), status=201)


# --- applications in scope ----------------------------------------------------------------------


class _ScopedApplications(_View):
    feature = "leave.applications"


class ApplicationListView(_ScopedApplications):
    access = {"GET": RequiresPermission(VIEW), "POST": RequiresPermission(MANAGE)}

    @extend_schema(
        operation_id="leaveApplicationsList",
        summary="Leave applications of the people I may see",
        parameters=PAGE_DOC
        + params(
            ("status", str, "pending, approved, rejected or cancelled"),
            ("employee", str, "Employee ID"),
            ("department", str, "Department ID"),
            ("branch", str, "Branch ID"),
            ("leave_type", str, "Leave type ID"),
            ("from", str, "Overlapping from this date (YYYY-MM-DD)"),
            ("to", str, "Overlapping up to this date (YYYY-MM-DD)"),
        ),
        responses={200: paged("LeaveApplicationScopedPage", _Application)},
    )
    def get(self, request: Request) -> Response:
        found = query(
            request,
            PAGE_PARAMS
            | {"status", "employee", "department", "branch", "leave_type", "from", "to"},
        )
        queryset = selectors.scoped(selectors.applications(), scope(request, VIEW))
        if found.get("status"):
            queryset = queryset.filter(status=choice_param(found, "status", STATUSES, ""))
        for name, lookup in (
            ("employee", "employee_id"),
            ("department", "employee__department_id"),
            ("branch", "employee__branch_id"),
            ("leave_type", "leave_type_id"),
        ):
            value = uuid_param(found, name)
            if value is not None:
                queryset = queryset.filter(**{lookup: value})
        queryset = selectors.overlapping(
            queryset, date_param(found, "from"), date_param(found, "to")
        )
        return _application_page(request, self, queryset, manage=scope(request, MANAGE))

    @extend_schema(
        operation_id="leaveApplicationsCreate",
        summary="Apply for leave on behalf of an employee",
        request=_ApplicationWrite,
        responses={
            201: _Application,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
        },
    )
    def post(self, request: Request) -> Response:
        data = body(request)
        employee = _employee_in_scope(request, MANAGE, data.get("employee_id"))
        application = services.apply(employee.pk, data, user=request.user)
        return Response(
            plain(application_body(_reload(application), as_manager=True, viewer=request.user)),
            status=201,
        )


class ApplicationPreviewView(_ScopedApplications):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="leaveApplicationsPreview",
        summary="Preview an application on behalf of an employee",
        request=_ApplicationWrite,
        responses={200: _Preview, 404: error_response("NOT_FOUND")},
    )
    def post(self, request: Request) -> Response:
        data = body(request)
        employee = _employee_in_scope(request, MANAGE, data.get("employee_id"))
        return Response(plain(services.preview(employee.pk, data)))


class ApplicationDetailView(_ScopedApplications):
    access = RequiresPermission(VIEW)

    @extend_schema(
        operation_id="leaveApplicationsGet",
        summary="A leave application of someone I may see",
        responses={200: _Application, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, application_id: str) -> Response:
        found = _application_or_404(application_id)
        in_scope_or_404(scope(request, VIEW).contains_employee(found.employee))
        return Response(
            plain(
                application_body(
                    found,
                    as_manager=scope(request, MANAGE).contains_employee(found.employee),
                    viewer=request.user,
                )
            )
        )


class ApplicationCancelView(_ScopedApplications):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="leaveApplicationsCancel",
        summary="Cancel someone's application (pending, or approved until it ends)",
        request=None,
        responses={
            200: _Application,
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, application_id: str) -> Response:
        found = _application_or_404(application_id)
        in_scope_or_404(scope(request, MANAGE).contains_employee(found.employee))
        services.cancel(found.pk, user=request.user, as_owner=False, as_manager=True)
        return Response(
            plain(application_body(_reload(found), as_manager=True, viewer=request.user))
        )


class CalendarView(_ScopedApplications):
    access = RequiresPermission(VIEW)

    @extend_schema(
        operation_id="leaveCalendar",
        summary="Who is on leave (approved or pending) in a date range",
        parameters=params(
            ("from", str, "First day (YYYY-MM-DD)"),
            ("to", str, "Last day (YYYY-MM-DD), at most 93 days after from"),
            ("department", str, "Department ID"),
            ("branch", str, "Branch ID"),
        ),
        responses={200: _CalendarItem.__class__(many=True), 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"from", "to", "department", "branch"})
        start, end = date_param(found, "from"), date_param(found, "to")
        if start is None or end is None or end < start or (end - start).days >= MAX_CALENDAR_DAYS:
            raise InvalidFilter(
                details=[
                    {
                        "field": "from",
                        "code": "INVALID",
                        "message": f"Give from and to, at most {MAX_CALENDAR_DAYS} days apart.",
                    }
                ]
            )
        queryset = selectors.scoped(selectors.applications(), scope(request, VIEW)).filter(
            status__in=["pending", "approved"]
        )
        queryset = selectors.overlapping(queryset, start, end)
        for name, lookup in (
            ("department", "employee__department_id"),
            ("branch", "employee__branch_id"),
        ):
            value = uuid_param(found, name)
            if value is not None:
                queryset = queryset.filter(**{lookup: value})
        rows = queryset.order_by("start_date", "employee__first_name", "id")[:500]
        return Response(
            plain(
                [
                    {
                        "application_id": a.pk,
                        "employee": {"id": a.employee_id, "full_name": a.employee.full_name},
                        "leave_type": _type_summary(a.leave_type),
                        "start_date": a.start_date,
                        "end_date": a.end_date,
                        "half_day": a.half_day,
                        "days": a.days,
                        "status": a.status,
                    }
                    for a in rows
                ]
            )
        )


# --- balances of employees ----------------------------------------------------------------------


class _BalanceView(_View):
    feature = "leave.balances"


class EmployeeBalancesView(_BalanceView):
    access = RequiresPermission(BALANCE_VIEW)

    @extend_schema(
        operation_id="leaveEmployeeBalances",
        summary="An employee's leave balances for a year",
        parameters=params(("year", int, "Leave year (default: this year)")),
        responses={200: _Balance.__class__(many=True), 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        employee = _employee_in_scope(request, BALANCE_VIEW, employee_id)
        found = query(request, {"year"})
        return Response(
            plain([balance_body(b) for b in services.balances_for(employee.pk, _year(found))])
        )


class EmployeeLedgerView(_BalanceView):
    access = RequiresPermission(BALANCE_VIEW)

    @extend_schema(
        operation_id="leaveEmployeeLedger",
        summary="The ledger behind an employee's balance",
        parameters=PAGE_DOC
        + params(
            ("year", int, "Leave year (default: this year)"), ("leave_type", str, "Leave type ID")
        ),
        responses={200: paged("LeaveLedgerPage", _Entry), 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        employee = _employee_in_scope(request, BALANCE_VIEW, employee_id, include_inactive=True)
        found = query(request, PAGE_PARAMS | {"year", "leave_type"})
        queryset = services.ledger_entries(
            employee.pk, _year(found), uuid_param(found, "leave_type")
        )
        return page(
            request,
            self,
            queryset,
            lambda e: plain(
                {
                    "id": e.pk,
                    "leave_type": _type_summary(e.leave_type),
                    "year": e.year,
                    "delta": e.delta,
                    "reason": e.reason,
                    "ref": e.ref,
                    "note": e.note,
                    "created_at": e.created_at,
                }
            ),
        )


class EmployeeAdjustmentView(_BalanceView):
    access = RequiresPermission(BALANCE_ADJUST)

    @extend_schema(
        operation_id="leaveEmployeeAdjust",
        summary="Adjust an employee's balance by hand (a reason is required)",
        request=_AdjustWrite,
        responses={
            201: _Entry,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
        },
    )
    def post(self, request: Request, employee_id: str) -> Response:
        employee = _employee_in_scope(request, BALANCE_ADJUST, employee_id)
        data = body(request)
        year = data.get("year")
        entry = services.adjust_balance(
            employee.pk,
            data.get("leave_type_id"),
            year if isinstance(year, int) and not isinstance(year, bool) else 0,
            data.get("days"),
            data.get("note"),
            actor=actor(request),
        )
        return Response(
            plain(
                {
                    "id": entry.pk,
                    "leave_type": _type_summary(entry.leave_type),
                    "year": entry.year,
                    "delta": entry.delta,
                    "reason": entry.reason,
                    "ref": entry.ref,
                    "note": entry.note,
                    "created_at": entry.created_at,
                }
            ),
            status=201,
        )


# --- reports ------------------------------------------------------------------------------------

_REPORT_PARAMS = params(
    ("from", str, "First day (YYYY-MM-DD)"),
    ("to", str, "Last day (YYYY-MM-DD)"),
    ("status", str, "approved (default), pending or all"),
    ("department", str, "Department ID"),
    ("leave_type", str, "Leave type ID"),
)


def _report(request: Request) -> dict[str, Any]:
    found = query(request, {"from", "to", "status", "department", "leave_type"})
    today = services.today()
    start = date_param(found, "from") or dt.date(today.year, 1, 1)
    end = date_param(found, "to") or dt.date(today.year, 12, 31)
    if end < start or (end - start).days > 731:
        raise InvalidFilter(
            details=[
                {"field": "to", "code": "INVALID", "message": "Use a period of up to two years."}
            ]
        )
    status = choice_param(found, "status", ["approved", "pending", "all"], "approved")
    queryset = selectors.scoped(selectors.applications(), scope(request, REPORT_VIEW))
    for name, lookup in (
        ("department", "employee__department_id"),
        ("leave_type", "leave_type_id"),
    ):
        value = uuid_param(found, name)
        if value is not None:
            queryset = queryset.filter(**{lookup: value})
    return reports.summary(queryset, start, end, status)


class _ReportView(_View):
    feature = "leave.reports"
    access = RequiresPermission(REPORT_VIEW)


class ReportSummaryView(_ReportView):
    @extend_schema(
        operation_id="leaveReportSummary",
        summary="Days of leave per department and type in a period",
        parameters=_REPORT_PARAMS,
        responses={200: _Report, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        return Response(plain(_report(request)))


class ReportExportView(_ReportView):
    @extend_schema(
        operation_id="leaveReportExport",
        summary="The same report as a CSV file",
        parameters=_REPORT_PARAMS,
        responses={(200, "text/csv"): OpenApiTypes.STR, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> HttpResponse:
        report = _report(request)
        response = HttpResponse(reports.to_csv(report), content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = (
            f'attachment; filename="leave-report-{report["from"]}-{report["to"]}.csv"'
        )
        response["X-Content-Type-Options"] = "nosniff"
        return response


class MyApplicationPdfView(_MeApplications):
    @extend_schema(
        operation_id="leaveMyApplicationsPdf",
        summary="One of my leave applications as a printable PDF",
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, application_id: str) -> HttpResponse:
        found = _own_application_or_404(request, application_id)
        return pdfdocs.blocks.pdf_response(pdfdocs.render(found), pdfdocs.filename(found))


class ApplicationPdfView(_ScopedApplications):
    access = RequiresPermission(VIEW)

    @extend_schema(
        operation_id="leaveApplicationsPdf",
        summary="A leave application of someone I may see as a printable PDF",
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, application_id: str) -> HttpResponse:
        found = _application_or_404(application_id)
        in_scope_or_404(scope(request, VIEW).contains_employee(found.employee))
        return pdfdocs.blocks.pdf_response(pdfdocs.render(found), pdfdocs.filename(found))
