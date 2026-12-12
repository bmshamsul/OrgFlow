"""HTTP API for the employee directory (ORG-05, ORG-06; P1-F.2).

Every list and detail goes through the caller's scope for ``people.employee.view``; out-of-scope
employees are absent from lists and counts and return 404. Writes check the record and every
referenced department, branch and employee against the caller's scope (authorization-model.md 4
rules 6 and 7)."""

import datetime as dt
import uuid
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
    query,
    uuid_param,
)
from orgflow.common.errors import NotFound, ValidationFailed
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import User, actor, in_scope_or_404, scope
from orgflow.modules.modules.interface import DeclaredAPIView, RequiresPermission
from orgflow.modules.organization.interface import branch as find_branch
from orgflow.modules.organization.interface import department as find_department
from orgflow.modules.people import services
from orgflow.modules.people.models import Employee
from orgflow.modules.people.selectors import employees

VIEW = "people.employee.view"
CREATE = "people.employee.create"
UPDATE = "people.employee.update"
DEACTIVATE = "people.employee.deactivate"
TRANSFER = "people.employee.transfer"
LIST_DOC = PAGE_DOC + params(
    ("q", str, "Search name, code, job title or email (up to five words)"),
    ("department", str, "Department ID"),
    ("include_sub_departments", bool, "With department: include its sub-departments"),
    ("branch", str, "Branch ID"),
    ("manager", str, "Direct manager's employee ID"),
    ("status", str, "active (default), inactive or all"),
    ("ordering", str, "name (default), -name, code or -code"),
)
ORDERING = {
    "name": ("first_name", "last_name", "id"),
    "-name": ("-first_name", "-last_name", "id"),
    "code": ("employee_code",),
    "-code": ("-employee_code",),
}


def _summary(e: Employee | None) -> dict[str, Any] | None:
    return (
        None
        if e is None
        else {"id": e.pk, "employee_code": e.employee_code, "full_name": e.full_name}
    )


def attach_linked_users(rows: list[Employee]) -> None:
    """The linked account of every row of a page in one query (no N+1)."""
    linked = dict(
        User.objects.filter(employee_id__in=[e.pk for e in rows]).values_list("employee_id", "pk")
    )
    for e in rows:
        e.linked_user_id = linked.get(e.pk)  # type: ignore[attr-defined]


def employee_body(e: Employee, *, show_user: bool, view: Any = None) -> dict[str, Any]:
    """``view`` is the caller's ``people.employee.view`` scope: the manager is shown only when the
    caller could open that employee themselves (an out-of-scope manager is 404 on its own)."""
    data: dict[str, Any] = {
        "id": e.pk,
        "employee_code": e.employee_code,
        "first_name": e.first_name,
        "last_name": e.last_name,
        "full_name": e.full_name,
        "job_title": e.job_title,
        "work_email": e.work_email,
        "work_phone": e.work_phone,
        "department": None
        if e.department is None
        else {"id": e.department.pk, "name": e.department.name},
        "branch": None if e.branch is None else {"id": e.branch.pk, "name": e.branch.name},
        "manager": _summary(
            e.manager
            if view is None or (e.manager is not None and view.contains_employee(e.manager))
            else None
        ),
        "status": e.status,
        "joined_on": e.joined_on,
        "left_on": e.left_on,
    }
    if show_user:
        # Audience-specific field: only callers who manage user accounts see the linked account.
        if hasattr(e, "linked_user_id"):  # loaded in bulk by attach_linked_users for list pages
            data["user_id"] = e.linked_user_id
        else:
            data["user_id"] = User.objects.filter(employee=e).values_list("pk", flat=True).first()
    return data


_Ref = inline_serializer(
    "NamedRef", {"id": serializers.UUIDField(), "name": serializers.CharField()}
)
_EmployeeRef = inline_serializer(
    "EmployeeRef",
    {
        "id": serializers.UUIDField(),
        "employee_code": serializers.CharField(),
        "full_name": serializers.CharField(),
    },
)
_Employee = inline_serializer(
    "Employee",
    {
        "id": serializers.UUIDField(),
        "employee_code": serializers.CharField(),
        "first_name": serializers.CharField(),
        "last_name": serializers.CharField(),
        "full_name": serializers.CharField(),
        "job_title": serializers.CharField(),
        "work_email": serializers.CharField(),
        "work_phone": serializers.CharField(),
        "department": _Ref.__class__(allow_null=True),
        "branch": _Ref.__class__(allow_null=True),
        "manager": _EmployeeRef.__class__(allow_null=True),
        "status": serializers.CharField(),
        "joined_on": serializers.DateField(allow_null=True),
        "left_on": serializers.DateField(allow_null=True),
        "user_id": serializers.UUIDField(
            required=False,
            allow_null=True,
            help_text="Only for holders of accounts.user.view at organization scope.",
        ),
    },
)
_EmployeeWrite = inline_serializer(
    "EmployeeWrite",
    {
        "employee_code": serializers.CharField(required=False),
        "first_name": serializers.CharField(required=False),
        "last_name": serializers.CharField(required=False),
        "job_title": serializers.CharField(required=False),
        "work_email": serializers.CharField(required=False),
        "work_phone": serializers.CharField(required=False),
        "joined_on": serializers.DateField(required=False, allow_null=True),
        "department_id": serializers.UUIDField(
            required=False, help_text="Create only; use transfer to change."
        ),
        "branch_id": serializers.UUIDField(
            required=False, help_text="Create only; use transfer to change."
        ),
        "manager_id": serializers.UUIDField(required=False, allow_null=True),
    },
)
_Transfer = inline_serializer(
    "EmployeeTransfer",
    {
        "department_id": serializers.UUIDField(required=False),
        "branch_id": serializers.UUIDField(required=False),
    },
)
_Deactivate = inline_serializer(
    "EmployeeDeactivate",
    {
        "left_on": serializers.DateField(required=False, allow_null=True),
        "replacement_manager_id": serializers.UUIDField(required=False, allow_null=True),
    },
)


def _show_user(request: Request) -> bool:
    return scope(request, "accounts.user.view").all


def _in(request: Request, code: str, employee_id: Any) -> Employee:
    """The employee if it is in the caller's scope for ``code`` (else 404)."""
    try:
        target = employees(include_inactive=True).filter(pk=uuid.UUID(str(employee_id))).first()
    except ValueError:
        target = None
    if target is None:
        raise NotFound("Employee not found.")
    in_scope_or_404(
        scope(request, code).contains_employee(target)
        and scope(request, VIEW).contains_employee(target),
        "Employee not found.",
    )
    return target


def _check_manager(request: Request, manager_id: Any, field: str = "manager_id") -> None:
    """A referenced manager must be an employee the caller can see."""
    if manager_id in (None, ""):
        return
    view = scope(request, VIEW)
    try:
        manager = employees().filter(pk=uuid.UUID(str(manager_id))).first()
    except ValueError:
        manager = None
    if manager is None or not view.contains_employee(manager):
        raise ValidationFailed(
            details=[{"field": field, "code": "NOT_FOUND", "message": "Manager not found."}]
        )


def _check_placement(request: Request, code: str, department_id: Any, branch_id: Any) -> None:
    """The new placement must be inside the caller's range for ``code``."""
    allowed = scope(request, code)
    department = find_department(str(department_id)) if department_id else None
    branch = find_branch(str(branch_id)) if branch_id else None
    in_department = department is not None and allowed.contains_department(department.pk)
    in_branch = branch is not None and allowed.contains_branch(branch.pk)
    if not (allowed.all or in_department or in_branch):
        raise ValidationFailed(
            details=[
                {
                    "field": "department_id",
                    "code": "OUT_OF_SCOPE",
                    "message": "You cannot place employees in this department or branch.",
                }
            ]
        )


class _PeopleView(DeclaredAPIView):
    module = "people"
    feature = "people.directory"


class EmployeeListView(_PeopleView):
    access = {"GET": RequiresPermission(VIEW), "POST": RequiresPermission(CREATE)}

    @extend_schema(
        operation_id="employeesList",
        summary="Employee directory (filtered to the caller's scope)",
        parameters=LIST_DOC,
        responses={200: paged("EmployeePage", _Employee), 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        params = query(
            request,
            PAGE_PARAMS
            | {
                "q",
                "department",
                "include_sub_departments",
                "branch",
                "manager",
                "status",
                "ordering",
            },
        )
        status = choice_param(params, "status", ("active", "inactive", "all"), "active")
        ordering = choice_param(params, "ordering", tuple(ORDERING), "name")
        queryset = employees(
            q=params.get("q") or None,
            department_id=uuid_param(params, "department"),
            include_sub_departments=params.get("include_sub_departments") in ("true", "1"),
            branch_id=uuid_param(params, "branch"),
            include_inactive=True,
        ).filter(scope(request, VIEW).employee_q())
        if status != "all":
            queryset = queryset.filter(status=status)
        manager = uuid_param(params, "manager")
        if manager is not None:
            queryset = queryset.filter(manager_id=manager)
        show_user = _show_user(request)
        view = scope(request, VIEW)
        return page(
            request,
            self,
            queryset.order_by(*ORDERING[ordering]),
            lambda e: employee_body(e, show_user=show_user, view=view),
            attach_linked_users if show_user else None,
        )

    @extend_schema(
        operation_id="employeesCreate",
        summary="Create an employee",
        request=_EmployeeWrite,
        responses={201: _Employee, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        data = body(request)
        _check_placement(request, CREATE, data.get("department_id"), data.get("branch_id"))
        _check_manager(request, data.get("manager_id"))
        employee = services.create_employee(data, actor=actor(request))
        return Response(
            employee_body(
                employees(include_inactive=True).get(pk=employee.pk),
                show_user=_show_user(request),
                view=scope(request, VIEW),
            ),
            status=201,
        )


class EmployeeDetailView(_PeopleView):
    access = {"GET": RequiresPermission(VIEW), "PATCH": RequiresPermission(UPDATE)}

    @extend_schema(
        operation_id="employeesGet",
        summary="An employee",
        responses={200: _Employee, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        return Response(
            employee_body(
                _in(request, VIEW, employee_id),
                show_user=_show_user(request),
                view=scope(request, VIEW),
            )
        )

    @extend_schema(
        operation_id="employeesUpdate",
        summary="Update profile fields or the manager",
        request=_EmployeeWrite,
        responses={200: _Employee},
    )
    def patch(self, request: Request, employee_id: str) -> Response:
        target = _in(request, UPDATE, employee_id)
        data = body(request)
        if "manager_id" in data:
            _check_manager(request, data["manager_id"])
        services.update_employee(target.pk, data, actor=actor(request))
        return Response(
            employee_body(
                employees(include_inactive=True).get(pk=target.pk),
                show_user=_show_user(request),
                view=scope(request, VIEW),
            )
        )


class EmployeeTransferView(_PeopleView):
    access = RequiresPermission(TRANSFER)

    @extend_schema(
        operation_id="employeesTransfer",
        summary="Change the primary department and/or branch",
        request=_Transfer,
        responses={200: _Employee},
    )
    def post(self, request: Request, employee_id: str) -> Response:
        target = _in(request, TRANSFER, employee_id)
        data = body(request)
        _check_placement(
            request,
            TRANSFER,
            data.get("department_id") or target.department_id,
            data.get("branch_id") or target.branch_id,
        )
        services.transfer_employee(
            target.pk,
            department_id=data.get("department_id"),
            branch_id=data.get("branch_id"),
            actor=actor(request),
        )
        return Response(
            employee_body(
                employees(include_inactive=True).get(pk=target.pk),
                show_user=_show_user(request),
                view=scope(request, VIEW),
            )
        )


class EmployeeDeactivateView(_PeopleView):
    access = RequiresPermission(DEACTIVATE)

    @extend_schema(
        operation_id="employeesDeactivate",
        summary="Deactivate an employee (needs a replacement manager if they have reports)",
        request=_Deactivate,
        responses={200: _Employee, 409: error_response("DEPENDENCY_VIOLATION")},
    )
    def post(self, request: Request, employee_id: str) -> Response:
        target = _in(request, DEACTIVATE, employee_id)
        data = body(request)
        replacement = data.get("replacement_manager_id")
        _check_manager(request, replacement, "replacement_manager_id")
        left_on = data.get("left_on")
        if left_on not in (None, ""):
            try:
                left_on = dt.date.fromisoformat(str(left_on))
            except ValueError as exc:
                raise ValidationFailed(
                    details=[{"field": "left_on", "code": "INVALID", "message": "Use YYYY-MM-DD."}]
                ) from exc
        else:
            left_on = None
        services.deactivate_employee(
            target.pk, left_on=left_on, replacement_manager_id=replacement, actor=actor(request)
        )
        return Response(
            employee_body(
                employees(include_inactive=True).get(pk=target.pk),
                show_user=_show_user(request),
                view=scope(request, VIEW),
            )
        )


class EmployeeReactivateView(_PeopleView):
    access = RequiresPermission(DEACTIVATE)

    @extend_schema(
        operation_id="employeesReactivate",
        summary="Reactivate an employee",
        request=None,
        responses={200: _Employee},
    )
    def post(self, request: Request, employee_id: str) -> Response:
        target = _in(request, DEACTIVATE, employee_id)
        services.reactivate_employee(target.pk, actor=actor(request))
        return Response(
            employee_body(
                employees(include_inactive=True).get(pk=target.pk),
                show_user=_show_user(request),
                view=scope(request, VIEW),
            )
        )
