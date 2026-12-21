"""HTTP API for requisitions.

``/requisitions/me/...`` routes need ``requisitions.request.create`` and act on the caller's own
requisitions only. The other routes work on requisitions of employees in the caller's scope for the
route's permission; one outside the scope is reported as not found (authorization-model.md 4).
"""

import datetime as dt
from collections.abc import Mapping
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
from orgflow.common.errors import FeatureDisabled, InvalidFilter, NotFound, PermissionDenied
from orgflow.common.schema import error_response
from orgflow.common.shapes import file_brief
from orgflow.modules.accounts.interface import actor, in_scope_or_404, scope, user_labels
from orgflow.modules.files.interface import links_of_many
from orgflow.modules.modules.interface import (
    AUTHENTICATED,
    DeclaredAPIView,
    RequiresPermission,
    current,
)
from orgflow.modules.requisitions import pdfdocs, policies, reports, selectors, services
from orgflow.modules.requisitions.models import Requisition, RequisitionType

CREATE = "requisitions.request.create"
VIEW = "requisitions.request.view"
FULFIL = "requisitions.request.fulfil"
TYPE_MANAGE = "requisitions.type.manage"
REPORT_VIEW = "requisitions.report.view"
STATUSES = [c for c, _ in Requisition.Status.choices]

_Obj = serializers.DictField()
_Type = inline_serializer(
    "RequisitionType",
    {
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "category": serializers.CharField(),
        "description": serializers.CharField(),
        "is_active": serializers.BooleanField(),
        "amount_required": serializers.BooleanField(),
        "fields": serializers.ListField(child=serializers.DictField()),
        "in_use": serializers.BooleanField(),
    },
)
_TypeWrite = inline_serializer(
    "RequisitionTypeWrite",
    {
        "name": serializers.CharField(required=False),
        "category": serializers.CharField(required=False),
        "description": serializers.CharField(required=False),
        "is_active": serializers.BooleanField(required=False),
        "amount_required": serializers.BooleanField(required=False),
        "fields": serializers.ListField(child=serializers.DictField(), required=False),
    },
)
_Requisition = inline_serializer(
    "Requisition",
    {
        "id": serializers.UUIDField(),
        "number": serializers.CharField(),
        "requisition_type": _Obj,
        "requester": _Obj,
        "department": serializers.DictField(allow_null=True),
        "branch": serializers.DictField(allow_null=True),
        "title": serializers.CharField(),
        "description": serializers.CharField(),
        "values": _Obj,
        "value_rows": serializers.ListField(child=serializers.DictField()),
        "amount": serializers.DecimalField(max_digits=14, decimal_places=2, allow_null=True),
        "currency": serializers.CharField(),
        "needed_by": serializers.DateField(allow_null=True),
        "status": serializers.CharField(),
        "submitted_at": serializers.DateTimeField(allow_null=True),
        "fulfilled_at": serializers.DateTimeField(allow_null=True),
        "fulfilled_by": serializers.DictField(allow_null=True),
        "note": serializers.CharField(),
        "approval_request_id": serializers.UUIDField(allow_null=True),
        "resubmission_of": serializers.UUIDField(allow_null=True),
        "created_at": serializers.DateTimeField(),
        "can_edit": serializers.BooleanField(),
        "can_cancel": serializers.BooleanField(),
        "can_resubmit": serializers.BooleanField(),
        "can_fulfil": serializers.BooleanField(),
        "attachments": serializers.ListField(child=serializers.DictField(), required=False),
        "history": serializers.ListField(child=serializers.DictField(), required=False),
        "comments": serializers.ListField(child=serializers.DictField(), required=False),
    },
)
_RequisitionWrite = inline_serializer(
    "RequisitionWrite",
    {
        "requisition_type_id": serializers.UUIDField(required=False),
        "title": serializers.CharField(required=False),
        "description": serializers.CharField(required=False),
        "values": serializers.DictField(required=False),
        "amount": serializers.DecimalField(
            max_digits=14, decimal_places=2, required=False, allow_null=True
        ),
        "needed_by": serializers.DateField(required=False, allow_null=True),
        "submit": serializers.BooleanField(required=False),
    },
)
_Fulfil = inline_serializer("RequisitionFulfil", {"note": serializers.CharField(required=False)})
_CommentWrite = inline_serializer("RequisitionCommentWrite", {"body": serializers.CharField()})
_Attach = inline_serializer("RequisitionAttach", {"file_id": serializers.UUIDField()})
_Report = inline_serializer(
    "RequisitionReport",
    {
        "from": serializers.DateField(),
        "to": serializers.DateField(),
        "group": serializers.CharField(),
        "rows": serializers.ListField(child=serializers.DictField()),
        "total_count": serializers.IntegerField(),
        "total_amount": serializers.DecimalField(max_digits=16, decimal_places=2),
    },
)


def type_body(t: RequisitionType) -> dict[str, Any]:
    used = getattr(t, "used", None)
    data = {name: getattr(t, name) for name in ("id", *services.TYPE_FIELDS)}
    # A type with requisitions keeps its fields' types and its choices (they are retired).
    data["in_use"] = bool(used) if used is not None else t.requisitions.exists()
    return data


def _type_summary(t: RequisitionType) -> dict[str, Any]:
    return {
        "id": t.pk,
        "name": t.name,
        "category": t.category,
        "amount_required": t.amount_required,
    }


def _employee_summary(e: Any) -> dict[str, Any]:
    return {
        "id": e.pk,
        "employee_code": e.employee_code,
        "full_name": e.full_name,
        "department": {"id": e.department.pk, "name": e.department.name} if e.department else None,
        "branch": {"id": e.branch.pk, "name": e.branch.name} if e.branch else None,
    }


def requisition_body(
    r: Requisition,
    *,
    as_owner: bool = False,
    fulfil: Any = None,
    detail: bool = False,
    files: Mapping[str, list[Any]] | None = None,
    resubmitted: frozenset[Any] = frozenset(),
) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": r.pk,
        "number": r.number,
        "requisition_type": _type_summary(r.requisition_type),
        "requester": _employee_summary(r.requester),
        "department": (
            {"id": r.department_id, "name": r.department.name} if r.department else None
        ),
        "branch": ({"id": r.branch_id, "name": r.branch.name} if r.branch else None),
        "title": r.title,
        "description": r.description,
        "values": r.values,
        "value_rows": policies.value_rows(r),
        "amount": r.amount,
        "currency": r.currency,
        "needed_by": r.needed_by,
        "status": r.status,
        "submitted_at": r.submitted_at,
        "fulfilled_at": r.fulfilled_at,
        "fulfilled_by": {"id": r.fulfilled_by_id} if r.fulfilled_by_id else None,
        "note": r.note,
        "approval_request_id": r.approval_request_id,
        "resubmission_of": r.resubmission_of_id,
        "created_at": r.created_at,
        "can_edit": as_owner and r.status == Requisition.Status.DRAFT,
        "can_cancel": as_owner and r.status in ("draft", "submitted"),
        "can_resubmit": as_owner and r.status == "rejected" and r.pk not in resubmitted,
        "can_fulfil": fulfil is not None
        and r.status == "approved"
        and fulfil.contains_employee(r.requester),
    }
    if detail:
        names = user_labels(
            {h.by_id for h in r.history.all() if h.by_id} | {c.author_id for c in r.comments.all()}
        )
        data["attachments"] = [file_brief(f) for f in (files or {}).get(str(r.pk), [])]
        data["history"] = [
            {
                "from_status": h.from_status,
                "to_status": h.to_status,
                "note": h.note,
                "by": h.by_id,
                "by_name": names.get(h.by_id, "") if h.by_id else "",
                "at": h.created_at,
            }
            for h in r.history.all()
        ]
        data["comments"] = [
            {
                "id": c.pk,
                "author": c.author_id,
                "author_name": names.get(c.author_id, ""),
                "body": c.body,
                "created_at": c.created_at,
            }
            for c in r.comments.all()
        ]
    return data


def _reload(r: Requisition) -> Requisition:
    found = services.get_requisition(r.pk)
    if found is None:
        raise NotFound("Requisition not found.")
    return found


def _detail(request: Request, r: Requisition, *, as_owner: bool) -> dict[str, Any]:
    found = services.get_requisition(r.pk)
    if found is None:
        raise NotFound("Not found.")
    resubmitted = frozenset(r.resubmissions.values_list("pk", flat=True)) if r.pk else frozenset()
    out: dict[str, Any] = plain(
        requisition_body(
            found,
            as_owner=as_owner,
            fulfil=scope(request, FULFIL),
            detail=True,
            files=links_of_many(services.SUBJECT, [found.pk]),
            resubmitted=resubmitted,
        )
    )
    return out


def _page(request: Request, view: Any, queryset: Any, *, as_owner: bool) -> Response:
    holder: dict[str, Any] = {}

    def prepare(rows: list[Requisition]) -> None:
        holder["again"] = frozenset(
            Requisition.objects.filter(resubmission_of_id__in=[r.pk for r in rows]).values_list(
                "resubmission_of_id", flat=True
            )
        )
        holder["fulfil"] = scope(request, FULFIL)

    def serialize(r: Requisition) -> dict[str, Any]:
        out: dict[str, Any] = plain(
            requisition_body(
                r, as_owner=as_owner, fulfil=holder["fulfil"], resubmitted=holder["again"]
            )
        )
        return out

    return page(request, view, queryset, serialize, prepare)


class _View(DeclaredAPIView):
    module = "requisitions"


_READ_FEATURES = ("requisitions.types", "requisitions.requests")


def _require_a_feature() -> None:
    state = current().state
    if not any(state.is_feature_enabled(f) for f in _READ_FEATURES):
        raise FeatureDisabled()


class _TypesView(_View):
    feature = None


class TypeListView(_TypesView):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(TYPE_MANAGE)}

    @extend_schema(
        operation_id="requisitionTypesList",
        summary="Requisition types (inactive ones only for managers)",
        parameters=params(("include_inactive", bool, "Include inactive types (managers only)")),
        responses={200: _Type.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        _require_a_feature()
        found = query(request, {"include_inactive"})
        include = bool_param(found, "include_inactive") and not scope(request, TYPE_MANAGE).empty
        return Response(plain([type_body(t) for t in selectors.types(include_inactive=include)]))

    @extend_schema(
        operation_id="requisitionTypesCreate",
        summary="Create a requisition type",
        request=_TypeWrite,
        responses={
            201: _Type,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        return Response(
            plain(type_body(services.create_type(body(request), actor=actor(request)))),
            status=201,
        )


class TypeDetailView(_TypesView):
    access = {
        "GET": AUTHENTICATED,
        "PATCH": RequiresPermission(TYPE_MANAGE),
        "DELETE": RequiresPermission(TYPE_MANAGE),
    }

    @staticmethod
    def _found(type_id: str) -> RequisitionType:
        try:
            found = RequisitionType.objects.filter(pk=type_id).first()
        except (ValueError, TypeError):
            found = None
        if found is None:
            raise NotFound("Requisition type not found.")
        return found

    @extend_schema(
        operation_id="requisitionTypesGet",
        summary="One requisition type",
        responses={200: _Type, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, type_id: str) -> Response:
        _require_a_feature()
        found = self._found(type_id)
        if not found.is_active and scope(request, TYPE_MANAGE).empty:
            raise NotFound("Requisition type not found.")
        return Response(plain(type_body(found)))

    @extend_schema(
        operation_id="requisitionTypesUpdate",
        summary="Change a requisition type",
        request=_TypeWrite,
        responses={
            200: _Type,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, type_id: str) -> Response:
        updated = services.update_type(type_id, body(request), actor=actor(request))
        return Response(plain(type_body(updated)))

    @extend_schema(
        operation_id="requisitionTypesDelete",
        summary="Delete a type that was never used",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("DEPENDENCY_VIOLATION"),
        },
    )
    def delete(self, request: Request, type_id: str) -> Response:
        services.delete_type(type_id, actor=actor(request))
        return Response(status=204)


# --- my requisitions --------------------------------------------------------------------------


class _Me(_View):
    feature = "requisitions.requests"
    access = RequiresPermission(CREATE)


def _own_or_404(request: Request, requisition_id: str) -> Requisition:
    found = services.get_requisition(requisition_id)
    in_scope_or_404(
        found is not None and found.requester_id == getattr(request.user, "employee_id", None),
        "Requisition not found.",
    )
    if found is None:
        raise NotFound("Not found.")
    return found


class MyListView(_Me):
    @extend_schema(
        operation_id="requisitionsMyList",
        summary="My requisitions",
        parameters=PAGE_DOC + params(("status", str, "A status")),
        responses={200: paged("RequisitionPage", _Requisition)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"status"})
        queryset = selectors.requisitions().filter(
            requester_id=getattr(request.user, "employee_id", None)
        )
        if found.get("status"):
            queryset = queryset.filter(status=choice_param(found, "status", STATUSES, ""))
        return _page(request, self, queryset, as_owner=True)

    @extend_schema(
        operation_id="requisitionsMyCreate",
        summary="Make a requisition (a draft, or submitted at once with submit=true)",
        request=_RequisitionWrite,
        responses={201: _Requisition, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        data = dict(body(request))
        submit = data.pop("submit", False) is True
        made = (
            services.create_and_submit(data, user=request.user)
            if submit
            else services.create_draft(data, user=request.user)
        )
        return Response(_detail(request, made, as_owner=True), status=201)


class MyDetailView(_Me):
    @extend_schema(
        operation_id="requisitionsMyGet",
        summary="One of my requisitions",
        responses={200: _Requisition, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, requisition_id: str) -> Response:
        return Response(_detail(request, _own_or_404(request, requisition_id), as_owner=True))

    @extend_schema(
        operation_id="requisitionsMyUpdate",
        summary="Change my draft",
        request=_RequisitionWrite,
        responses={
            200: _Requisition,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def patch(self, request: Request, requisition_id: str) -> Response:
        _own_or_404(request, requisition_id)
        data = dict(body(request))
        data.pop("submit", None)
        updated = services.update_draft(requisition_id, data, user=request.user)
        return Response(_detail(request, updated, as_owner=True))

    @extend_schema(
        operation_id="requisitionsMyDelete",
        summary="Delete my draft",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def delete(self, request: Request, requisition_id: str) -> Response:
        _own_or_404(request, requisition_id)
        services.delete_draft(requisition_id, user=request.user)
        return Response(status=204)


class _Action(_Me):
    def _run(self, request: Request, requisition_id: str, action: Any, **kw: Any) -> Response:
        _own_or_404(request, requisition_id)
        result = action(requisition_id, **kw, user=request.user)
        return Response(_detail(request, result, as_owner=True))


_ACTION_RESPONSES = {
    200: _Requisition,
    400: error_response("VALIDATION_ERROR"),
    404: error_response("NOT_FOUND"),
    409: error_response("STATE_INVALID"),
}


class MySubmitView(_Action):
    @extend_schema(
        operation_id="requisitionsMySubmit",
        summary="Send my draft for approval",
        request=None,
        responses=_ACTION_RESPONSES,
    )
    def post(self, request: Request, requisition_id: str) -> Response:
        return self._run(request, requisition_id, services.submit_requisition)


class MyCancelView(_Action):
    @extend_schema(
        operation_id="requisitionsMyCancel",
        summary="Withdraw my draft or waiting requisition",
        request=None,
        responses=_ACTION_RESPONSES,
    )
    def post(self, request: Request, requisition_id: str) -> Response:
        return self._run(request, requisition_id, services.cancel)


class MyResubmitView(_Me):
    @extend_schema(
        operation_id="requisitionsMyResubmit",
        summary="Apply again after a rejection (a new requisition linked to the old one)",
        request=_RequisitionWrite,
        responses={**_ACTION_RESPONSES, 201: _Requisition},
    )
    def post(self, request: Request, requisition_id: str) -> Response:
        _own_or_404(request, requisition_id)
        data = dict(body(request)) if request.data else {}
        data.pop("submit", None)
        made = services.resubmit(requisition_id, data, user=request.user)
        return Response(_detail(request, made, as_owner=True), status=201)


class MyAttachView(_Me):
    @extend_schema(
        operation_id="requisitionsMyAttach",
        summary="Attach an uploaded file (purpose requisitions.attachment)",
        request=_Attach,
        responses=_ACTION_RESPONSES,
    )
    def post(self, request: Request, requisition_id: str) -> Response:
        _own_or_404(request, requisition_id)
        data = body(request)
        done = services.attach(requisition_id, data.get("file_id"), user=request.user)
        return Response(_detail(request, done, as_owner=True))


class MyCommentView(_Me):
    @extend_schema(
        operation_id="requisitionsMyComment",
        summary="Comment on my requisition",
        request=_CommentWrite,
        responses=_ACTION_RESPONSES,
    )
    def post(self, request: Request, requisition_id: str) -> Response:
        found = _own_or_404(request, requisition_id)
        services.add_comment(found.pk, body(request).get("body"), user=request.user)
        return Response(_detail(request, found, as_owner=True), status=201)


# --- requisitions in scope --------------------------------------------------------------------


class _Scoped(_View):
    feature = "requisitions.requests"


class ListView(_Scoped):
    access = RequiresPermission(VIEW)

    @extend_schema(
        operation_id="requisitionsList",
        summary="Requisitions of the people I may see (never drafts)",
        parameters=PAGE_DOC
        + params(
            ("status", str, "A status"),
            ("requisition_type", str, "Type ID"),
            ("requester", str, "Employee ID"),
            ("department", str, "Department ID"),
            ("branch", str, "Branch ID"),
        ),
        responses={200: paged("RequisitionScopedPage", _Requisition)},
    )
    def get(self, request: Request) -> Response:
        found = query(
            request,
            PAGE_PARAMS | {"status", "requisition_type", "requester", "department", "branch"},
        )
        queryset = selectors.scoped(selectors.requisitions(), scope(request, VIEW))
        if found.get("status"):
            queryset = queryset.filter(status=choice_param(found, "status", STATUSES, ""))
        for name, lookup in (
            ("requisition_type", "requisition_type_id"),
            ("requester", "requester_id"),
            ("department", "requester__department_id"),
            ("branch", "requester__branch_id"),
        ):
            value = uuid_param(found, name)
            if value is not None:
                queryset = queryset.filter(**{lookup: value})
        return _page(request, self, queryset, as_owner=False)


def _viewable_or_404(request: Request, code: str, requisition_id: str) -> Requisition:
    found = services.get_requisition(requisition_id)
    in_scope_or_404(
        found is not None
        and found.status != Requisition.Status.DRAFT
        and scope(request, code).contains_employee(found.requester),
        "Requisition not found.",
    )
    if found is None:
        raise NotFound("Not found.")
    return found


class DetailView(_Scoped):
    access = RequiresPermission(VIEW)

    @extend_schema(
        operation_id="requisitionsGet",
        summary="A requisition of someone I may see",
        responses={200: _Requisition, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, requisition_id: str) -> Response:
        found = _viewable_or_404(request, VIEW, requisition_id)
        return Response(_detail(request, found, as_owner=False))


class CommentView(_Scoped):
    access = RequiresPermission(VIEW)

    @extend_schema(
        operation_id="requisitionsComment",
        summary="Comment on a requisition I may see",
        request=_CommentWrite,
        responses=_ACTION_RESPONSES,
    )
    def post(self, request: Request, requisition_id: str) -> Response:
        found = _viewable_or_404(request, VIEW, requisition_id)
        services.add_comment(found.pk, body(request).get("body"), user=request.user)
        return Response(_detail(request, found, as_owner=False), status=201)


class FulfilView(_Scoped):
    access = RequiresPermission(FULFIL)

    @extend_schema(
        operation_id="requisitionsFulfil",
        summary="Mark an approved requisition as fulfilled",
        request=_Fulfil,
        responses=_ACTION_RESPONSES,
    )
    def post(self, request: Request, requisition_id: str) -> Response:
        found = _viewable_or_404(request, FULFIL, requisition_id)
        data = body(request) if request.data else {}
        if found.requester_id == getattr(request.user, "employee_id", None):
            raise PermissionDenied("You cannot fulfil your own requisition.")
        done = services.fulfil(found.pk, data.get("note"), user=request.user)
        return Response(_detail(request, done, as_owner=False))


# --- reports ----------------------------------------------------------------------------------

_REPORT_PARAMS = params(
    ("from", str, "First day (YYYY-MM-DD)"),
    ("to", str, "Last day (YYYY-MM-DD)"),
    ("group", str, "type (default), department, status or month"),
    ("department", str, "Department ID"),
    ("requisition_type", str, "Type ID"),
)


def _report(request: Request) -> dict[str, Any]:
    found = query(request, {"from", "to", "group", "department", "requisition_type"})
    today = services.today()
    start = date_param(found, "from") or dt.date(today.year, 1, 1)
    end = date_param(found, "to") or dt.date(today.year, 12, 31)
    if end < start or (end - start).days > 731:
        raise InvalidFilter(
            details=[
                {"field": "to", "code": "INVALID", "message": "Use a period of up to two years."}
            ]
        )
    group = choice_param(found, "group", reports.GROUPS, "type")
    queryset = selectors.scoped(selectors.requisitions(), scope(request, REPORT_VIEW))
    for name, lookup in (
        ("department", "requester__department_id"),
        ("requisition_type", "requisition_type_id"),
    ):
        value = uuid_param(found, name)
        if value is not None:
            queryset = queryset.filter(**{lookup: value})
    return reports.summary(queryset, start, end, group)


class _ReportView(_View):
    feature = "requisitions.reports"
    access = RequiresPermission(REPORT_VIEW)


class ReportSummaryView(_ReportView):
    @extend_schema(
        operation_id="requisitionsReportSummary",
        summary="Requisitions by type, department, status or month",
        parameters=_REPORT_PARAMS,
        responses={200: _Report, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        return Response(plain(_report(request)))


class ReportExportView(_ReportView):
    @extend_schema(
        operation_id="requisitionsReportExport",
        summary="The same report as a CSV file",
        parameters=_REPORT_PARAMS,
        responses={(200, "text/csv"): OpenApiTypes.STR, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> HttpResponse:
        report = _report(request)
        response = HttpResponse(reports.to_csv(report), content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = (
            f'attachment; filename="requisitions-{report["from"]}-{report["to"]}.csv"'
        )
        response["X-Content-Type-Options"] = "nosniff"
        return response


class MyPdfView(_Me):
    @extend_schema(
        operation_id="requisitionsMyPdf",
        summary="One of my requisitions as a printable PDF",
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, requisition_id: str) -> HttpResponse:
        found = _own_or_404(request, requisition_id)
        return pdfdocs.blocks.pdf_response(pdfdocs.render(found), pdfdocs.filename(found))


class PdfView(_Scoped):
    access = RequiresPermission(VIEW)

    @extend_schema(
        operation_id="requisitionsPdf",
        summary="A requisition of someone I may see as a printable PDF",
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, requisition_id: str) -> HttpResponse:
        found = _viewable_or_404(request, VIEW, requisition_id)
        return pdfdocs.blocks.pdf_response(pdfdocs.render(found), pdfdocs.filename(found))
