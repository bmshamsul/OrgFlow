"""HTTP API for expense claims, categories, settings and reimbursements.

``/finance/expenses/me/...`` routes need ``finance.expense.create`` and act on the caller's own
claims only. The other routes work on claims of employees in the caller's scope for the route's
permission; a claim outside the scope is reported as not found (authorization-model.md 4).
"""

from collections.abc import Mapping
from decimal import Decimal
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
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
from orgflow.modules.accounts.interface import actor, in_scope_or_404, scope, user_labels
from orgflow.modules.finance import base, bodies, categories, claims, payments, pdfdocs, selectors
from orgflow.modules.finance.models import ExpenseCategory, ExpenseClaim, Reimbursement
from orgflow.modules.modules.interface import AUTHENTICATED, DeclaredAPIView, RequiresPermission

CREATE = "finance.expense.create"
VIEW = "finance.expense.view"
CATEGORY_MANAGE = "finance.category.manage"
PAY = "finance.reimbursement.manage"
STATUSES = [c for c, _ in ExpenseClaim.Status.choices]

_Obj = serializers.DictField()
_Category = inline_serializer(
    "ExpenseCategory",
    {
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "code": serializers.CharField(),
        "is_active": serializers.BooleanField(),
        "requires_receipt_above": serializers.DecimalField(
            max_digits=12, decimal_places=2, allow_null=True
        ),
        "daily_limit": serializers.DecimalField(max_digits=12, decimal_places=2, allow_null=True),
        "monthly_limit": serializers.DecimalField(max_digits=12, decimal_places=2, allow_null=True),
        "in_use": serializers.BooleanField(),
    },
)
_CategoryWrite = inline_serializer(
    "ExpenseCategoryWrite",
    {
        "name": serializers.CharField(required=False),
        "code": serializers.CharField(required=False),
        "is_active": serializers.BooleanField(required=False),
        "requires_receipt_above": serializers.DecimalField(
            max_digits=12, decimal_places=2, required=False, allow_null=True
        ),
        "daily_limit": serializers.DecimalField(
            max_digits=12, decimal_places=2, required=False, allow_null=True
        ),
        "monthly_limit": serializers.DecimalField(
            max_digits=12, decimal_places=2, required=False, allow_null=True
        ),
    },
)
_Settings = inline_serializer(
    "FinanceSettings",
    {
        "large_claim_threshold": serializers.DecimalField(
            max_digits=14, decimal_places=2, allow_null=True
        )
    },
)
_Claim = inline_serializer(
    "ExpenseClaim",
    {
        "id": serializers.UUIDField(),
        "number": serializers.CharField(),
        "employee": _Obj,
        "title": serializers.CharField(),
        "notes": serializers.CharField(),
        "status": serializers.CharField(),
        "total": serializers.DecimalField(max_digits=14, decimal_places=2),
        "netted_amount": serializers.DecimalField(max_digits=14, decimal_places=2),
        "due": serializers.DecimalField(max_digits=14, decimal_places=2),
        "currency": serializers.CharField(),
        "department": serializers.DictField(allow_null=True),
        "branch": serializers.DictField(allow_null=True),
        "items": serializers.ListField(child=serializers.DictField()),
        "over_budget": serializers.BooleanField(),
        "submitted_at": serializers.DateTimeField(allow_null=True),
        "approved_at": serializers.DateTimeField(allow_null=True),
        "reimbursed_at": serializers.DateTimeField(allow_null=True),
        "approval_request_id": serializers.UUIDField(allow_null=True),
        "resubmission_of": serializers.UUIDField(allow_null=True),
        "created_at": serializers.DateTimeField(),
        "can_edit": serializers.BooleanField(),
        "can_cancel": serializers.BooleanField(),
        "can_resubmit": serializers.BooleanField(),
        "can_pay": serializers.BooleanField(),
        "budget_warnings": serializers.ListField(child=serializers.DictField(), required=False),
        "limit_warnings": serializers.ListField(child=serializers.DictField(), required=False),
        "history": serializers.ListField(child=serializers.DictField(), required=False),
        "payment": serializers.DictField(allow_null=True, required=False),
    },
)
_ItemWrite = inline_serializer(
    "ExpenseItemWrite",
    {
        "id": serializers.UUIDField(required=False),
        "date": serializers.DateField(),
        "category_id": serializers.UUIDField(),
        "description": serializers.CharField(),
        "amount": serializers.DecimalField(max_digits=12, decimal_places=2),
        "budget_id": serializers.UUIDField(required=False, allow_null=True),
        "receipt_file_id": serializers.UUIDField(required=False, allow_null=True),
    },
)
_ClaimWrite = inline_serializer(
    "ExpenseClaimWrite",
    {
        "title": serializers.CharField(required=False),
        "notes": serializers.CharField(required=False),
        "items": serializers.ListField(child=_ItemWrite, required=False),
        "submit": serializers.BooleanField(required=False),
    },
)
_PayBody = inline_serializer(
    "ReimbursementPay",
    {
        "claim_ids": serializers.ListField(child=serializers.UUIDField()),
        "paid_on": serializers.DateField(required=False),
        "method": serializers.ChoiceField(choices=list(base.METHODS)),
        "reference": serializers.CharField(required=False),
        "note": serializers.CharField(required=False),
    },
)
_Payment = inline_serializer(
    "Reimbursement",
    {
        "id": serializers.UUIDField(),
        "paid_on": serializers.DateField(),
        "method": serializers.CharField(),
        "reference": serializers.CharField(),
        "note": serializers.CharField(),
        "total": serializers.DecimalField(max_digits=14, decimal_places=2),
        "currency": serializers.CharField(),
        "paid_by": _Obj,
        "partial": serializers.BooleanField(required=False),
        "lines": serializers.ListField(child=serializers.DictField(), required=False),
    },
)

_ACTION_RESPONSES = {
    200: _Claim,
    400: error_response("VALIDATION_ERROR"),
    404: error_response("NOT_FOUND"),
    409: error_response("STATE_INVALID"),
}


class _View(DeclaredAPIView):
    module = "finance"


# --- categories and settings ------------------------------------------------------------------


class _Expenses(_View):
    feature = base.EXPENSES


class CategoryListView(_Expenses):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(CATEGORY_MANAGE)}

    @extend_schema(
        operation_id="financeCategoriesList",
        summary="Expense categories (inactive ones only for managers)",
        parameters=params(
            ("include_inactive", bool, "Include inactive categories (managers only)")
        ),
        responses={200: _Category.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"include_inactive"})
        include = (
            bool_param(found, "include_inactive") and not scope(request, CATEGORY_MANAGE).empty
        )
        return Response(
            plain([bodies.category_body(c) for c in selectors.categories(include_inactive=include)])
        )

    @extend_schema(
        operation_id="financeCategoriesCreate",
        summary="Create an expense category",
        request=_CategoryWrite,
        responses={
            201: _Category,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        made = categories.create_category(body(request), actor=actor(request))
        return Response(plain(bodies.category_body(made, used=False)), status=201)


class CategoryDetailView(_Expenses):
    access = {
        "GET": AUTHENTICATED,
        "PATCH": RequiresPermission(CATEGORY_MANAGE),
        "DELETE": RequiresPermission(CATEGORY_MANAGE),
    }

    @staticmethod
    def _found(category_id: str) -> ExpenseCategory:
        try:
            found = ExpenseCategory.objects.filter(pk=category_id).first()
        except (ValueError, TypeError, DjangoValidationError):
            found = None
        if found is None:
            raise NotFound("Expense category not found.")
        return found

    @extend_schema(
        operation_id="financeCategoriesGet",
        summary="One expense category",
        responses={200: _Category, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, category_id: str) -> Response:
        found = self._found(category_id)
        if not found.is_active and scope(request, CATEGORY_MANAGE).empty:
            raise NotFound("Expense category not found.")
        return Response(plain(bodies.category_body(found)))

    @extend_schema(
        operation_id="financeCategoriesUpdate",
        summary="Change an expense category",
        request=_CategoryWrite,
        responses={
            200: _Category,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, category_id: str) -> Response:
        updated = categories.update_category(category_id, body(request), actor=actor(request))
        return Response(plain(bodies.category_body(updated)))

    @extend_schema(
        operation_id="financeCategoriesDelete",
        summary="Delete a category that was never used",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("DEPENDENCY_VIOLATION"),
        },
    )
    def delete(self, request: Request, category_id: str) -> Response:
        categories.delete_category(category_id, actor=actor(request))
        return Response(status=204)


class SettingsView(_Expenses):
    access = RequiresPermission(CATEGORY_MANAGE)

    @extend_schema(
        operation_id="financeSettingsGet",
        summary="Finance settings",
        responses={200: _Settings},
    )
    def get(self, request: Request) -> Response:
        return Response(
            plain({"large_claim_threshold": categories.get_settings().large_claim_threshold})
        )

    @extend_schema(
        operation_id="financeSettingsUpdate",
        summary="Change Finance settings (the amount above which claims go to the head too)",
        request=_Settings,
        responses={200: _Settings, 400: error_response("VALIDATION_ERROR")},
    )
    def patch(self, request: Request) -> Response:
        updated = categories.update_settings(body(request), actor=actor(request))
        return Response(plain({"large_claim_threshold": updated.large_claim_threshold}))


# --- my claims --------------------------------------------------------------------------------


def _reload(claim: ExpenseClaim) -> ExpenseClaim:
    found = claims.get_claim(claim.pk)
    if found is None:
        raise NotFound("Expense claim not found.")
    return found


def _detail(request: Request, claim: ExpenseClaim, *, as_owner: bool) -> dict[str, Any]:
    found = _reload(claim)
    shown = bodies.prepare_claims([found])
    out: dict[str, Any] = plain(
        bodies.claim_body(
            found,
            shown,
            viewer_employee_id=base.employee_id_of(request.user),
            as_owner=as_owner,
            pay_scope=scope(request, PAY),
            detail=True,
        )
    )
    return out


def _page(request: Request, view: Any, queryset: Any, *, as_owner: bool) -> Response:
    holder: dict[str, Any] = {}

    def prepare(rows: list[ExpenseClaim]) -> None:
        holder["shown"] = bodies.prepare_claims(rows)
        holder["pay"] = scope(request, PAY)

    def serialize(c: ExpenseClaim) -> dict[str, Any]:
        out: dict[str, Any] = plain(
            bodies.claim_body(
                c,
                holder["shown"],
                viewer_employee_id=base.employee_id_of(request.user),
                as_owner=as_owner,
                pay_scope=holder["pay"],
            )
        )
        return out

    return page(request, view, queryset, serialize, prepare)


class _Me(_Expenses):
    access = RequiresPermission(CREATE)


def _own_or_404(request: Request, claim_id: str) -> ExpenseClaim:
    found = claims.get_claim(claim_id)
    in_scope_or_404(
        found is not None and found.employee_id == getattr(request.user, "employee_id", None),
        "Expense claim not found.",
    )
    if found is None:
        raise NotFound("Not found.")
    return found


class MyListView(_Me):
    @extend_schema(
        operation_id="financeExpensesMyList",
        summary="My expense claims",
        parameters=PAGE_DOC + params(("status", str, "A status")),
        responses={200: paged("ExpenseClaimPage", _Claim)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"status"})
        queryset = selectors.claims().filter(employee_id=base.employee_id_of(request.user))
        if found.get("status"):
            queryset = queryset.filter(status=choice_param(found, "status", STATUSES, ""))
        return _page(request, self, queryset, as_owner=True)

    @extend_schema(
        operation_id="financeExpensesMyCreate",
        summary="Make an expense claim (a draft, or sent at once with submit=true)",
        request=_ClaimWrite,
        responses={201: _Claim, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        data = dict(body(request))
        submit = data.pop("submit", False) is True
        made = (
            claims.create_and_submit(data, user=request.user)
            if submit
            else claims.create_draft(data, user=request.user)
        )
        return Response(_detail(request, made, as_owner=True), status=201)


class MyDetailView(_Me):
    @extend_schema(
        operation_id="financeExpensesMyGet",
        summary="One of my claims",
        responses={200: _Claim, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, claim_id: str) -> Response:
        return Response(_detail(request, _own_or_404(request, claim_id), as_owner=True))

    @extend_schema(
        operation_id="financeExpensesMyUpdate",
        summary="Change my draft (items listed with an id are changed, others added, "
        "missing ones removed)",
        request=_ClaimWrite,
        responses=_ACTION_RESPONSES,
    )
    def patch(self, request: Request, claim_id: str) -> Response:
        _own_or_404(request, claim_id)
        data = dict(body(request))
        data.pop("submit", None)
        updated = claims.update_draft(claim_id, data, user=request.user)
        return Response(_detail(request, updated, as_owner=True))

    @extend_schema(
        operation_id="financeExpensesMyDelete",
        summary="Delete my draft",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def delete(self, request: Request, claim_id: str) -> Response:
        _own_or_404(request, claim_id)
        claims.delete_draft(claim_id, user=request.user)
        return Response(status=204)


class MyPdfView(_Me):
    @extend_schema(
        operation_id="financeExpensesMyPdf",
        summary="One of my claims as a printable PDF",
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, claim_id: str) -> HttpResponse:
        found = _own_or_404(request, claim_id)
        name = pdfdocs.filename("expense-claim", found.number, found.pk)
        return pdfdocs.blocks.pdf_response(pdfdocs.render_claim(found), name)


class _Action(_Me):
    def _run(self, request: Request, claim_id: str, action: Any) -> Response:
        _own_or_404(request, claim_id)
        result = action(claim_id, user=request.user)
        return Response(_detail(request, result, as_owner=True))


class MySubmitView(_Action):
    @extend_schema(
        operation_id="financeExpensesMySubmit",
        summary="Send my draft for approval",
        request=None,
        responses=_ACTION_RESPONSES,
    )
    def post(self, request: Request, claim_id: str) -> Response:
        return self._run(request, claim_id, claims.submit_claim)


class MyCancelView(_Action):
    @extend_schema(
        operation_id="financeExpensesMyCancel",
        summary="Withdraw my draft or waiting claim",
        request=None,
        responses=_ACTION_RESPONSES,
    )
    def post(self, request: Request, claim_id: str) -> Response:
        return self._run(request, claim_id, claims.cancel)


class MyResubmitView(_Me):
    @extend_schema(
        operation_id="financeExpensesMyResubmit",
        summary="Apply again after a rejection (a new draft linked to the old claim)",
        request=_ClaimWrite,
        responses={**_ACTION_RESPONSES, 201: _Claim},
    )
    def post(self, request: Request, claim_id: str) -> Response:
        _own_or_404(request, claim_id)
        data = dict(body(request)) if request.data else {}
        made = claims.resubmit(claim_id, data, user=request.user)
        return Response(_detail(request, made, as_owner=True), status=201)


# --- claims in scope --------------------------------------------------------------------------


class _Scoped(_Expenses):
    access = RequiresPermission(VIEW)


def _filtered(queryset: Any, found: Mapping[str, str]) -> Any:
    for name, lookup in (
        ("employee", "employee_id"),
        ("department", "employee__department_id"),
        ("branch", "employee__branch_id"),
    ):
        value = uuid_param(found, name)
        if value is not None:
            queryset = queryset.filter(**{lookup: value})
    if found.get("q"):
        from django.db.models import Q

        text = found["q"].strip()[:100]
        queryset = queryset.filter(Q(number__icontains=text) | Q(title__icontains=text))
    return queryset


_LIST_PARAMS = params(
    ("status", str, "A status"),
    ("employee", str, "Employee ID"),
    ("department", str, "Department ID"),
    ("branch", str, "Branch ID"),
    ("over_budget", bool, "Only claims flagged as over budget"),
    ("q", str, "Part of the number or title"),
)


class ListView(_Scoped):
    @extend_schema(
        operation_id="financeExpensesList",
        summary="Expense claims of the people I may see (never drafts)",
        parameters=PAGE_DOC + _LIST_PARAMS,
        responses={200: paged("ExpenseClaimScopedPage", _Claim)},
    )
    def get(self, request: Request) -> Response:
        found = query(
            request,
            PAGE_PARAMS | {"status", "employee", "department", "branch", "over_budget", "q"},
        )
        queryset = selectors.scoped_claims(selectors.claims(), scope(request, VIEW))
        if found.get("status"):
            queryset = queryset.filter(status=choice_param(found, "status", STATUSES, ""))
        if bool_param(found, "over_budget"):
            queryset = queryset.filter(over_budget=True)
        return _page(request, self, _filtered(queryset, found), as_owner=False)


def _viewable_or_404(request: Request, code: str, claim_id: str) -> ExpenseClaim:
    found = claims.get_claim(claim_id)
    in_scope_or_404(
        found is not None
        and found.status != ExpenseClaim.Status.DRAFT
        and scope(request, code).contains_employee(found.employee),
        "Expense claim not found.",
    )
    if found is None:
        raise NotFound("Not found.")
    return found


class DetailView(_Scoped):
    @extend_schema(
        operation_id="financeExpensesGet",
        summary="A claim of someone I may see",
        responses={200: _Claim, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, claim_id: str) -> Response:
        found = _viewable_or_404(request, VIEW, claim_id)
        return Response(_detail(request, found, as_owner=False))


class PdfView(_Scoped):
    @extend_schema(
        operation_id="financeExpensesPdf",
        summary="A claim of someone I may see as a printable PDF",
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, claim_id: str) -> HttpResponse:
        found = _viewable_or_404(request, VIEW, claim_id)
        name = pdfdocs.filename("expense-claim", found.number, found.pk)
        return pdfdocs.blocks.pdf_response(pdfdocs.render_claim(found), name)


# --- reimbursements ---------------------------------------------------------------------------


class _PayView(_View):
    feature = base.REIMBURSEMENTS
    access = RequiresPermission(PAY)


class PayableView(_PayView):
    @extend_schema(
        operation_id="financeReimbursementsPayable",
        summary="Approved claims waiting to be paid, oldest first",
        parameters=PAGE_DOC
        + params(
            ("employee", str, "Employee ID"),
            ("department", str, "Department ID"),
            ("branch", str, "Branch ID"),
            ("q", str, "Part of the number or title"),
        ),
        responses={200: paged("PayableClaimPage", _Claim)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"employee", "department", "branch", "q"})
        queryset = selectors.scoped_claims(selectors.claims(), scope(request, PAY)).filter(
            status=ExpenseClaim.Status.APPROVED
        )
        return _page(
            request, self, _filtered(queryset, found).order_by("approved_at", "id"), as_owner=False
        )


def _payment_scope(request: Request) -> Any:
    return scope(request, PAY)


def _visible_payment(
    request: Request, payment: Reimbursement, names: Mapping[Any, str] | None = None
) -> dict[str, Any]:
    reach = _payment_scope(request)
    lines = [ln for ln in payment.lines.all() if reach.contains_employee(ln.claim.employee)]
    data = bodies.payment_body(payment, names)
    data["lines"] = [x for x in data["lines"] if x["claim_id"] in {ln.claim_id for ln in lines}]
    data["partial"] = len(lines) != len(payment.lines.all())
    if data["partial"]:
        data["total"] = sum((ln.amount for ln in lines), Decimal("0.00"))
    out: dict[str, Any] = plain(data)
    return out


class PaymentListView(_PayView):
    @extend_schema(
        operation_id="financeReimbursementsList",
        summary="Payments of claims of the people I may see",
        parameters=PAGE_DOC,
        responses={200: paged("ReimbursementPage", _Payment)},
    )
    def get(self, request: Request) -> Response:
        query(request, PAGE_PARAMS)
        reach = _payment_scope(request)
        queryset = selectors.reimbursements()
        if not reach.all:
            queryset = queryset.filter(
                lines__claim__in=ExpenseClaim.objects.filter(reach.employee_q("employee__"))
            ).distinct()
        holder: dict[str, Any] = {}

        def prepare(rows: list[Reimbursement]) -> None:
            holder["names"] = user_labels({p.paid_by_id for p in rows})

        return page(
            request,
            self,
            queryset,
            lambda p: _visible_payment(request, p, holder["names"]),
            prepare,
        )

    @extend_schema(
        operation_id="financeReimbursementsPay",
        summary="Pay approved claims (cash, bank or mobile)",
        request=_PayBody,
        responses={
            201: _Payment,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request) -> Response:
        data = body(request)
        ids = data.get("claim_ids")
        if not isinstance(ids, list):
            raise base.fail("claim_ids", "INVALID", "Choose the claims to pay.")
        if len(ids) > payments.MAX_BATCH:
            raise base.fail(
                "claim_ids", "INVALID", f"Choose up to {payments.MAX_BATCH} different claims."
            )
        reach = _payment_scope(request)
        for claim_id in ids:
            found = claims.get_claim(claim_id)
            in_scope_or_404(
                found is not None
                and found.status != ExpenseClaim.Status.DRAFT
                and reach.contains_employee(found.employee),
                "Expense claim not found.",
            )
        made = payments.pay_claims(ids, data, user=request.user)
        fresh = selectors.reimbursements().get(pk=made.pk)
        return Response(_visible_payment(request, fresh), status=201)


class PaymentDetailView(_PayView):
    @extend_schema(
        operation_id="financeReimbursementsGet",
        summary="One payment",
        responses={200: _Payment, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, payment_id: str) -> Response:
        try:
            found = selectors.reimbursements().filter(pk=payment_id).first()
        except (ValueError, TypeError, DjangoValidationError):
            found = None
        reach = _payment_scope(request)
        in_scope_or_404(
            found is not None
            and any(reach.contains_employee(ln.claim.employee) for ln in found.lines.all()),
            "Payment not found.",
        )
        if found is None:
            raise NotFound("Not found.")
        return Response(_visible_payment(request, found))


class PaymentPdfView(_PayView):
    @extend_schema(
        operation_id="financeReimbursementsPdf",
        summary="A payment as a printable payment voucher (PDF)",
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, payment_id: str) -> HttpResponse:
        try:
            found = selectors.reimbursements().filter(pk=payment_id).first()
        except (ValueError, TypeError, DjangoValidationError):
            found = None
        reach = _payment_scope(request)
        lines = (
            [ln for ln in found.lines.all() if reach.contains_employee(ln.claim.employee)]
            if found is not None
            else []
        )
        in_scope_or_404(found is not None and bool(lines), "Payment not found.")
        if found is None:
            raise NotFound("Not found.")
        paid_by = user_labels([found.paid_by_id]).get(found.paid_by_id, "")
        content = pdfdocs.render_voucher(found, lines, paid_by)
        return pdfdocs.blocks.pdf_response(
            content, f"payment-voucher-{pdfdocs.voucher_number(found)}.pdf"
        )
