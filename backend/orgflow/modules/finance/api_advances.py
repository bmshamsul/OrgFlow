"""HTTP API for advances. ``/finance/advances/me/...`` needs ``finance.advance.create`` and acts on
the caller's own advances; the other routes work on advances of employees in the caller's scope for
the route's permission (anyone else's advance is reported as not found)."""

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
    page,
    paged,
    params,
    plain,
    query,
    uuid_param,
)
from orgflow.common.errors import NotFound
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import in_scope_or_404, scope
from orgflow.modules.finance import advances, base, bodies, pdfdocs, selectors
from orgflow.modules.finance.models import Advance
from orgflow.modules.modules.interface import DeclaredAPIView, RequiresPermission

CREATE = "finance.advance.create"
VIEW = "finance.advance.view"
MANAGE = "finance.advance.manage"
STATUSES = [c for c, _ in Advance.Status.choices]

_Advance = inline_serializer(
    "Advance",
    {
        "id": serializers.UUIDField(),
        "number": serializers.CharField(),
        "employee": serializers.DictField(),
        "purpose": serializers.CharField(),
        "amount": serializers.DecimalField(max_digits=14, decimal_places=2),
        "currency": serializers.CharField(),
        "requested_on": serializers.DateField(),
        "expected_settlement_on": serializers.DateField(),
        "status": serializers.CharField(),
        "repaid": serializers.DecimalField(max_digits=14, decimal_places=2),
        "outstanding": serializers.DecimalField(max_digits=14, decimal_places=2),
        "overdue": serializers.BooleanField(),
        "paid_on": serializers.DateField(allow_null=True),
        "method": serializers.CharField(),
        "reference": serializers.CharField(),
        "approval_request_id": serializers.UUIDField(allow_null=True),
        "resubmission_of": serializers.UUIDField(allow_null=True),
        "created_at": serializers.DateTimeField(),
        "can_cancel": serializers.BooleanField(),
        "can_resubmit": serializers.BooleanField(),
        "can_pay": serializers.BooleanField(),
        "can_repay": serializers.BooleanField(),
        "paid_by": serializers.DictField(allow_null=True, required=False),
        "repayments": serializers.ListField(child=serializers.DictField(), required=False),
        "history": serializers.ListField(child=serializers.DictField(), required=False),
    },
)
_Write = inline_serializer(
    "AdvanceWrite",
    {
        "purpose": serializers.CharField(required=False),
        "amount": serializers.DecimalField(max_digits=14, decimal_places=2, required=False),
        "expected_settlement_on": serializers.DateField(required=False),
    },
)
_PayBody = inline_serializer(
    "AdvancePay",
    {
        "paid_on": serializers.DateField(required=False),
        "method": serializers.ChoiceField(choices=list(base.METHODS)),
        "reference": serializers.CharField(required=False),
    },
)
_Repay = inline_serializer(
    "AdvanceRepay",
    {
        "amount": serializers.DecimalField(max_digits=14, decimal_places=2),
        "date": serializers.DateField(required=False),
        "method": serializers.ChoiceField(choices=list(base.METHODS)),
        "note": serializers.CharField(required=False),
    },
)
_Settle = inline_serializer("AdvanceSettle", {"claim_id": serializers.UUIDField()})
_ACTIONS = {
    200: _Advance,
    400: error_response("VALIDATION_ERROR"),
    403: error_response("PERMISSION_DENIED"),
    404: error_response("NOT_FOUND"),
    409: error_response("STATE_INVALID"),
}


class _View(DeclaredAPIView):
    module = "finance"
    feature = base.ADVANCES


def _detail(request: Request, advance_id: Any, *, as_owner: bool) -> dict[str, Any]:
    found = advances.get_advance(advance_id)
    if found is None:
        raise NotFound("Advance not found.")
    again = frozenset({found.pk}) if found.resubmissions.exists() else frozenset()
    out: dict[str, Any] = plain(
        bodies.advance_body(
            found,
            viewer_employee_id=base.employee_id_of(request.user),
            as_owner=as_owner,
            manage_scope=scope(request, MANAGE),
            resubmitted=again,
            detail=True,
        )
    )
    return out


def _page(request: Request, view: Any, queryset: Any, *, as_owner: bool) -> Response:
    holder: dict[str, Any] = {}

    def prepare(rows: list[Advance]) -> None:
        holder["again"] = frozenset(
            Advance.objects.filter(resubmission_of_id__in=[a.pk for a in rows]).values_list(
                "resubmission_of_id", flat=True
            )
        )
        holder["manage"] = scope(request, MANAGE)
        holder["today"] = base.today()

    def serialize(a: Advance) -> dict[str, Any]:
        out: dict[str, Any] = plain(
            bodies.advance_body(
                a,
                viewer_employee_id=base.employee_id_of(request.user),
                as_owner=as_owner,
                manage_scope=holder["manage"],
                resubmitted=holder["again"],
                today=holder["today"],
            )
        )
        return out

    return page(request, view, queryset, serialize, prepare)


class _Me(_View):
    access = RequiresPermission(CREATE)


def _own_or_404(request: Request, advance_id: str) -> Advance:
    found = advances.get_advance(advance_id)
    in_scope_or_404(
        found is not None and found.employee_id == getattr(request.user, "employee_id", None),
        "Advance not found.",
    )
    if found is None:
        raise NotFound("Not found.")
    return found


class MyListView(_Me):
    @extend_schema(
        operation_id="financeAdvancesMyList",
        summary="My advances",
        parameters=PAGE_DOC + params(("status", str, "A status")),
        responses={200: paged("AdvancePage", _Advance)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"status"})
        queryset = selectors.advances().filter(employee_id=base.employee_id_of(request.user))
        if found.get("status"):
            queryset = queryset.filter(status=choice_param(found, "status", STATUSES, ""))
        return _page(request, self, queryset, as_owner=True)

    @extend_schema(
        operation_id="financeAdvancesMyCreate",
        summary="Ask for an advance (it goes for approval at once)",
        request=_Write,
        responses={201: _Advance, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        made = advances.request_advance(body(request), user=request.user)
        return Response(_detail(request, made.pk, as_owner=True), status=201)


class MyDetailView(_Me):
    @extend_schema(
        operation_id="financeAdvancesMyGet",
        summary="One of my advances",
        responses={200: _Advance, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, advance_id: str) -> Response:
        found = _own_or_404(request, advance_id)
        return Response(_detail(request, found.pk, as_owner=True))


class MyPdfView(_Me):
    @extend_schema(
        operation_id="financeAdvancesMyPdf",
        summary="One of my advances as a printable PDF",
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, advance_id: str) -> HttpResponse:
        found = _own_or_404(request, advance_id)
        name = pdfdocs.filename("cash-advance", found.number, found.pk)
        return pdfdocs.blocks.pdf_response(pdfdocs.render_advance(found), name)


class MyCancelView(_Me):
    @extend_schema(
        operation_id="financeAdvancesMyCancel",
        summary="Withdraw my advance (before it is paid)",
        request=None,
        responses=_ACTIONS,
    )
    def post(self, request: Request, advance_id: str) -> Response:
        _own_or_404(request, advance_id)
        done = advances.cancel_advance(advance_id, user=request.user)
        return Response(_detail(request, done.pk, as_owner=True))


class MyResubmitView(_Me):
    @extend_schema(
        operation_id="financeAdvancesMyResubmit",
        summary="Apply again after a rejection (a new advance linked to the old one)",
        request=_Write,
        responses={**_ACTIONS, 201: _Advance},
    )
    def post(self, request: Request, advance_id: str) -> Response:
        _own_or_404(request, advance_id)
        data = dict(body(request)) if request.data else {}
        made = advances.resubmit_advance(advance_id, data, user=request.user)
        return Response(_detail(request, made.pk, as_owner=True), status=201)


# --- advances in scope ------------------------------------------------------------------------


class ListView(_View):
    access = RequiresPermission(VIEW)

    @extend_schema(
        operation_id="financeAdvancesList",
        summary="Advances of the people I may see",
        parameters=PAGE_DOC
        + params(
            ("status", str, "A status"),
            ("employee", str, "Employee ID"),
            ("department", str, "Department ID"),
            ("branch", str, "Branch ID"),
            ("overdue", bool, "Only advances past their settlement date with money outstanding"),
        ),
        responses={200: paged("AdvanceScopedPage", _Advance)},
    )
    def get(self, request: Request) -> Response:
        found = query(
            request, PAGE_PARAMS | {"status", "employee", "department", "branch", "overdue"}
        )
        queryset = selectors.scoped_advances(selectors.advances(), scope(request, VIEW))
        if found.get("status"):
            queryset = queryset.filter(status=choice_param(found, "status", STATUSES, ""))
        for name, lookup in (
            ("employee", "employee_id"),
            ("department", "employee__department_id"),
            ("branch", "employee__branch_id"),
        ):
            value = uuid_param(found, name)
            if value is not None:
                queryset = queryset.filter(**{lookup: value})
        if bool_param(found, "overdue"):
            queryset = queryset.filter(
                status__in=[s.value for s in advances.OUTSTANDING],
                expected_settlement_on__lt=base.today(),
            )
        return _page(request, self, queryset, as_owner=False)


def _scoped_or_404(request: Request, code: str, advance_id: str) -> Advance:
    found = advances.get_advance(advance_id)
    in_scope_or_404(
        found is not None and scope(request, code).contains_employee(found.employee),
        "Advance not found.",
    )
    if found is None:
        raise NotFound("Not found.")
    return found


class DetailView(_View):
    access = RequiresPermission(VIEW)

    @extend_schema(
        operation_id="financeAdvancesGet",
        summary="An advance of someone I may see",
        responses={200: _Advance, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, advance_id: str) -> Response:
        found = _scoped_or_404(request, VIEW, advance_id)
        return Response(_detail(request, found.pk, as_owner=False))


class PdfView(_View):
    access = RequiresPermission(VIEW)

    @extend_schema(
        operation_id="financeAdvancesPdf",
        summary="An advance of someone I may see as a printable PDF",
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, advance_id: str) -> HttpResponse:
        found = _scoped_or_404(request, VIEW, advance_id)
        name = pdfdocs.filename("cash-advance", found.number, found.pk)
        return pdfdocs.blocks.pdf_response(pdfdocs.render_advance(found), name)


class _Manage(_View):
    access = RequiresPermission(MANAGE)


class PayView(_Manage):
    @extend_schema(
        operation_id="financeAdvancesPay",
        summary="Record that an approved advance was paid out",
        request=_PayBody,
        responses=_ACTIONS,
    )
    def post(self, request: Request, advance_id: str) -> Response:
        found = _scoped_or_404(request, MANAGE, advance_id)
        advances.pay_advance(found.pk, body(request), user=request.user)
        return Response(_detail(request, found.pk, as_owner=False))


class RepaymentView(_Manage):
    @extend_schema(
        operation_id="financeAdvancesRepay",
        summary="Record money given back against an advance",
        request=_Repay,
        responses=_ACTIONS,
    )
    def post(self, request: Request, advance_id: str) -> Response:
        found = _scoped_or_404(request, MANAGE, advance_id)
        advances.record_repayment(found.pk, body(request), user=request.user)
        return Response(_detail(request, found.pk, as_owner=False), status=201)


class SettleView(_Manage):
    @extend_schema(
        operation_id="financeAdvancesSettle",
        summary="Net an approved expense claim of the same person against the advance",
        request=_Settle,
        responses=_ACTIONS,
    )
    def post(self, request: Request, advance_id: str) -> Response:
        found = _scoped_or_404(request, MANAGE, advance_id)
        advances.settle_with_claim(found.pk, body(request).get("claim_id"), user=request.user)
        return Response(_detail(request, found.pk, as_owner=False))
