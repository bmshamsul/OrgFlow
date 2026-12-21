"""HTTP API for Finance reports (RPT-05). Every report needs ``finance.report.view`` and covers
the people (or, for budgets, the departments) in its scope. Each has a CSV export."""

import datetime as dt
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
    choice_param,
    date_param,
    page,
    paged,
    params,
    plain,
    query,
    uuid_param,
)
from orgflow.common.errors import InvalidFilter
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import scope
from orgflow.modules.finance import advances, base, reports, selectors
from orgflow.modules.finance.models import Budget, ExpenseClaim, ExpenseItem
from orgflow.modules.modules.interface import DeclaredAPIView, RequiresPermission

REPORT = "finance.report.view"

_Obj = serializers.DictField()
_Expenses = inline_serializer(
    "ExpenseReport",
    {
        "from": serializers.DateField(),
        "to": serializers.DateField(),
        "group": serializers.CharField(),
        "basis": serializers.CharField(),
        "rows": serializers.ListField(child=serializers.DictField()),
        "total_items": serializers.IntegerField(),
        "total_claims": serializers.IntegerField(),
        "total_amount": serializers.DecimalField(max_digits=16, decimal_places=2),
    },
)
_Unpaid = inline_serializer(
    "UnpaidClaim",
    {
        "id": serializers.UUIDField(),
        "number": serializers.CharField(),
        "employee_id": serializers.UUIDField(),
        "employee_code": serializers.CharField(),
        "employee_name": serializers.CharField(),
        "title": serializers.CharField(),
        "total": serializers.DecimalField(max_digits=14, decimal_places=2),
        "netted_amount": serializers.DecimalField(max_digits=14, decimal_places=2),
        "due": serializers.DecimalField(max_digits=14, decimal_places=2),
        "currency": serializers.CharField(),
        "approved_at": serializers.DateTimeField(allow_null=True),
        "days_waiting": serializers.IntegerField(),
        "over_budget": serializers.BooleanField(),
    },
)
_Budgets = inline_serializer(
    "BudgetReport",
    {
        "budgets": serializers.ListField(child=serializers.DictField()),
        "departments": serializers.ListField(child=serializers.DictField()),
    },
)
_Outstanding = inline_serializer(
    "OutstandingAdvance",
    {
        "id": serializers.UUIDField(),
        "number": serializers.CharField(),
        "employee_id": serializers.UUIDField(),
        "employee_code": serializers.CharField(),
        "employee_name": serializers.CharField(),
        "purpose": serializers.CharField(),
        "amount": serializers.DecimalField(max_digits=14, decimal_places=2),
        "repaid": serializers.DecimalField(max_digits=14, decimal_places=2),
        "outstanding": serializers.DecimalField(max_digits=14, decimal_places=2),
        "currency": serializers.CharField(),
        "paid_on": serializers.DateField(allow_null=True),
        "expected_settlement_on": serializers.DateField(),
        "days_overdue": serializers.IntegerField(),
        "status": serializers.CharField(),
    },
)


class _View(DeclaredAPIView):
    module = "finance"
    feature = base.REPORTS
    access = RequiresPermission(REPORT)


def _invalid(field_name: str, message: str) -> InvalidFilter:
    return InvalidFilter(details=[{"field": field_name, "code": "INVALID", "message": message}])


_EXPENSE_PARAMS = params(
    ("from", str, "First day (YYYY-MM-DD); default: the first of this year"),
    ("to", str, "Last day (YYYY-MM-DD); default: the end of this year"),
    ("group", str, "category (default), department, branch, employee or month"),
    ("basis", str, "approved (default: approved and paid claims) or all (also waiting ones)"),
    ("department", str, "Department ID"),
    ("branch", str, "Branch ID"),
    ("employee", str, "Employee ID"),
    ("category", str, "Category ID"),
)
_EXPENSE_ALLOWED = {"from", "to", "group", "basis", "department", "branch", "employee", "category"}


def _expense_report(request: Request, extra: frozenset[str] = frozenset()) -> dict[str, Any]:
    found = query(request, _EXPENSE_ALLOWED | extra)
    today = base.today()
    start = date_param(found, "from") or dt.date(today.year, 1, 1)
    end = date_param(found, "to") or dt.date(today.year, 12, 31)
    if end < start or (end - start).days > 731:
        raise _invalid("to", "Use a period of up to two years.")
    group = choice_param(found, "group", reports.GROUPS, "category")
    basis = choice_param(found, "basis", reports.BASES, "approved")
    reach = scope(request, REPORT)
    queryset = ExpenseItem.objects.exclude(claim__status=ExpenseClaim.Status.DRAFT)
    if not reach.all:
        queryset = queryset.filter(reach.employee_q("claim__employee__"))
    for name, lookup in (
        ("department", "claim__department_id"),
        ("branch", "claim__branch_id"),
        ("employee", "claim__employee_id"),
        ("category", "category_id"),
    ):
        value = uuid_param(found, name)
        if value is not None:
            queryset = queryset.filter(**{lookup: value})
    return reports.expenses(queryset, start, end, group, basis)


def _unpaid_queryset(request: Request, extra: frozenset[str] = frozenset()) -> Any:
    found = query(request, PAGE_PARAMS | {"employee", "department", "branch"} | extra)
    queryset = selectors.scoped_claims(selectors.claims(), scope(request, REPORT)).filter(
        status=ExpenseClaim.Status.APPROVED
    )
    for name, lookup in (
        ("employee", "employee_id"),
        ("department", "employee__department_id"),
        ("branch", "employee__branch_id"),
    ):
        value = uuid_param(found, name)
        if value is not None:
            queryset = queryset.filter(**{lookup: value})
    return queryset.order_by("approved_at", "id")


def _budget_report(request: Request, extra: frozenset[str] = frozenset()) -> dict[str, Any]:
    found = query(request, {"year", "department", "status"} | extra)
    queryset = selectors.scoped_budgets(selectors.budgets(), scope(request, REPORT))
    if found.get("year"):
        try:
            year = int(found["year"])
        except ValueError:
            raise _invalid("year", "Use a year, for example 2031.") from None
        queryset = queryset.filter(
            start_date__lte=dt.date(year, 12, 31), end_date__gte=dt.date(year, 1, 1)
        )
    if found.get("status"):
        queryset = queryset.filter(
            status=choice_param(found, "status", [s.value for s in Budget.Status], "")
        )
    department = uuid_param(found, "department")
    if department is not None:
        queryset = queryset.filter(department_id=department)
    return reports.budget_rows(list(queryset.order_by("department__name", "start_date", "name")))


def _advance_queryset(request: Request, extra: frozenset[str] = frozenset()) -> Any:
    found = query(request, PAGE_PARAMS | {"employee", "department", "branch", "overdue"} | extra)
    queryset = selectors.scoped_advances(selectors.advances(), scope(request, REPORT)).filter(
        status__in=[s.value for s in advances.OUTSTANDING]
    )
    for name, lookup in (
        ("employee", "employee_id"),
        ("department", "employee__department_id"),
        ("branch", "employee__branch_id"),
    ):
        value = uuid_param(found, name)
        if value is not None:
            queryset = queryset.filter(**{lookup: value})
    if found.get("overdue") in ("true", "1"):
        queryset = queryset.filter(expected_settlement_on__lt=base.today())
    return queryset.order_by("expected_settlement_on", "id")


class ExpensesView(_View):
    @extend_schema(
        operation_id="financeReportExpenses",
        summary="Approved expenses by category, department, branch, employee or month",
        parameters=_EXPENSE_PARAMS,
        responses={200: _Expenses, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        return Response(plain(_expense_report(request)))


class UnpaidView(_View):
    @extend_schema(
        operation_id="financeReportUnpaid",
        summary="Approved claims that are not paid yet, oldest first",
        parameters=PAGE_DOC
        + params(
            ("employee", str, "Employee ID"),
            ("department", str, "Department ID"),
            ("branch", str, "Branch ID"),
        ),
        responses={200: paged("UnpaidClaimPage", _Unpaid)},
    )
    def get(self, request: Request) -> Response:
        today, tz = base.today(), base.zone()
        return page(
            request,
            self,
            _unpaid_queryset(request),
            lambda c: plain(reports.unpaid_row(c, today, tz)),
        )


class BudgetsView(_View):
    @extend_schema(
        operation_id="financeReportBudgets",
        summary="Budget against actual for each budget, with totals per department",
        parameters=params(
            ("year", int, "Budgets whose period touches this year"),
            ("department", str, "Department ID"),
            ("status", str, "draft, active or closed"),
        ),
        responses={200: _Budgets, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        return Response(plain(_budget_report(request)))


class AdvancesView(_View):
    @extend_schema(
        operation_id="financeReportAdvances",
        summary="Advances that were paid and are not settled yet, oldest settlement date first",
        parameters=PAGE_DOC
        + params(
            ("employee", str, "Employee ID"),
            ("department", str, "Department ID"),
            ("branch", str, "Branch ID"),
            ("overdue", bool, "Only those past their settlement date"),
        ),
        responses={200: paged("OutstandingAdvancePage", _Outstanding)},
    )
    def get(self, request: Request) -> Response:
        today = base.today()
        return page(
            request,
            self,
            _advance_queryset(request),
            lambda a: plain(reports.advance_row(a, today)),
        )


_KINDS = ("expenses", "unpaid", "budgets", "advances")


class ExportView(_View):
    @extend_schema(
        operation_id="financeReportExport",
        summary="A report as a CSV file (the same filters as the report itself)",
        parameters=params(("report", str, "expenses, unpaid, budgets or advances"))
        + _EXPENSE_PARAMS,
        responses={(200, "text/csv"): OpenApiTypes.STR, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> HttpResponse:
        if not request.query_params.get("report"):
            raise _invalid("report", "Choose expenses, unpaid, budgets or advances.")
        kind = choice_param(request.query_params, "report", _KINDS, "")
        only = frozenset({"report"})  # belongs to the export; the report checks its own filters
        today, tz = base.today(), base.zone()
        if kind == "expenses":
            data = _expense_report(request, only)
            content, name = reports.expenses_csv(data), f"expenses-{data['from']}-{data['to']}"
        elif kind == "unpaid":
            rows = [
                reports.unpaid_row(c, today, tz)
                for c in _unpaid_queryset(request, only)[: reports.EXPORT_LIMIT]
            ]
            content, name = reports.unpaid_csv(rows), f"unpaid-claims-{today}"
        elif kind == "budgets":
            content, name = reports.budgets_csv(_budget_report(request, only)), f"budgets-{today}"
        else:
            rows = [
                reports.advance_row(a, today)
                for a in _advance_queryset(request, only)[: reports.EXPORT_LIMIT]
            ]
            content, name = reports.advances_csv(rows), f"advances-outstanding-{today}"
        response = HttpResponse(content, content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = f'attachment; filename="{name}.csv"'
        response["X-Content-Type-Options"] = "nosniff"
        return response
