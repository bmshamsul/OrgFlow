"""HTTP API for the organization profile, departments and branches (P1-F.2)."""

import uuid
from typing import Any

from django.db import transaction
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
    page,
    paged,
    params,
    plain,
    query,
    uuid_param,
)
from orgflow.common.errors import NotFound, PermissionDenied, ValidationFailed
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import (
    acting_user,
    actor,
    apply_two_step_policy,
    has,
    holds_owner,
    in_scope_or_404,
    require_all,
    scope,
)
from orgflow.modules.modules.interface import (
    AUTHENTICATED,
    DeclaredAPIView,
    RequiresPermission,
    contributing_permissions,
)
from orgflow.modules.organization import department_report, overview, services
from orgflow.modules.organization.models import Branch, Department, Organization
from orgflow.modules.organization.reference import reference
from orgflow.modules.organization.selectors import branches, departments
from orgflow.modules.organization.selectors import department as find_department

ORG = "organization"
MANAGE_DEPARTMENT = "organization.department.manage"
MANAGE_BRANCH = "organization.branch.manage"
REPORT_VIEW = "organization.report.view"


def organization_body(o: Organization) -> dict[str, Any]:
    return {
        "id": o.pk,
        "name": o.name,
        "legal_name": o.legal_name,
        "email": o.email,
        "phone": o.phone,
        "address": o.address,
        "website": o.website,
        "country": o.country,
        "base_currency": o.base_currency,
        "timezone": o.timezone,
        "language": o.language,
        "weekly_off_days": o.weekly_off_days,
        "require_two_step": o.require_two_step,
        "directory_reach": o.directory_reach,
        "updated_at": o.updated_at,
    }


def department_body(d: Department, *, can_manage: bool | None = None) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": d.pk,
        "name": d.name,
        "code": d.code,
        "description": d.description,
        "parent_id": d.parent_id,
        "head_id": d.head_id,
        "is_active": d.is_active,
    }
    if can_manage is not None:
        data["can_manage"] = can_manage
    return data


def branch_body(b: Branch, *, can_manage: bool | None = None) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": b.pk,
        "name": b.name,
        "code": b.code,
        "address": b.address,
        "city": b.city,
        "country": b.country,
        "phone": b.phone,
        "head_id": b.head_id,
        "is_active": b.is_active,
    }
    if can_manage is not None:
        data["can_manage"] = can_manage
    return data


def _may_manage_department(request: Request, d: Department) -> bool:
    """The same test as ``_department_or_404(manage=True)``: inactive departments are reached
    through their parent (or the whole organization for a top-level one)."""
    allowed = scope(request, MANAGE_DEPARTMENT)
    reach = d.pk if d.is_active else d.parent_id
    return allowed.all or (reach is not None and allowed.contains_department(reach))


def _may_manage_branch(request: Request, b: Branch) -> bool:
    """The same test as ``_branch_or_404(manage=True)``."""
    allowed = scope(request, MANAGE_BRANCH)
    return allowed.all or (b.is_active and allowed.contains_branch(b.pk))


_Organization = inline_serializer(
    "Organization",
    {
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "legal_name": serializers.CharField(),
        "email": serializers.CharField(),
        "phone": serializers.CharField(),
        "address": serializers.CharField(),
        "website": serializers.CharField(),
        "country": serializers.CharField(),
        "base_currency": serializers.CharField(),
        "timezone": serializers.CharField(),
        "language": serializers.CharField(),
        "weekly_off_days": serializers.ListField(child=serializers.CharField()),
        "require_two_step": serializers.BooleanField(),
        "directory_reach": serializers.ChoiceField(choices=list(services.DIRECTORY_REACHES)),
        "updated_at": serializers.DateTimeField(),
    },
)
_OrganizationUpdate = inline_serializer(
    "OrganizationUpdate",
    dict(
        {
            "name": serializers.CharField(required=False),
            "legal_name": serializers.CharField(required=False),
            "email": serializers.CharField(required=False),
            "phone": serializers.CharField(required=False),
            "address": serializers.CharField(required=False),
            "website": serializers.CharField(required=False),
            "country": serializers.CharField(required=False),
            "base_currency": serializers.CharField(required=False),
            "timezone": serializers.CharField(required=False),
            "language": serializers.CharField(required=False),
            "weekly_off_days": serializers.ListField(child=serializers.CharField(), required=False),
            "require_two_step": serializers.BooleanField(required=False),
            "directory_reach": serializers.ChoiceField(
                choices=list(services.DIRECTORY_REACHES), required=False
            ),
        }
    ),
)
_Department = inline_serializer(
    "Department",
    {
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "code": serializers.CharField(),
        "description": serializers.CharField(),
        "parent_id": serializers.UUIDField(allow_null=True),
        "head_id": serializers.UUIDField(allow_null=True),
        "is_active": serializers.BooleanField(),
        "can_manage": serializers.BooleanField(
            required=False, help_text="The caller may edit, deactivate or reactivate this record."
        ),
    },
)
_DepartmentWrite = inline_serializer(
    "DepartmentWrite",
    {
        "name": serializers.CharField(required=False),
        "code": serializers.CharField(required=False),
        "description": serializers.CharField(required=False),
        "parent_id": serializers.UUIDField(required=False, allow_null=True),
        "head_id": serializers.UUIDField(required=False, allow_null=True),
    },
)
_Branch = inline_serializer(
    "Branch",
    {
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "code": serializers.CharField(),
        "address": serializers.CharField(),
        "city": serializers.CharField(),
        "country": serializers.CharField(),
        "phone": serializers.CharField(),
        "head_id": serializers.UUIDField(allow_null=True),
        "is_active": serializers.BooleanField(),
        "can_manage": serializers.BooleanField(
            required=False, help_text="The caller may edit, deactivate or reactivate this record."
        ),
    },
)
_BranchWrite = inline_serializer(
    "BranchWrite",
    {
        **{
            n: serializers.CharField(required=False)
            for n in ("name", "code", "address", "city", "country", "phone")
        },
        "head_id": serializers.UUIDField(required=False, allow_null=True),
    },
)
_Confirm = inline_serializer(
    "DeactivateDepartment", {"confirm": serializers.BooleanField(required=False)}
)


_CodeName = inline_serializer(
    "CodeName", {"code": serializers.CharField(), "name": serializers.CharField()}
)
_Country = inline_serializer(
    "Country",
    {
        "code": serializers.CharField(),
        "name": serializers.CharField(),
        "calling_code": serializers.CharField(
            required=False, help_text="International calling code, for example +880."
        ),
    },
)


class _OrgView(DeclaredAPIView):
    module = ORG


# --- organization -------------------------------------------------------------------------------


class ReferenceDataView(_OrgView):
    """Fixed lists for choice fields (countries, currencies, time zones, languages)."""

    access = AUTHENTICATED

    @extend_schema(
        operation_id="referenceData",
        summary="Countries, currencies, time zones and languages to choose from",
        responses={
            200: inline_serializer(
                "ReferenceData",
                {
                    "countries": _Country.__class__(many=True),
                    "currencies": _CodeName.__class__(many=True),
                    "timezones": serializers.ListField(child=serializers.CharField()),
                    "languages": _CodeName.__class__(many=True),
                },
            )
        },
    )
    def get(self, request: Request) -> Response:
        query(request, ())
        return Response(reference(), headers={"Cache-Control": "private, max-age=3600"})


class OrganizationView(_OrgView):
    """PATCH needs ``organization.profile.update``; changing settings fields also needs
    ``organization.settings.manage``."""

    feature = "organization.profile"
    access = {
        "GET": RequiresPermission("organization.profile.view"),
        "PATCH": RequiresPermission("organization.profile.update"),
    }

    @extend_schema(
        operation_id="organizationGet",
        summary="Organization profile and settings",
        responses={200: _Organization},
    )
    def get(self, request: Request) -> Response:
        return Response(organization_body(services.get_organization()))

    @extend_schema(
        operation_id="organizationUpdate",
        summary="Update the profile; settings fields also need organization.settings.manage",
        request=_OrganizationUpdate,
        responses={
            200: _Organization,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
        },
    )
    def patch(self, request: Request) -> Response:
        data = body(request)
        if set(data) & set(services.SETTINGS_FIELDS):
            require_all(request, "organization.settings.manage")
        if "require_two_step" in data and not holds_owner(acting_user(request)):
            raise PermissionDenied("Only an Owner can change the two-step sign-in policy.")
        with transaction.atomic():
            updated = services.update_organization(data, actor=actor(request))
            if "require_two_step" in data:
                apply_two_step_policy()
        return Response(organization_body(updated))


# --- departments --------------------------------------------------------------------------------


def _department_or_404(request: Request, department_id: Any, *, manage: bool) -> Department:
    found = (
        departments(include_inactive=True).filter(pk=department_id).first()
        if _is_uuid(department_id)
        else None
    )
    if found is None:
        raise NotFound("Department not found.")
    if manage:
        allowed = scope(request, MANAGE_DEPARTMENT)
        # Inactive departments are outside every narrower range; managing one needs scope over
        # its parent (or the whole organization for a top-level department).
        reach = found.pk if found.is_active else found.parent_id
        in_scope_or_404(allowed.all or (reach is not None and allowed.contains_department(reach)))
    elif not found.is_active:
        in_scope_or_404(has(request, MANAGE_DEPARTMENT))
    return found


def _is_uuid(value: Any) -> bool:
    try:
        uuid.UUID(str(value))
    except ValueError:
        return False
    return True


def _check_parent(request: Request, data: Any) -> None:
    """Write reference: the parent must be in the manager's department range; a root needs the
    whole organization (authorization-model.md 4 rule 7)."""
    if "parent_id" not in data:
        return
    manage = scope(request, MANAGE_DEPARTMENT)
    parent = data.get("parent_id")
    if parent is None:
        if not manage.all:
            raise PermissionDenied(
                "Only organization-wide managers can create or move top-level departments."
            )
    elif not (_is_uuid(parent) and manage.contains_department(uuid.UUID(str(parent)))):
        raise ValidationFailed(
            details=[
                {"field": "parent_id", "code": "NOT_FOUND", "message": "Department not found."}
            ]
        )


def _check_head(request: Request, data: Any) -> None:
    """Write reference (rule 7): the head must be an employee the caller may see. An employee out
    of scope gets the same answer as one that does not exist (no existence oracle)."""
    head = data.get("head_id") if "head_id" in data else None
    if head is None:
        return
    employee_model: Any = Department._meta.get_field("head").related_model
    visible = (
        _is_uuid(head)
        and employee_model.objects.filter(pk=uuid.UUID(str(head)))
        .filter(scope(request, "people.employee.view").employee_q())
        .exists()
    )
    if not visible:
        raise ValidationFailed(
            details=[{"field": "head_id", "code": "NOT_FOUND", "message": "Employee not found."}]
        )


def _with_head(request: Request) -> Any:
    data = body(request)
    _check_head(request, data)
    return data


class DepartmentListView(_OrgView):
    feature = "organization.departments"
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(MANAGE_DEPARTMENT)}

    @extend_schema(
        operation_id="departmentsList",
        summary="Departments (visible to signed-in users; inactive ones only to managers)",
        parameters=PAGE_DOC
        + params(
            ("parent", str, "Parent department ID; empty for top-level departments"),
            ("include_inactive", bool, "Include inactive departments (managers only)"),
        ),
        responses={200: paged("DepartmentPage", _Department)},
    )
    def get(self, request: Request) -> Response:
        params = query(request, PAGE_PARAMS | {"parent", "include_inactive"})
        include_inactive = bool_param(params, "include_inactive") and has(
            request, MANAGE_DEPARTMENT
        )
        queryset = departments(include_inactive=include_inactive).order_by("name", "id")
        if "parent" in params:
            queryset = (
                queryset.filter(parent_id=uuid_param(params, "parent"))
                if params["parent"]
                else queryset.filter(parent__isnull=True)
            )
        return page(
            request,
            self,
            queryset,
            lambda d: department_body(d, can_manage=_may_manage_department(request, d)),
        )

    @extend_schema(
        operation_id="departmentsCreate",
        summary="Create a department",
        request=_DepartmentWrite,
        responses={201: _Department, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        data = dict(body(request))
        data.setdefault("parent_id", None)
        _check_parent(request, data)
        _check_head(request, data)
        department = services.create_department(data, actor=actor(request))
        return Response(department_body(department), status=201)


class DepartmentDetailView(_OrgView):
    feature = "organization.departments"
    access = {"GET": AUTHENTICATED, "PATCH": RequiresPermission(MANAGE_DEPARTMENT)}

    @extend_schema(
        operation_id="departmentsGet",
        summary="A department",
        responses={200: _Department, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, department_id: str) -> Response:
        found = _department_or_404(request, department_id, manage=False)
        return Response(department_body(found, can_manage=_may_manage_department(request, found)))

    @extend_schema(
        operation_id="departmentsUpdate",
        summary="Update a department",
        request=_DepartmentWrite,
        responses={200: _Department, 404: error_response("NOT_FOUND")},
    )
    def patch(self, request: Request, department_id: str) -> Response:
        department = _department_or_404(request, department_id, manage=True)
        data = body(request)
        _check_parent(request, data)
        _check_head(request, data)
        return Response(
            department_body(services.update_department(department.pk, data, actor=actor(request)))
        )


class DepartmentDeactivateView(_OrgView):
    feature = "organization.departments"
    access = RequiresPermission(MANAGE_DEPARTMENT)

    @extend_schema(
        operation_id="departmentsDeactivate",
        summary="Deactivate a department (BR-33)",
        request=_Confirm,
        responses={200: _Department, 409: error_response("DEPENDENCY_VIOLATION or STATE_INVALID")},
    )
    def post(self, request: Request, department_id: str) -> Response:
        department = _department_or_404(request, department_id, manage=True)
        confirm = body(request).get("confirm", False) is True
        return Response(
            department_body(
                services.deactivate_department(department.pk, actor=actor(request), confirm=confirm)
            )
        )


class DepartmentReactivateView(_OrgView):
    feature = "organization.departments"
    access = RequiresPermission(MANAGE_DEPARTMENT)

    @extend_schema(
        operation_id="departmentsReactivate",
        summary="Reactivate a department",
        request=None,
        responses={200: _Department},
    )
    def post(self, request: Request, department_id: str) -> Response:
        department = _department_or_404(request, department_id, manage=True)
        return Response(
            department_body(services.reactivate_department(department.pk, actor=actor(request)))
        )


# --- branches -----------------------------------------------------------------------------------


def _branch_or_404(request: Request, branch_id: Any, *, manage: bool) -> Branch:
    found = (
        branches(include_inactive=True).filter(pk=branch_id).first()
        if _is_uuid(branch_id)
        else None
    )
    if found is None:
        raise NotFound("Branch not found.")
    if manage:
        allowed = scope(request, MANAGE_BRANCH)
        # Inactive branches are outside every narrower range: only organization scope reaches them.
        in_scope_or_404(allowed.all or (found.is_active and allowed.contains_branch(found.pk)))
    elif not found.is_active:
        in_scope_or_404(has(request, MANAGE_BRANCH))
    return found


class BranchListView(_OrgView):
    feature = "organization.branches"
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(MANAGE_BRANCH)}

    @extend_schema(
        operation_id="branchesList",
        summary="Branches",
        parameters=PAGE_DOC
        + params(("include_inactive", bool, "Include inactive branches (managers only)")),
        responses={200: paged("BranchPage", _Branch)},
    )
    def get(self, request: Request) -> Response:
        params = query(request, PAGE_PARAMS | {"include_inactive"})
        include_inactive = bool_param(params, "include_inactive") and has(request, MANAGE_BRANCH)
        return page(
            request,
            self,
            branches(include_inactive=include_inactive).order_by("name", "id"),
            lambda b: branch_body(b, can_manage=_may_manage_branch(request, b)),
        )

    @extend_schema(
        operation_id="branchesCreate",
        summary="Create a branch",
        request=_BranchWrite,
        responses={201: _Branch},
    )
    def post(self, request: Request) -> Response:
        require_all(request, MANAGE_BRANCH)  # a new branch is outside every narrower range
        return Response(
            branch_body(services.create_branch(_with_head(request), actor=actor(request))),
            status=201,
        )


class BranchDetailView(_OrgView):
    feature = "organization.branches"
    access = {"GET": AUTHENTICATED, "PATCH": RequiresPermission(MANAGE_BRANCH)}

    @extend_schema(
        operation_id="branchesGet",
        summary="A branch",
        responses={200: _Branch, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, branch_id: str) -> Response:
        found = _branch_or_404(request, branch_id, manage=False)
        return Response(branch_body(found, can_manage=_may_manage_branch(request, found)))

    @extend_schema(
        operation_id="branchesUpdate",
        summary="Update a branch",
        request=_BranchWrite,
        responses={200: _Branch},
    )
    def patch(self, request: Request, branch_id: str) -> Response:
        branch = _branch_or_404(request, branch_id, manage=True)
        return Response(
            branch_body(
                services.update_branch(branch.pk, _with_head(request), actor=actor(request))
            )
        )


class BranchDeactivateView(_OrgView):
    feature = "organization.branches"
    access = RequiresPermission(MANAGE_BRANCH)

    @extend_schema(
        operation_id="branchesDeactivate",
        summary="Deactivate a branch (BR-33)",
        request=None,
        responses={200: _Branch},
    )
    def post(self, request: Request, branch_id: str) -> Response:
        branch = _branch_or_404(request, branch_id, manage=True)
        return Response(branch_body(services.deactivate_branch(branch.pk, actor=actor(request))))


class BranchReactivateView(_OrgView):
    feature = "organization.branches"
    access = RequiresPermission(MANAGE_BRANCH)

    @extend_schema(
        operation_id="branchesReactivate",
        summary="Reactivate a branch",
        request=None,
        responses={200: _Branch},
    )
    def post(self, request: Request, branch_id: str) -> Response:
        branch = _branch_or_404(request, branch_id, manage=True)
        return Response(branch_body(services.reactivate_branch(branch.pk, actor=actor(request))))


# --- department report (RPT-10) -----------------------------------------------------------------

_ReportDepartment = inline_serializer(
    "ReportDepartmentChoice",
    {
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "code": serializers.CharField(),
        "parent_id": serializers.UUIDField(allow_null=True),
    },
)
_Figure = inline_serializer(
    "DepartmentFigure",
    {
        "key": serializers.CharField(),
        "label": serializers.CharField(),
        "value": serializers.CharField(allow_null=True, help_text="A number (decimal as text)."),
        "unit": serializers.ChoiceField(choices=["count", "days", "percent", "money"]),
        "currency": serializers.CharField(),
    },
)
_Section = inline_serializer(
    "DepartmentReportSection",
    {
        "module": serializers.CharField(),
        "key": serializers.CharField(),
        "title": serializers.CharField(),
        "note": serializers.CharField(),
        "path": serializers.CharField(),
        "figures": _Figure.__class__(many=True),
    },
)
_DepartmentReport = inline_serializer(
    "DepartmentReport",
    {
        "department": inline_serializer(
            "DepartmentReportHeader",
            {
                "id": serializers.UUIDField(),
                "name": serializers.CharField(),
                "code": serializers.CharField(),
                "parent_id": serializers.UUIDField(allow_null=True),
                "head": serializers.DictField(allow_null=True),
            },
        ),
        "month": serializers.CharField(),
        "from": serializers.DateField(),
        "to": serializers.DateField(),
        "includes_sub_departments": serializers.BooleanField(),
        "sections": _Section.__class__(many=True),
        "unavailable": serializers.ListField(child=serializers.CharField()),
    },
)


class _ReportView(_OrgView):
    feature = "organization.departments"
    access = RequiresPermission(REPORT_VIEW)


class DepartmentReportChoicesView(_ReportView):
    @extend_schema(
        operation_id="departmentReportChoices",
        summary="Departments the caller may open a department report for",
        responses={
            200: inline_serializer(
                "DepartmentReportChoices", {"results": _ReportDepartment.__class__(many=True)}
            )
        },
    )
    def get(self, request: Request) -> Response:
        query(request, ())
        rows = department_report.reachable(scope(request, REPORT_VIEW))
        return Response(
            {
                "results": [
                    {"id": d.pk, "name": d.name, "code": d.code, "parent_id": d.parent_id}
                    for d in rows
                ]
            }
        )


def _department_report(request: Request, department_id: str) -> dict[str, Any]:
    found = query(request, {"month"})
    reach = scope(request, REPORT_VIEW)
    target = find_department(department_id) if _is_uuid(department_id) else None
    allowed = {d.pk for d in department_report.reachable(reach)}
    if target is None or target.pk not in allowed:
        raise NotFound("Department not found.")
    month = department_report.parse_month(found.get("month", ""), department_report.today())
    return department_report.build(target, reach=reach, viewer=request.user, month=month)


class DepartmentReportView(_ReportView):
    @extend_schema(
        operation_id="departmentReport",
        summary="One department at a glance, from the modules that are on",
        parameters=params(("month", str, "Month as YYYY-MM (default: this month)")),
        responses={
            200: _DepartmentReport,
            400: error_response("INVALID_FILTER"),
            404: error_response("NOT_FOUND"),
        },
    )
    def get(self, request: Request, department_id: str) -> Response:
        return Response(plain(_department_report(request, department_id)))


class DepartmentReportExportView(_ReportView):
    @extend_schema(
        operation_id="departmentReportExport",
        summary="The department report as a CSV file",
        parameters=params(("month", str, "Month as YYYY-MM (default: this month)")),
        responses={(200, "text/csv"): OpenApiTypes.STR, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, department_id: str) -> HttpResponse:
        report = _department_report(request, department_id)
        response = HttpResponse(
            department_report.to_csv(report), content_type="text/csv; charset=utf-8"
        )
        response["Content-Disposition"] = f'attachment; filename="department-{report["month"]}.csv"'
        response["X-Content-Type-Options"] = "nosniff"
        return response


# --- company overview ---------------------------------------------------------------------------

_OverviewCard = inline_serializer(
    "OverviewCard",
    {
        "key": serializers.CharField(),
        "label": serializers.CharField(),
        "value": serializers.CharField(allow_null=True, help_text="A number (decimal as text)."),
        "unit": serializers.CharField(help_text="count, percent or money."),
        "currency": serializers.CharField(),
        "previous": serializers.CharField(allow_null=True),
        "change": serializers.CharField(allow_null=True, help_text="value minus previous."),
        "change_percent": serializers.CharField(allow_null=True),
        "of": serializers.CharField(allow_null=True, help_text="The total the value is part of."),
        "good": serializers.ChoiceField(choices=["up", "down", "none"]),
        "trend": serializers.ListField(
            child=serializers.CharField(allow_null=True),
            allow_null=True,
            help_text="Twelve monthly values, oldest first; null when the measure has no history.",
        ),
        "link": serializers.CharField(help_text="The detailed report, with the same filters."),
    },
)
_OverviewSeries = inline_serializer(
    "OverviewSeries",
    {
        "name": serializers.CharField(),
        "values": serializers.ListField(child=serializers.FloatField(allow_null=True)),
    },
)
_OverviewChart = inline_serializer(
    "OverviewChart",
    {
        "type": serializers.ChoiceField(
            choices=["bars", "stacked_bars", "columns", "line", "paired_bars"]
        ),
        "unit": serializers.CharField(help_text="count, percent or money."),
        "currency": serializers.CharField(),
        "categories": serializers.ListField(child=serializers.CharField()),
        "series": _OverviewSeries.__class__(many=True),
    },
)
_OverviewSection = inline_serializer(
    "OverviewSection",
    {
        "id": serializers.CharField(),
        "key": serializers.ChoiceField(choices=["people", "time", "money", "sales", "work"]),
        "title": serializers.CharField(),
        "chart": _OverviewChart,
        "sentence": serializers.CharField(),
        "link": serializers.CharField(),
    },
)
_OverviewFilter = inline_serializer(
    "OverviewFilter", {"id": serializers.UUIDField(), "name": serializers.CharField()}
)
_Overview = inline_serializer(
    "CompanyOverview",
    {
        "period": inline_serializer(
            "OverviewPeriod",
            {
                "key": serializers.ChoiceField(choices=["month", "quarter", "year", "custom"]),
                "label": serializers.CharField(),
                "from": serializers.DateField(),
                "to": serializers.DateField(),
            },
        ),
        "previous_period": inline_serializer(
            "OverviewPreviousPeriod",
            {"from": serializers.DateField(), "to": serializers.DateField()},
        ),
        "filters_applied": inline_serializer(
            "OverviewFilters",
            {
                "branch": _OverviewFilter.__class__(allow_null=True),
                "department": _OverviewFilter.__class__(allow_null=True),
            },
        ),
        "filter_choices": inline_serializer(
            "OverviewFilterChoices",
            {
                "branches": _OverviewFilter.__class__(many=True),
                "departments": inline_serializer(
                    "OverviewDepartmentChoice",
                    {
                        "id": serializers.UUIDField(),
                        "name": serializers.CharField(),
                        "parent_id": serializers.UUIDField(allow_null=True),
                    },
                ).__class__(many=True),
            },
        ),
        "cards": _OverviewCard.__class__(many=True),
        "sections": _OverviewSection.__class__(many=True),
        "unavailable": serializers.ListField(child=serializers.CharField()),
    },
)


class CompanyOverviewView(_OrgView):
    """Key figures and charts for leadership. Open to anyone who holds a report or overview right
    of a module that is on; what each module adds follows that module's own right and scope."""

    access = AUTHENTICATED

    @extend_schema(
        operation_id="companyOverview",
        summary="Company overview: key figures with change and trend, and charts with a sentence",
        parameters=params(
            ("period", str, "month, quarter or year (default month)"),
            ("from", str, "Start date YYYY-MM-DD (use with to; replaces period)"),
            ("to", str, "End date YYYY-MM-DD"),
            ("branch", str, "Only this office"),
            ("department", str, "Only this department and the ones below it"),
        ),
        responses={
            200: _Overview,
            400: error_response("INVALID_FILTER"),
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
        },
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"period", "from", "to", "branch", "department"})
        if not contributing_permissions(request.user):
            raise PermissionDenied("You cannot open the company overview.")
        branch_id = uuid_param(found, "branch")
        department_id = uuid_param(found, "department")
        return Response(
            plain(
                overview.build(
                    request.user, found, branch_id=branch_id, department_id=department_id
                )
            )
        )
