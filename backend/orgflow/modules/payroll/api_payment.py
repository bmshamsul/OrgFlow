"""HTTP API for salary payment: banks and wallet providers, payment file layouts, employee payment
methods (with a second person's approval) and the payment files of finalized runs.

Account and wallet numbers are sensitive (BR-56): every body masks them to the last four
characters, except the employee's own method page for a holder of ``payroll.salary.manage`` in
scope. Exporting needs ``payroll.payment_file.export`` (organization wide, sensitive); the
Administrator holds none of these rights.
"""

from typing import Any

from django.db.models import Q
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
    page,
    paged,
    params,
    plain,
    query,
    uuid_param,
)
from orgflow.common.errors import NotFound, PermissionDenied
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import ScopeSet, actor, in_scope_or_404, scope
from orgflow.modules.files import interface as files
from orgflow.modules.modules.interface import AUTHENTICATED, DeclaredAPIView, RequiresPermission
from orgflow.modules.payroll import (
    config,
    payment_export,
    payment_methods,
    payment_render,
    payment_setup,
)
from orgflow.modules.payroll.api import (
    COMPONENT_MANAGE,
    SALARY_APPROVE,
    SALARY_MANAGE,
    SALARY_VIEW,
    _account,
    _employee_in_scope,
    _employee_summary,
    _run_or_404,
)
from orgflow.modules.payroll.models import (
    EmployeePaymentMethod,
    PaymentFileExport,
    PaymentFileLayout,
    PaymentInstitution,
    PaymentMethodChange,
)
from orgflow.modules.people.interface import employee as find_employee

PAYMENT_EXPORT = "payroll.payment_file.export"


def _shape(label: str, /, **fields: Any) -> Any:
    return inline_serializer(label, fields)


def _optional(*names: str) -> dict[str, Any]:
    return {n: serializers.CharField(required=False, allow_blank=True) for n in names}


_InstitutionWrite = _shape(
    "PayrollPaymentInstitutionWrite",
    **_optional("kind", "name", "routing_number"),
    is_active=serializers.BooleanField(required=False),
)
_LayoutWrite = _shape(
    "PayrollPaymentLayoutWrite",
    **_optional("name", "applies_to"),
    spec=serializers.DictField(required=False),
    is_active=serializers.BooleanField(required=False),
)
_Preview = _shape(
    "PayrollPaymentLayoutPreviewRequest",
    applies_to=serializers.CharField(),
    spec=serializers.DictField(),
)
_PreviewResult = _shape(
    "PayrollPaymentLayoutPreview",
    lines=serializers.ListField(child=serializers.CharField()),
    problems=serializers.ListField(child=serializers.DictField()),
)
_MethodWrite = _shape(
    "PayrollPaymentMethodWrite",
    **_optional(
        "kind",
        "institution_id",
        "branch_name",
        "routing_number",
        "account_name",
        "account_number",
        "wallet_number",
        "effective_from",
        "reason",
    ),
)
_Decision = _shape("PayrollPaymentMethodDecision", note=serializers.CharField(required=False))
_Options = _shape(
    "PayrollPaymentFileOptions",
    fields=serializers.ListField(child=serializers.DictField()),
    file_types=serializers.ListField(child=serializers.CharField()),
    date_formats=serializers.ListField(child=serializers.CharField()),
    separators=serializers.ListField(child=serializers.CharField()),
    file_placeholders=serializers.ListField(child=serializers.CharField()),
    reference_placeholders=serializers.ListField(child=serializers.CharField()),
    max_columns=serializers.IntegerField(),
)
_Added = _shape("PayrollPaymentLayoutExamples", added=serializers.IntegerField())
_Institution = _shape(
    "PayrollPaymentInstitution",
    id=serializers.UUIDField(),
    kind=serializers.ChoiceField(choices=["bank", "wallet"]),
    name=serializers.CharField(),
    routing_number=serializers.CharField(),
    is_active=serializers.BooleanField(),
    in_use=serializers.BooleanField(),
)
_Layout = _shape(
    "PayrollPaymentLayout",
    id=serializers.UUIDField(),
    name=serializers.CharField(),
    applies_to=serializers.ChoiceField(choices=["bank", "mobile_wallet", "any"]),
    is_active=serializers.BooleanField(),
    is_example=serializers.BooleanField(),
    spec=serializers.DictField(),
)
_Method = _shape(
    "PayrollPaymentMethod",
    id=serializers.UUIDField(),
    kind=serializers.CharField(),
    kind_label=serializers.CharField(),
    institution=serializers.DictField(allow_null=True),
    branch_name=serializers.CharField(),
    routing_number=serializers.CharField(),
    account_name=serializers.CharField(),
    account_number=serializers.CharField(),
    wallet_number=serializers.CharField(),
    effective_from=serializers.DateField(),
    effective_to=serializers.DateField(allow_null=True),
    masked=serializers.BooleanField(),
)
_MethodPage = _shape(
    "PayrollEmployeePaymentMethod",
    employee=serializers.DictField(),
    current=serializers.DictField(allow_null=True),
    history=serializers.ListField(child=serializers.DictField()),
    pending=serializers.DictField(allow_null=True),
    can_see_full=serializers.BooleanField(),
)
_Change = _shape(
    "PayrollPaymentMethodChange", id=serializers.UUIDField(), status=serializers.CharField()
)
_Export = _shape(
    "PayrollPaymentFileExport",
    id=serializers.UUIDField(),
    layout=serializers.DictField(),
    filename=serializers.CharField(),
    included_count=serializers.IntegerField(),
    total=serializers.CharField(),
    currency=serializers.CharField(),
    excluded=serializers.ListField(child=serializers.DictField()),
    created_at=serializers.DateTimeField(),
)


# --- bodies -------------------------------------------------------------------------------------


def institution_body(i: PaymentInstitution) -> dict[str, Any]:
    return {
        "id": i.pk,
        "kind": i.kind,
        "name": i.name,
        "routing_number": i.routing_number,
        "is_active": i.is_active,
        "in_use": payment_setup.institution_in_use(i),
    }


def layout_body(layout: PaymentFileLayout) -> dict[str, Any]:
    return {
        "id": layout.pk,
        "name": layout.name,
        "applies_to": layout.applies_to,
        "is_active": layout.is_active,
        "is_example": layout.name.lower().startswith("example"),
        "spec": layout.spec,
    }


def method_body(m: EmployeePaymentMethod, *, full: bool) -> dict[str, Any]:
    return {
        "id": m.pk,
        "kind": m.kind,
        "kind_label": m.get_kind_display(),
        "institution": {"id": m.institution_id, "name": m.institution.name}
        if m.institution
        else None,
        "branch_name": m.branch_name,
        "routing_number": m.routing_number,
        "account_name": m.account_name,
        "account_number": m.account_number if full else payment_methods.mask(m.account_number),
        "wallet_number": m.wallet_number if full else payment_methods.mask(m.wallet_number),
        "effective_from": m.effective_from,
        "effective_to": m.effective_to,
        "masked": not full,
    }


def _proposed_body(p: dict[str, Any], institutions: dict[str, str]) -> dict[str, Any]:
    return {
        "kind": p["kind"],
        "institution": {
            "id": p["institution_id"],
            "name": institutions.get(p["institution_id"], ""),
        }
        if p["institution_id"]
        else None,
        "branch_name": p["branch_name"],
        "routing_number": p["routing_number"],
        "account_name": p["account_name"],
        "account_number": payment_methods.mask(p["account_number"]),
        "wallet_number": payment_methods.mask(p["wallet_number"]),
    }


def change_body(
    c: PaymentMethodChange, request: Request, approve_scope: ScopeSet
) -> dict[str, Any]:
    wanted = c.proposed.get("institution_id")
    names = (
        {
            str(pk): name
            for pk, name in PaymentInstitution.objects.filter(pk=wanted).values_list("pk", "name")
        }
        if wanted
        else {}
    )
    pending = c.status == PaymentMethodChange.Status.PENDING
    own = config.is_own(request.user, c.employee_id)
    mine = c.requested_by_id == request.user.pk
    reaches = approve_scope.contains_employee(c.employee)
    return {
        "id": c.pk,
        "employee": _employee_summary(c.employee),
        "status": c.status,
        "effective_from": c.effective_from,
        "reason": c.reason,
        "requested_by": _account(c.requested_by_id, c.requested_by),
        "requested_at": c.created_at,
        "decided_by": _account(c.decided_by_id, c.decided_by) if c.decided_by_id else None,
        "decided_at": c.decided_at,
        "decision_note": c.decision_note,
        "proposed": _proposed_body(c.proposed, names),
        "can": {
            "approve": pending and not own and not mine and reaches,
            "reject": pending and not own and not mine and reaches,
            "cancel": pending and mine,
        },
    }


def export_body(e: PaymentFileExport) -> dict[str, Any]:
    excluded = [
        {**row, "reason_text": payment_export.REASONS.get(row["reason"], row["reason"])}
        for row in e.excluded
    ]
    return {
        "id": e.pk,
        "run_id": e.run_id,
        "layout": {"id": e.layout_id, "name": e.layout_name},
        "filename": e.filename,
        "included_count": e.included_count,
        "total": e.total,
        "currency": e.currency,
        "excluded": excluded,
        "created_by": _account(e.created_by_id, e.created_by) if e.created_by_id else None,
        "created_at": e.created_at,
    }


class _Structures(DeclaredAPIView):
    module = "payroll"
    feature = "payroll.structures"


class _Runs(DeclaredAPIView):
    module = "payroll"
    feature = "payroll.runs"


def _need_any(request: Request, *codes: str) -> None:
    if all(scope(request, code).empty for code in codes):
        raise PermissionDenied()


# --- banks and wallet providers -----------------------------------------------------------------


class PaymentInstitutionListView(_Structures):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(COMPONENT_MANAGE)}

    @extend_schema(
        operation_id="payrollPaymentInstitutionsList",
        summary="Banks and mobile wallet providers",
        parameters=params(
            ("kind", str, "bank or wallet"), ("include_inactive", bool, "Include inactive ones")
        ),
        responses={
            200: _Institution.__class__(many=True),
            403: error_response("PERMISSION_DENIED"),
        },
    )
    def get(self, request: Request) -> Response:
        _need_any(request, COMPONENT_MANAGE, SALARY_MANAGE, PAYMENT_EXPORT)
        found = query(request, {"kind", "include_inactive"})
        kind = choice_param(found, "kind", ["bank", "wallet"], "bank") if "kind" in found else None
        rows = payment_setup.institutions(
            kind=kind, include_inactive=bool_param(found, "include_inactive")
        )
        return Response(plain([institution_body(i) for i in rows]))

    @extend_schema(
        operation_id="payrollPaymentInstitutionsCreate",
        summary="Add a bank or a mobile wallet provider",
        request=_InstitutionWrite,
        responses={
            201: _Institution,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        created = payment_setup.create_institution(body(request), actor=actor(request))
        return Response(plain(institution_body(created)), status=201)


class PaymentInstitutionDetailView(_Structures):
    access = {
        "PATCH": RequiresPermission(COMPONENT_MANAGE),
        "DELETE": RequiresPermission(COMPONENT_MANAGE),
    }

    @extend_schema(
        operation_id="payrollPaymentInstitutionsUpdate",
        summary="Change a bank or provider",
        request=_InstitutionWrite,
        responses={
            200: _Institution,
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, institution_id: str) -> Response:
        updated = payment_setup.update_institution(
            institution_id, body(request), actor=actor(request)
        )
        return Response(plain(institution_body(updated)))

    @extend_schema(
        operation_id="payrollPaymentInstitutionsDelete",
        summary="Remove a bank or provider that is not in use",
        responses={204: None, 404: error_response("NOT_FOUND"), 409: error_response("CONFLICT")},
    )
    def delete(self, request: Request, institution_id: str) -> Response:
        payment_setup.delete_institution(institution_id, actor=actor(request))
        return Response(status=204)


# --- layouts ------------------------------------------------------------------------------------


class PaymentFileOptionsView(_Structures):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="payrollPaymentFileOptions",
        summary="The fields, formats and placeholders a payment file layout can use",
        responses={200: _Options, 403: error_response("PERMISSION_DENIED")},
    )
    def get(self, request: Request) -> Response:
        _need_any(request, COMPONENT_MANAGE, PAYMENT_EXPORT)
        return Response(
            plain(
                {
                    "fields": [
                        {"code": code, "label": label, "for": kind}
                        for code, (label, kind, _) in payment_render.FIELDS.items()
                    ],
                    "file_types": list(payment_render.FILE_TYPES),
                    "date_formats": list(payment_render.DATE_FORMATS),
                    "separators": [",", ";", "|", "tab"],
                    "file_placeholders": sorted(payment_render._FILE_PLACEHOLDERS),
                    "reference_placeholders": sorted(payment_render._REFERENCE_PLACEHOLDERS),
                    "max_columns": payment_render.MAX_COLUMNS,
                }
            )
        )


class PaymentLayoutListView(_Structures):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(COMPONENT_MANAGE)}

    @extend_schema(
        operation_id="payrollPaymentLayoutsList",
        summary="Payment file layouts",
        parameters=params(("include_inactive", bool, "Include inactive layouts")),
        responses={200: _Layout.__class__(many=True), 403: error_response("PERMISSION_DENIED")},
    )
    def get(self, request: Request) -> Response:
        _need_any(request, COMPONENT_MANAGE, PAYMENT_EXPORT)
        found = query(request, {"include_inactive"})
        rows = payment_setup.layouts(include_inactive=bool_param(found, "include_inactive"))
        return Response(plain([layout_body(r) for r in rows]))

    @extend_schema(
        operation_id="payrollPaymentLayoutsCreate",
        summary="Create a payment file layout",
        request=_LayoutWrite,
        responses={
            201: _Layout,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        created = payment_setup.create_layout(body(request), actor=actor(request))
        return Response(plain(layout_body(created)), status=201)


class PaymentLayoutPreviewView(_Structures):
    access = RequiresPermission(COMPONENT_MANAGE)

    @extend_schema(
        operation_id="payrollPaymentLayoutsPreview",
        summary="The first lines of a layout made from fictional data",
        request=_Preview,
        responses={200: _PreviewResult, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        data = body(request)
        config.unknown_fields(data, {"applies_to", "spec"})
        applies_to = data.get("applies_to")
        if applies_to not in payment_render.APPLIES_TO:
            raise config.bad("applies_to", "INVALID", "Choose bank, mobile_wallet or any.")
        return Response(plain(payment_export.preview(data.get("spec"), applies_to)))


class PaymentLayoutExamplesView(_Structures):
    access = RequiresPermission(COMPONENT_MANAGE)

    @extend_schema(
        operation_id="payrollPaymentLayoutsExamples",
        summary="Add the example layouts that are missing",
        request=None,
        responses={200: _Added},
    )
    def post(self, request: Request) -> Response:
        made = 0
        for example in payment_setup.EXAMPLES:
            if PaymentFileLayout.objects.filter(name__iexact=example["name"]).exists():
                continue
            payment_setup.create_layout(example, actor=actor(request))
            made += 1
        return Response({"added": made})


class PaymentLayoutDetailView(_Structures):
    access = {
        "GET": AUTHENTICATED,
        "PATCH": RequiresPermission(COMPONENT_MANAGE),
        "DELETE": RequiresPermission(COMPONENT_MANAGE),
    }

    @extend_schema(
        operation_id="payrollPaymentLayoutsGet",
        summary="One payment file layout",
        responses={200: _Layout, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, layout_id: str) -> Response:
        _need_any(request, COMPONENT_MANAGE, PAYMENT_EXPORT)
        found = payment_setup.get_layout(layout_id)
        if found is None:
            raise NotFound("Layout not found.")
        return Response(plain(layout_body(found)))

    @extend_schema(
        operation_id="payrollPaymentLayoutsUpdate",
        summary="Change a payment file layout",
        request=_LayoutWrite,
        responses={
            200: _Layout,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, layout_id: str) -> Response:
        updated = payment_setup.update_layout(layout_id, body(request), actor=actor(request))
        return Response(plain(layout_body(updated)))

    @extend_schema(
        operation_id="payrollPaymentLayoutsDelete",
        summary="Remove a layout that was never used",
        responses={204: None, 404: error_response("NOT_FOUND"), 409: error_response("CONFLICT")},
    )
    def delete(self, request: Request, layout_id: str) -> Response:
        payment_setup.delete_layout(layout_id, actor=actor(request))
        return Response(status=204)


# --- employee payment methods -------------------------------------------------------------------


def _method_response(employee: Any, *, full: bool) -> dict[str, Any]:
    rows = list(payment_methods.history(employee.pk))
    pending = (
        payment_methods.changes_queryset()
        .filter(employee_id=employee.pk, status=PaymentMethodChange.Status.PENDING)
        .first()
    )
    return {
        "employee": _employee_summary(employee),
        "current": method_body(rows[0], full=full) if rows else None,
        "history": [method_body(m, full=full) for m in rows],
        "pending": pending,
        "can_see_full": full,
    }


class EmployeePaymentMethodView(_Structures):
    access = {"GET": RequiresPermission(SALARY_VIEW), "POST": RequiresPermission(SALARY_MANAGE)}

    @extend_schema(
        operation_id="payrollEmployeePaymentMethodGet",
        summary="How an employee is paid (numbers masked unless you manage salaries)",
        responses={200: _MethodPage, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        employee = _employee_in_scope(scope(request, SALARY_VIEW), employee_id)
        full = scope(request, SALARY_MANAGE).contains_employee(employee)
        data = _method_response(employee, full=full)
        pending = data["pending"]
        approve_scope = scope(request, SALARY_APPROVE)
        data["pending"] = change_body(pending, request, approve_scope) if pending else None
        return Response(plain(data))

    @extend_schema(
        operation_id="payrollEmployeePaymentMethodRequest",
        summary="Ask for a new payment method; a second person approves it before it counts",
        request=_MethodWrite,
        responses={
            202: _Change,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("OWN_PAYMENT_METHOD"),
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request, employee_id: str) -> Response:
        employee = _employee_in_scope(scope(request, SALARY_MANAGE), employee_id)
        change = payment_methods.request_change(
            employee.pk, body(request), user=request.user, actor=actor(request)
        )
        return Response(_change_response(request, change), status=202)


class MyPaymentMethodView(_Structures):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="payrollMyPaymentMethod",
        summary="How you are paid (numbers masked)",
        responses={200: _MethodPage, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request) -> Response:
        employee_id = getattr(request.user, "employee_id", None)
        employee = find_employee(employee_id, include_inactive=True) if employee_id else None
        if employee is None:
            raise NotFound("You are not linked to an employee.")
        data = _method_response(employee, full=False)
        data["pending"] = None
        return Response(plain(data))


def _change(request: Request, change_id: str) -> PaymentMethodChange:
    found = payment_methods.get_change(change_id)
    if found is None:
        raise NotFound("Payment method change not found.")
    in_scope_or_404(
        scope(request, SALARY_APPROVE).contains_employee(found.employee),
        "Payment method change not found.",
    )
    return found


def _change_response(request: Request, change: Any) -> Any:
    fresh = payment_methods.get_change(change.pk)
    if fresh is None:
        raise NotFound("Payment method change not found.")
    return plain(change_body(fresh, request, scope(request, SALARY_APPROVE)))


def _respond(request: Request, change: Any) -> Response:
    return Response(_change_response(request, change))


class PaymentMethodChangeListView(_Structures):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="payrollPaymentMethodChangesList",
        summary="Payment method changes you asked for, or may approve",
        parameters=[
            *PAGE_DOC,
            *params(
                ("status", str, "pending (default), approved, rejected, cancelled or all"),
                ("employee", str, "Employee ID"),
                ("mine", bool, "Only the changes you asked for"),
            ),
        ],
        responses={200: paged("PayrollPaymentMethodChangePage", _Change)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {*PAGE_PARAMS, "status", "employee", "mine"})
        status = choice_param(
            found, "status", ["pending", "approved", "rejected", "cancelled", "all"], "pending"
        )
        approve_scope = scope(request, SALARY_APPROVE)
        visible = Q(requested_by=request.user)
        if not bool_param(found, "mine"):
            if approve_scope.all:
                visible |= Q(pk__isnull=False)
            elif not approve_scope.empty:
                visible |= approve_scope.employee_q("employee__")
        queryset = payment_methods.changes_queryset().filter(visible)
        if status != "all":
            queryset = queryset.filter(status=status)
        employee = uuid_param(found, "employee")
        if employee is not None:
            queryset = queryset.filter(employee_id=employee)
        return page(
            request,
            self,
            queryset.order_by("-created_at", "id"),
            lambda c: plain(change_body(c, request, approve_scope)),
        )


class PaymentMethodChangeApproveView(_Structures):
    access = RequiresPermission(SALARY_APPROVE)

    @extend_schema(
        operation_id="payrollPaymentMethodChangesApprove",
        summary="Approve a payment method change (applies it)",
        request=_Decision,
        responses={
            200: _Change,
            403: error_response("OWN_PAYMENT_METHOD"),
            404: error_response("NOT_FOUND"),
            409: error_response("SAME_PERSON or STATE_INVALID"),
        },
    )
    def post(self, request: Request, change_id: str) -> Response:
        found = _change(request, change_id)
        data = body(request)
        config.unknown_fields(data, {"note"})
        change = payment_methods.approve(
            found.pk, user=request.user, note=data.get("note") or "", actor=actor(request)
        )
        return _respond(request, change)


class PaymentMethodChangeRejectView(_Structures):
    access = RequiresPermission(SALARY_APPROVE)

    @extend_schema(
        operation_id="payrollPaymentMethodChangesReject",
        summary="Reject a payment method change (a note is required)",
        request=_Decision,
        responses={
            200: _Change,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("SAME_PERSON or STATE_INVALID"),
        },
    )
    def post(self, request: Request, change_id: str) -> Response:
        found = _change(request, change_id)
        data = body(request)
        config.unknown_fields(data, {"note"})
        change = payment_methods.reject(
            found.pk, user=request.user, note=data.get("note") or "", actor=actor(request)
        )
        return _respond(request, change)


class PaymentMethodChangeCancelView(_Structures):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="payrollPaymentMethodChangesCancel",
        summary="Withdraw a payment method change you asked for",
        request=None,
        responses={
            200: _Change,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, change_id: str) -> Response:
        change = payment_methods.cancel(change_id, user=request.user, actor=actor(request))
        return _respond(request, change)


# --- payment files of a run ---------------------------------------------------------------------


class RunPaymentFilesView(_Runs):
    access = {"GET": RequiresPermission(PAYMENT_EXPORT), "POST": RequiresPermission(PAYMENT_EXPORT)}

    @extend_schema(
        operation_id="payrollRunPaymentFilesList",
        summary="Payment files made from a run",
        responses={200: _Export.__class__(many=True), 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, run_id: str) -> Response:
        run = _run_or_404(run_id)
        return Response(plain([export_body(e) for e in payment_export.exports_of(run)]))

    @extend_schema(
        operation_id="payrollRunPaymentFilesCreate",
        summary="Make a payment file from a finalized run",
        request=_shape("PayrollPaymentFileRequest", layout_id=serializers.UUIDField()),
        responses={
            201: _Export,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("RUN_NOT_FINALIZED"),
        },
    )
    def post(self, request: Request, run_id: str) -> Response:
        run = _run_or_404(run_id)
        data = body(request)
        config.unknown_fields(data, {"layout_id"})
        made = payment_export.export(
            run.pk, data.get("layout_id"), user=request.user, actor=actor(request)
        )
        return Response(plain(export_body(made)), status=201)


class RunPaymentFileDownloadView(_Runs):
    access = RequiresPermission(PAYMENT_EXPORT)

    @extend_schema(
        operation_id="payrollRunPaymentFileDownload",
        summary="Download a payment file again",
        responses={(200, "text/csv"): OpenApiTypes.BINARY, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, run_id: str, export_id: str) -> Any:
        made = payment_export.get_export(run_id, export_id)
        if made is None or made.file_id is None:
            raise NotFound("Payment file not found.")
        response = files.attachment_response(
            files.open_for_download(str(made.file_id), request.user, read_content=False),
            content_type="text/csv" if made.filename.endswith(".csv") else "text/plain",
        )
        response["Content-Disposition"] = f'attachment; filename="{made.filename}"'
        return response
