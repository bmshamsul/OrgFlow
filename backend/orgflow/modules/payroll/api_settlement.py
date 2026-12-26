"""HTTP API for final settlements (delivery B).

Preparing, adjusting, submitting and paying need ``payroll.settlement.manage``; approving needs
``payroll.salary.approve`` (a second person). Both are sensitive and organization wide, so the
Administrator holds neither. A settlement is also readable by the employee it is about, but only
once it is approved. Salary amounts are sensitive (BR-56): the audit entries never hold them.
"""

from typing import Any

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.api import body, plain, query
from orgflow.common.errors import NotFound, PermissionDenied
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import actor, resolve
from orgflow.modules.audit.interface import record
from orgflow.modules.files import interface as files
from orgflow.modules.modules.interface import AUTHENTICATED, DeclaredAPIView, RequiresPermission
from orgflow.modules.payroll import (
    config,
    payment_export,
    settlement_config,
    settlement_pdf,
    settlements,
)
from orgflow.modules.payroll.api import COMPONENT_MANAGE, SALARY_APPROVE
from orgflow.modules.payroll.api_payment import PAYMENT_EXPORT, export_body
from orgflow.modules.payroll.models import FinalSettlement

MANAGE = "payroll.settlement.manage"


def _shape(label: str, /, **fields: Any) -> Any:
    return inline_serializer(label, fields)


_Settlement = _shape(
    "PayrollFinalSettlement",
    id=serializers.UUIDField(),
    employee=serializers.DictField(),
    status=serializers.CharField(),
    exit_type=serializers.DictField(),
    last_working_day=serializers.DateField(),
    notice_given_on=serializers.DateField(allow_null=True),
    currency=serializers.CharField(),
    gross=serializers.DecimalField(max_digits=14, decimal_places=2),
    deductions=serializers.DecimalField(max_digits=14, decimal_places=2),
    net=serializers.DecimalField(max_digits=14, decimal_places=2),
    lines=serializers.ListField(child=serializers.DictField(), required=False),
    warnings=serializers.ListField(child=serializers.CharField(), required=False),
    manual=serializers.ListField(child=serializers.DictField(), required=False),
    can_approve=serializers.BooleanField(required=False),
)
_Settings = _shape(
    "PayrollSettlementSettings", leave_type_ids=serializers.ListField(child=serializers.CharField())
)
_Note = _shape("PayrollSettlementNote", note=serializers.CharField(required=False))


class _Settlements(DeclaredAPIView):
    module = "payroll"
    feature = "payroll.settlements"


def _shown(request: Request, found: FinalSettlement) -> dict[str, Any]:
    out = settlements.body(found)
    out["parties"] = settlements.party_names(found)
    out["can_approve"] = bool(
        found.status == FinalSettlement.Status.SUBMITTED
        and resolve(request.user, SALARY_APPROVE).all
        and not settlements.is_own(request.user, found.employee_id)
        and request.user.pk
        not in (found.prepared_by_id, found.submitted_by_id, found.calculated_by_id)
    )
    return out


def _viewable(request: Request, settlement_id: str) -> FinalSettlement:
    """A settlement the caller prepares or approves, or their own once it is approved."""
    found = settlements.get_settlement(settlement_id)
    if found is None:
        raise NotFound("Final settlement not found.")
    user = request.user
    if resolve(user, MANAGE).all or resolve(user, SALARY_APPROVE).all:
        return found
    own = settlements.own_statement(user)
    if own is not None and own.pk == found.pk:
        return found
    raise NotFound("Final settlement not found.")


def _managed(settlement_id: str) -> FinalSettlement:
    found = settlements.get_settlement(settlement_id)
    if found is None:
        raise NotFound("Final settlement not found.")
    return found


# --- settings -----------------------------------------------------------------------------------


class SettlementSettingsView(_Settlements):
    access = {
        "GET": RequiresPermission(COMPONENT_MANAGE),
        "PATCH": RequiresPermission(COMPONENT_MANAGE),
    }

    @extend_schema(
        operation_id="payrollSettlementSettingsGet",
        summary="The company's final settlement rules (defaults are marked to confirm)",
        responses={200: OpenApiTypes.OBJECT},
    )
    def get(self, request: Request) -> Response:
        query(request, set())
        return Response(plain(settlement_config.body(settlement_config.get_settings())))

    @extend_schema(
        operation_id="payrollSettlementSettingsUpdate",
        summary="Change the final settlement rules",
        request=OpenApiTypes.OBJECT,
        responses={200: OpenApiTypes.OBJECT, 400: error_response("VALIDATION_ERROR")},
    )
    def patch(self, request: Request) -> Response:
        updated = settlement_config.update(body(request), actor=actor(request))
        return Response(plain(settlement_config.body(updated)))


# --- settlements --------------------------------------------------------------------------------


class SettlementListView(_Settlements):
    # The list is for the people who prepare and the people who approve; the handler decides
    # (one permission cannot name both). POST is the preparers' alone.
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(MANAGE)}

    @extend_schema(
        operation_id="payrollSettlementsList",
        summary="Final settlements (newest first)",
        responses={200: _Settlement.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        params = query(request, {"status"})
        if not (resolve(request.user, MANAGE).all or resolve(request.user, SALARY_APPROVE).all):
            raise PermissionDenied("You may not see final settlements.")
        rows = settlements.queryset()
        if params.get("status"):
            rows = rows.filter(status=params["status"])
        return Response(plain([settlements.body(s, detail=False) for s in rows[:200]]))

    @extend_schema(
        operation_id="payrollSettlementsCreate",
        summary="Prepare the final settlement of an employee who has an exit",
        request=_shape("PayrollSettlementCreate", employee_id=serializers.UUIDField()),
        responses={
            201: _Settlement,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("OWN_SETTLEMENT"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        data = body(request)
        config.unknown_fields(data, {"employee_id"})
        made = settlements.prepare(data.get("employee_id"), user=request.user, actor=actor(request))
        return Response(plain(_shown(request, made)), status=201)


class SettlementDetailView(_Settlements):
    access = AUTHENTICATED  # the handler decides: preparer, approver, or the employee (approved)

    @extend_schema(
        operation_id="payrollSettlementsGet",
        summary="A final settlement with every line and how it was found",
        responses={200: _Settlement, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, settlement_id: str) -> Response:
        found = _viewable(request, settlement_id)
        return Response(plain(_shown(request, found)))


class _Action(_Settlements):
    access = RequiresPermission(MANAGE)


class SettlementCalculateView(_Action):
    @extend_schema(
        operation_id="payrollSettlementsCalculate",
        summary="Recalculate a draft from the exit and every input as they are now",
        request=None,
        responses={
            200: _Settlement,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, settlement_id: str) -> Response:
        found = _managed(settlement_id)
        done = settlements.recalculate(found.pk, user=request.user, actor=actor(request))
        return Response(plain(_shown(request, done)))


class SettlementManualView(_Action):
    @extend_schema(
        operation_id="payrollSettlementsManualAdd",
        summary="Add an earning or a deduction by hand (a reason is required)",
        request=OpenApiTypes.OBJECT,
        responses={200: _Settlement, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request, settlement_id: str) -> Response:
        found = _managed(settlement_id)
        done = settlements.add_manual(
            found.pk, body(request), user=request.user, actor=actor(request)
        )
        return Response(plain(_shown(request, done)))


class SettlementManualDetailView(_Action):
    @extend_schema(
        operation_id="payrollSettlementsManualRemove",
        summary="Remove a manual line",
        responses={200: _Settlement, 404: error_response("NOT_FOUND")},
    )
    def delete(self, request: Request, settlement_id: str, line_id: str) -> Response:
        found = _managed(settlement_id)
        done = settlements.remove_manual(found.pk, line_id, user=request.user, actor=actor(request))
        return Response(plain(_shown(request, done)))


class SettlementNoticeWaiverView(_Action):
    @extend_schema(
        operation_id="payrollSettlementsNoticeWaiver",
        summary="Waive (or charge again) the notice shortfall of this settlement",
        request=_shape(
            "PayrollSettlementWaiver",
            waived=serializers.BooleanField(),
            reason=serializers.CharField(required=False),
        ),
        responses={200: _Settlement, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request, settlement_id: str) -> Response:
        found = _managed(settlement_id)
        done = settlements.set_notice_waiver(
            found.pk, body(request), user=request.user, actor=actor(request)
        )
        return Response(plain(_shown(request, done)))


class SettlementSubmitView(_Action):
    @extend_schema(
        operation_id="payrollSettlementsSubmit",
        summary="Ask for approval",
        request=None,
        responses={
            200: _Settlement,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, settlement_id: str) -> Response:
        found = _managed(settlement_id)
        done = settlements.submit(found.pk, user=request.user, actor=actor(request))
        return Response(plain(_shown(request, done)))


class SettlementCancelView(_Action):
    @extend_schema(
        operation_id="payrollSettlementsCancel",
        summary="Cancel a draft or submitted settlement",
        request=None,
        responses={200: _Settlement, 409: error_response("STATE_INVALID")},
    )
    def post(self, request: Request, settlement_id: str) -> Response:
        found = _managed(settlement_id)
        done = settlements.cancel(found.pk, user=request.user, actor=actor(request))
        return Response(plain(_shown(request, done)))


class SettlementPayView(_Action):
    @extend_schema(
        operation_id="payrollSettlementsPay",
        summary="Record that an approved settlement was paid",
        request=_shape(
            "PayrollSettlementPaid",
            method=serializers.CharField(),
            paid_on=serializers.DateField(),
            reference=serializers.CharField(required=False),
        ),
        responses={
            200: _Settlement,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, settlement_id: str) -> Response:
        found = _managed(settlement_id)
        done = settlements.mark_paid(
            found.pk, body(request), user=request.user, actor=actor(request)
        )
        return Response(plain(_shown(request, done)))


class SettlementApproveView(_Settlements):
    access = RequiresPermission(SALARY_APPROVE)

    @extend_schema(
        operation_id="payrollSettlementsApprove",
        summary="Approve a submitted settlement (a second person); freezes its inputs",
        request=_Note,
        responses={
            200: _Settlement,
            403: error_response("OWN_SETTLEMENT"),
            409: error_response("SAME_PERSON or STATE_INVALID"),
        },
    )
    def post(self, request: Request, settlement_id: str) -> Response:
        found = _managed(settlement_id)
        data = body(request)
        config.unknown_fields(data, {"note"})
        done = settlements.approve(
            found.pk, user=request.user, note=data.get("note") or "", actor=actor(request)
        )
        return Response(plain(_shown(request, done)))


class SettlementRejectView(_Settlements):
    access = RequiresPermission(SALARY_APPROVE)

    @extend_schema(
        operation_id="payrollSettlementsReject",
        summary="Send a submitted settlement back to draft (a note is required)",
        request=_Note,
        responses={200: _Settlement, 409: error_response("SAME_PERSON or STATE_INVALID")},
    )
    def post(self, request: Request, settlement_id: str) -> Response:
        found = _managed(settlement_id)
        data = body(request)
        config.unknown_fields(data, {"note"})
        done = settlements.reject(
            found.pk, user=request.user, note=data.get("note") or "", actor=actor(request)
        )
        return Response(plain(_shown(request, done)))


class SettlementPdfView(_Settlements):
    access = AUTHENTICATED  # same rule as the detail

    @extend_schema(
        operation_id="payrollSettlementsPdf",
        summary="The printable final settlement statement",
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, settlement_id: str) -> Any:
        found = _viewable(request, settlement_id)
        record(
            module="payroll",
            action="settlement.statement",
            entity_type="payroll.final_settlement",
            entity_id=found.pk,
            actor=actor(request),
            security=True,
        )
        return settlement_pdf.blocks.pdf_response(
            settlement_pdf.render(found), settlement_pdf.filename(found)
        )


class MySettlementView(_Settlements):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="payrollMySettlement",
        summary="Your own final settlement, once it is approved",
        responses={200: _Settlement, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request) -> Response:
        found = settlements.own_statement(request.user)
        if found is None:
            raise NotFound("You have no approved final settlement.")
        return Response(plain(_shown(request, found)))


class MySettlementPdfView(_Settlements):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="payrollMySettlementPdf",
        summary="Your own final settlement statement as a PDF",
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request) -> Any:
        found = settlements.own_statement(request.user)
        if found is None:
            raise NotFound("You have no approved final settlement.")
        return settlement_pdf.blocks.pdf_response(
            settlement_pdf.render(found), settlement_pdf.filename(found)
        )


# --- payment files ------------------------------------------------------------------------------


class SettlementPaymentFilesView(_Settlements):
    access = {"GET": RequiresPermission(PAYMENT_EXPORT), "POST": RequiresPermission(PAYMENT_EXPORT)}

    @extend_schema(
        operation_id="payrollSettlementPaymentFilesList",
        summary="Payment files made from a final settlement",
        responses={200: OpenApiTypes.OBJECT},
    )
    def get(self, request: Request, settlement_id: str) -> Response:
        found = _managed(settlement_id)
        return Response(plain([export_body(e) for e in payment_export.settlement_exports(found)]))

    @extend_schema(
        operation_id="payrollSettlementPaymentFilesCreate",
        summary="Make a payment file of an approved settlement with an existing layout",
        request=_shape("PayrollSettlementPaymentFileRequest", layout_id=serializers.UUIDField()),
        responses={
            201: OpenApiTypes.OBJECT,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
        },
    )
    def post(self, request: Request, settlement_id: str) -> Response:
        found = _managed(settlement_id)
        data = body(request)
        config.unknown_fields(data, {"layout_id"})
        made = payment_export.export_settlement(
            found.pk, data.get("layout_id"), user=request.user, actor=actor(request)
        )
        return Response(plain(export_body(made)), status=201)


class SettlementPaymentFileDownloadView(_Settlements):
    access = RequiresPermission(PAYMENT_EXPORT)

    @extend_schema(
        operation_id="payrollSettlementPaymentFileDownload",
        summary="Download the payment file of a settlement again",
        responses={(200, "text/csv"): OpenApiTypes.BINARY, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, settlement_id: str, export_id: str) -> Any:
        made = payment_export.get_settlement_export(settlement_id, export_id)
        if made is None or made.file_id is None:
            raise NotFound("Payment file not found.")
        response = files.attachment_response(
            files.open_for_download(str(made.file_id), request.user, read_content=False),
            content_type="text/csv" if made.filename.endswith(".csv") else "text/plain",
        )
        response["Content-Disposition"] = f'attachment; filename="{made.filename}"'
        return response
