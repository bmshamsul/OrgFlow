"""HTTP API of the Sales reports (RPT-08, RPT-09). Rows reach the caller through their
``sales.report.view`` scope (the salesperson, department or branch of the document)."""

import datetime as dt
from typing import Any

from django.http import HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers as s
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.api import choice_param, date_param, params, plain, query, uuid_param
from orgflow.common.errors import InvalidFilter
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import resolve
from orgflow.modules.modules.interface import DeclaredAPIView, RequiresPermission, ensure_enabled
from orgflow.modules.sales import base, policies, reports, selectors
from orgflow.modules.sales.models import InvoiceLine

_FILTERS = {"from", "to", "group", "party", "owner", "department", "branch", "currency"}
_DOC = params(
    ("from", str, "First issue date (YYYY-MM-DD); default: the first of this year"),
    ("to", str, "Last issue date (YYYY-MM-DD); default: the end of this year"),
    ("group", str, "How to group the rows"),
    ("party", str, "Customer ID"),
    ("owner", str, "Salesperson (employee) ID"),
    ("department", str, "Department ID"),
    ("branch", str, "Branch ID"),
    ("currency", str, "A currency code"),
)
_Report = inline_serializer(
    "SalesReport",
    {
        "group": s.CharField(required=False),
        "rows": s.ListField(child=s.DictField(), required=False),
        "totals": s.ListField(child=s.DictField(), required=False),
        "summary": s.DictField(required=False),
        "as_of": s.DateField(required=False),
        "buckets": s.ListField(child=s.DictField(), required=False),
        "customers": s.ListField(child=s.DictField(), required=False),
    },
)


class _View(DeclaredAPIView):
    module = "sales"
    feature = base.REPORTS
    access = RequiresPermission(policies.REPORT_VIEW)


def _invalid(field_name: str, message: str) -> InvalidFilter:
    return InvalidFilter(details=[{"field": field_name, "code": "INVALID", "message": message}])


def _period(found: Any) -> tuple[dt.date, dt.date]:
    today = base.today()
    start = date_param(found, "from") or dt.date(today.year, 1, 1)
    end = date_param(found, "to") or dt.date(today.year, 12, 31)
    if end < start or (end - start).days > 731:
        raise _invalid("to", "Use a period of up to two years.")
    return start, end


def _narrow(found: Any, queryset: Any, *, period: tuple[dt.date, dt.date] | None) -> Any:
    if period is not None:
        queryset = queryset.filter(issue_date__gte=period[0], issue_date__lte=period[1])
    for name, lookup in (
        ("party", "party_id"),
        ("owner", "owner_id"),
        ("department", "department_id"),
        ("branch", "branch_id"),
    ):
        value = uuid_param(found, name)
        if value is not None:
            queryset = queryset.filter(**{lookup: value})
    if found.get("currency"):
        queryset = queryset.filter(currency=found["currency"].upper())
    return queryset


def _reach(request: Request, queryset: Any) -> Any:
    return selectors.scoped(queryset, resolve(request.user, policies.REPORT_VIEW))


def quotation_report(request: Request, extra: frozenset[str] = frozenset()) -> dict[str, Any]:
    ensure_enabled(base.MODULE, base.QUOTATIONS)
    found = query(request, _FILTERS | extra)
    group = choice_param(found, "group", reports.QUOTATION_GROUPS, "status")
    queryset = _narrow(
        found, _reach(request, selectors.quotations().order_by()), period=_period(found)
    )
    return reports.quotations(queryset, group)


def _invoice_queryset(request: Request, found: Any, *, period: bool) -> Any:
    return _narrow(
        found,
        _reach(request, selectors.invoices(base.today()).order_by()),
        period=_period(found) if period else None,
    )


def invoice_report(request: Request, extra: frozenset[str] = frozenset()) -> dict[str, Any]:
    ensure_enabled(base.MODULE, base.INVOICES)
    found = query(request, _FILTERS | extra)
    group = choice_param(found, "group", reports.INVOICE_GROUPS, "status")
    return reports.invoices(_invoice_queryset(request, found, period=True), group)


def aging_report(request: Request, extra: frozenset[str] = frozenset()) -> dict[str, Any]:
    ensure_enabled(base.MODULE, base.INVOICES)
    # Receivables are as of today: a period or a grouping in the query (as when exporting with the
    # parameters of another report) is accepted and ignored.
    found = query(request, _FILTERS | extra)
    return reports.aging(_invoice_queryset(request, found, period=False), base.today())


def sales_report(request: Request, extra: frozenset[str] = frozenset()) -> dict[str, Any]:
    ensure_enabled(base.MODULE, base.INVOICES)
    found = query(request, _FILTERS | extra)
    group = choice_param(found, "group", reports.SALES_GROUPS, "month")
    queryset = _invoice_queryset(request, found, period=True).exclude(status__in=("draft", "void"))
    lines = InvoiceLine.objects.filter(invoice__in=queryset.values("pk"))
    return reports.sales(queryset, lines, group)


class QuotationsView(_View):
    @extend_schema(
        operation_id="salesReportQuotations",
        summary="Quotations by status, owner or month, with the acceptance and conversion rates",
        parameters=_DOC,
        responses={200: _Report, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        return Response(plain(quotation_report(request)))


class InvoicesView(_View):
    @extend_schema(
        operation_id="salesReportInvoices",
        summary="Invoices by status, customer, owner or month",
        parameters=_DOC,
        responses={200: _Report, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        return Response(plain(invoice_report(request)))


class AgingView(_View):
    @extend_schema(
        operation_id="salesReportAging",
        summary="Receivables per customer by days overdue (today's balances)",
        parameters=_DOC,
        responses={200: _Report, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        return Response(plain(aging_report(request)))


class SalesView(_View):
    @extend_schema(
        operation_id="salesReportSales",
        summary="Sales by month or by item (issued invoices that are not void)",
        parameters=_DOC,
        responses={200: _Report, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        return Response(plain(sales_report(request)))


_KINDS = ("quotations", "invoices", "aging", "sales")


class ExportView(_View):
    @extend_schema(
        operation_id="salesReportExport",
        summary="A report as a CSV file (the same filters as the report itself)",
        parameters=params(("report", str, "quotations, invoices, aging or sales")) + _DOC,
        responses={(200, "text/csv"): OpenApiTypes.STR, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> HttpResponse:
        if not request.query_params.get("report"):
            raise _invalid("report", "Choose quotations, invoices, aging or sales.")
        kind = choice_param(request.query_params, "report", _KINDS, "")
        only = frozenset({"report"})
        if kind == "quotations":
            content = reports.quotations_csv(quotation_report(request, only))
        elif kind == "invoices":
            content = reports.invoices_csv(invoice_report(request, only))
        elif kind == "aging":
            content = reports.aging_csv(aging_report(request, only))
        else:
            content = reports.sales_csv(sales_report(request, only))
        response = HttpResponse(content, content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = f'attachment; filename="sales-{kind}-{base.today()}.csv"'
        response["X-Content-Type-Options"] = "nosniff"
        return response
