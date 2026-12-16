"""HTTP API for budgets. A budget belongs to a department, so a scope reaches it through its
departments; a budget outside the scope is reported as not found."""

import datetime as dt
from typing import Any

from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.api import (
    PAGE_DOC,
    PAGE_PARAMS,
    body,
    choice_param,
    page,
    paged,
    params,
    plain,
    query,
    uuid_param,
)
from orgflow.common.errors import InvalidFilter, NotFound
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import in_scope_or_404, scope
from orgflow.modules.finance import base, bodies, budgets, selectors
from orgflow.modules.finance.models import Budget
from orgflow.modules.modules.interface import DeclaredAPIView, RequiresPermission

VIEW = "finance.budget.view"
MANAGE = "finance.budget.manage"
STATUSES = [c for c, _ in Budget.Status.choices]

_Budget = inline_serializer(
    "Budget",
    {
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "department": serializers.DictField(),
        "owner": serializers.DictField(allow_null=True),
        "currency": serializers.CharField(),
        "start_date": serializers.DateField(),
        "end_date": serializers.DateField(),
        "status": serializers.CharField(),
        "allocated": serializers.DecimalField(max_digits=14, decimal_places=2),
        "spent": serializers.DecimalField(max_digits=14, decimal_places=2),
        "committed": serializers.DecimalField(max_digits=14, decimal_places=2),
        "remaining": serializers.DecimalField(max_digits=14, decimal_places=2),
        "percent": serializers.DecimalField(max_digits=7, decimal_places=1, allow_null=True),
        "state": serializers.CharField(),
        "lines": serializers.ListField(child=serializers.DictField()),
        "created_at": serializers.DateTimeField(),
        "revisions": serializers.ListField(child=serializers.DictField(), required=False),
    },
)
_BudgetWrite = inline_serializer(
    "BudgetWrite",
    {
        "name": serializers.CharField(required=False),
        "department_id": serializers.UUIDField(required=False),
        "owner_id": serializers.UUIDField(required=False, allow_null=True),
        "start_date": serializers.DateField(required=False),
        "end_date": serializers.DateField(required=False),
        "year": serializers.IntegerField(required=False),
        "from_month": serializers.IntegerField(required=False),
        "to_month": serializers.IntegerField(required=False),
        "status": serializers.CharField(required=False),
        "lines": serializers.ListField(child=serializers.DictField(), required=False),
    },
)
_LineWrite = inline_serializer(
    "BudgetLineWrite",
    {
        "category_id": serializers.UUIDField(required=False, allow_null=True),
        "allocated": serializers.DecimalField(max_digits=14, decimal_places=2),
        "reason": serializers.CharField(required=False),
    },
)


class _View(DeclaredAPIView):
    module = "finance"
    feature = base.BUDGETS


def _one(request: Request, code: str, budget_id: str) -> Budget:
    found = budgets.get_budget(budget_id)
    in_scope_or_404(
        found is not None and scope(request, code).contains_department(found.department_id),
        "Budget not found.",
    )
    if found is None:
        raise NotFound("Not found.")
    return found


def _detail(budget_id: Any) -> dict[str, Any]:
    fresh = budgets.get_budget(budget_id)
    if fresh is None:
        raise NotFound("Budget not found.")
    use = budgets.utilization_many([fresh])
    out: dict[str, Any] = plain(bodies.budget_body(fresh, use, detail=True))
    return out


class ListView(_View):
    access = {"GET": RequiresPermission(VIEW), "POST": RequiresPermission(MANAGE)}

    @extend_schema(
        operation_id="financeBudgetsList",
        summary="Budgets of the departments I may see, with what has been spent",
        parameters=PAGE_DOC
        + params(
            ("department", str, "Department ID"),
            ("status", str, "draft, active or closed"),
            ("on", str, "Only budgets whose period includes this date (YYYY-MM-DD)"),
        ),
        responses={200: paged("BudgetPage", _Budget)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"department", "status", "on"})
        queryset = selectors.scoped_budgets(selectors.budgets(), scope(request, VIEW))
        if found.get("status"):
            queryset = queryset.filter(status=choice_param(found, "status", STATUSES, ""))
        department = uuid_param(found, "department")
        if department is not None:
            queryset = queryset.filter(department_id=department)
        if found.get("on"):
            try:
                day = dt.date.fromisoformat(found["on"])
            except ValueError:
                raise InvalidFilter(
                    details=[{"field": "on", "code": "INVALID", "message": "Use YYYY-MM-DD."}]
                ) from None
            queryset = queryset.filter(start_date__lte=day, end_date__gte=day)
        holder: dict[str, Any] = {}

        def prepare(rows: list[Budget]) -> None:
            holder["use"] = budgets.utilization_many(rows)

        return page(
            request,
            self,
            queryset,
            lambda b: plain(bodies.budget_body(b, holder["use"])),
            prepare,
        )

    @extend_schema(
        operation_id="financeBudgetsCreate",
        summary="Create a budget for a department (optionally with its allocations)",
        request=_BudgetWrite,
        responses={
            201: _Budget,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        data = body(request)
        department = data.get("department_id")
        reach = scope(request, MANAGE)
        try:
            allowed = reach.all or (
                department is not None and reach.contains_department(_uuid(department))
            )
        except ValueError:
            allowed = False
        if not allowed:
            raise base.fail("department_id", "INVALID", "Choose one of your departments.")
        made = budgets.create_budget(data, user=request.user)
        return Response(_detail(made.pk), status=201)


def _uuid(value: Any) -> Any:
    import uuid

    return uuid.UUID(str(value))


class DetailView(_View):
    access = {"GET": RequiresPermission(VIEW), "PATCH": RequiresPermission(MANAGE)}

    @extend_schema(
        operation_id="financeBudgetsGet",
        summary="One budget with its allocations, utilization and revision history",
        responses={200: _Budget, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, budget_id: str) -> Response:
        found = _one(request, VIEW, budget_id)
        return Response(_detail(found.pk))

    @extend_schema(
        operation_id="financeBudgetsUpdate",
        summary="Change a budget (name, owner, status; the period only while it is a draft)",
        request=_BudgetWrite,
        responses={
            200: _Budget,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def patch(self, request: Request, budget_id: str) -> Response:
        found = _one(request, MANAGE, budget_id)
        data = dict(body(request))
        data.pop("department_id", None)
        data.pop("lines", None)
        budgets.update_budget(found.pk, data, user=request.user)
        return Response(_detail(found.pk))


class LineListView(_View):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="financeBudgetLinesAdd",
        summary="Add an allocation (a category, or overall when no category is given)",
        request=_LineWrite,
        responses={
            201: _Budget,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request, budget_id: str) -> Response:
        found = _one(request, MANAGE, budget_id)
        budgets.add_line(found.pk, body(request), user=request.user)
        return Response(_detail(found.pk), status=201)


class LineDetailView(_View):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="financeBudgetLinesRevise",
        summary="Revise an allocation (a reason is required once the budget is active)",
        request=_LineWrite,
        responses={
            200: _Budget,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def patch(self, request: Request, budget_id: str, line_id: str) -> Response:
        found = _one(request, MANAGE, budget_id)
        budgets.revise_line(found.pk, line_id, body(request), user=request.user)
        return Response(_detail(found.pk))

    @extend_schema(
        operation_id="financeBudgetLinesRemove",
        summary="Remove an allocation (a reason is required once the budget is active)",
        request=inline_serializer(
            "BudgetLineRemove", {"reason": serializers.CharField(required=False)}
        ),
        responses={
            200: _Budget,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def delete(self, request: Request, budget_id: str, line_id: str) -> Response:
        found = _one(request, MANAGE, budget_id)
        data = body(request) if request.data else {}
        budgets.remove_line(found.pk, line_id, data, user=request.user)
        return Response(_detail(found.pk))
