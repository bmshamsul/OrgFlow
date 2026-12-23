"""HTTP API for the employee directory (ORG-05, ORG-06; P1-F.2).

Every list and detail goes through the caller's scope for ``people.employee.view``; out-of-scope
employees are absent from lists and counts and return 404. Writes check the record and every
referenced department, branch and employee against the caller's scope (authorization-model.md 4
rules 6 and 7)."""

import datetime as dt
import uuid
from typing import Any

from django.db.models import Count, F, Q, QuerySet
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
    choice_param,
    date_param,
    page,
    paged,
    params,
    query,
    uuid_param,
)
from orgflow.common.errors import NotFound, PermissionDenied, ValidationFailed
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import User, actor, in_scope_or_404, scope
from orgflow.modules.audit.interface import record
from orgflow.modules.modules.interface import (
    AUTHENTICATED,
    DeclaredAPIView,
    RequiresPermission,
)
from orgflow.modules.organization.interface import branch as find_branch
from orgflow.modules.organization.interface import department as find_department
from orgflow.modules.organization.interface import organization_today
from orgflow.modules.people import employee_report, services
from orgflow.modules.people.models import Employee
from orgflow.modules.people.selectors import (
    employees,
    job_titles,
    manager_suggestions,
    next_employee_code,
)

VIEW = "people.employee.view"
CREATE = "people.employee.create"
UPDATE = "people.employee.update"
DEACTIVATE = "people.employee.deactivate"
TRANSFER = "people.employee.transfer"
VIEW_PERSONAL = "people.employee.view_personal"
LIST_DOC = PAGE_DOC + params(
    ("q", str, "Search name, code, job title or email (up to five words)"),
    ("department", str, "Department ID"),
    ("include_sub_departments", bool, "With department: include its sub-departments"),
    ("branch", str, "Branch ID"),
    ("manager", str, "Direct manager's employee ID, or top for the top of the org chart"),
    ("status", str, "active (default), inactive or all"),
    ("ordering", str, "name (default), -name, code, -code, joined or -joined"),
)
ORDERING: dict[str, tuple[Any, ...]] = {
    # Employees without a join date go last in both directions.
    "joined": (F("joined_on").asc(nulls_last=True), "first_name", "id"),
    "-joined": (F("joined_on").desc(nulls_last=True), "first_name", "id"),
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


def with_reports_count(queryset: QuerySet[Employee], view: Any) -> QuerySet[Employee]:
    """Annotate each row with its active direct reports that the caller may see (one query)."""
    return queryset.annotate(
        visible_reports=Count(
            "direct_reports",
            filter=Q(direct_reports__status=Employee.Status.ACTIVE)
            & view.employee_q("direct_reports__"),
            distinct=True,
        )
    )


def _visible(person: Employee | None, view: Any) -> Employee | None:
    return (
        person if view is None or (person is not None and view.contains_employee(person)) else None
    )


def may_see_personal(request: Request, e: Employee) -> bool:
    """Personal contact details: the employee themselves, or holders of
    ``people.employee.view_personal`` (a sensitive permission) for this employee."""
    own = getattr(request.user, "employee_id", None)
    return own == e.pk or scope(request, VIEW_PERSONAL).contains_employee(e)


def employee_body(
    e: Employee, *, show_user: bool, view: Any = None, personal: bool = False
) -> dict[str, Any]:
    """``view`` is the caller's ``people.employee.view`` scope: the manager is shown only when the
    caller could open that employee themselves (an out-of-scope manager is 404 on its own).
    ``personal`` adds the private contact details (detail responses only)."""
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
        "manager": _summary(_visible(e.manager, view)),
        "dotted_line_manager": _summary(_visible(e.dotted_line_manager, view)),
        "status": e.status,
        "joined_on": e.joined_on,
        "left_on": e.left_on,
        "reports_count": (
            e.visible_reports  # annotated by with_reports_count
            if hasattr(e, "visible_reports")
            else Employee.objects.filter(manager=e, status=Employee.Status.ACTIVE)
            .filter(view.employee_q() if view is not None else Q())
            .count()
        ),
    }
    if personal:
        data["personal_email"] = e.personal_email
        data["personal_phone"] = e.personal_phone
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
        "dotted_line_manager": _EmployeeRef.__class__(
            allow_null=True, help_text="Dotted-line (functional) manager; grants no access."
        ),
        "personal_email": serializers.CharField(
            required=False,
            help_text="Detail only, for the employee and holders of people.employee.view_personal.",
        ),
        "personal_phone": serializers.CharField(required=False, help_text="As personal_email."),
        "status": serializers.CharField(),
        "joined_on": serializers.DateField(allow_null=True),
        "left_on": serializers.DateField(allow_null=True),
        "reports_count": serializers.IntegerField(
            help_text="Active direct reports the caller may see."
        ),
        "user_id": serializers.UUIDField(
            required=False,
            allow_null=True,
            help_text="Only for holders of accounts.user.view at organization scope.",
        ),
        "can_update": serializers.BooleanField(
            required=False, help_text="Detail only: the caller may edit this person."
        ),
        "can_transfer": serializers.BooleanField(
            required=False, help_text="Detail only: the caller may transfer this person."
        ),
        "can_deactivate": serializers.BooleanField(
            required=False,
            help_text="Detail only: the caller may deactivate or reactivate this person.",
        ),
    },
)
_EmployeeWrite = inline_serializer(
    "EmployeeWrite",
    {
        "employee_code": serializers.CharField(
            required=False, help_text="Leave out when creating to get the next automatic code."
        ),
        "first_name": serializers.CharField(required=False),
        "last_name": serializers.CharField(required=False),
        "job_title": serializers.CharField(required=False),
        "work_email": serializers.CharField(required=False),
        "work_phone": serializers.CharField(required=False),
        "personal_email": serializers.CharField(required=False),
        "personal_phone": serializers.CharField(
            required=False, help_text="E.164, e.g. +8801712345678."
        ),
        "joined_on": serializers.DateField(required=False, allow_null=True),
        "department_id": serializers.UUIDField(
            required=False, help_text="Create only; use transfer to change."
        ),
        "branch_id": serializers.UUIDField(
            required=False, help_text="Create only; use transfer to change."
        ),
        "manager_id": serializers.UUIDField(required=False, allow_null=True),
        "dotted_line_manager_id": serializers.UUIDField(required=False, allow_null=True),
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


def _detail(request: Request, employee_id: uuid.UUID) -> dict[str, Any]:
    """One employee as a detail response, with personal contact details when the caller may see
    them."""
    e = employees(include_inactive=True).get(pk=employee_id)
    data = employee_body(
        e,
        show_user=_show_user(request),
        view=scope(request, VIEW),
        personal=may_see_personal(request, e),
    )
    # What the caller may do with this person, decided by the same scope check as the write
    # (``_in``): the screens show a button only when the server would accept it.
    can_view = scope(request, VIEW).contains_employee(e)
    for flag, code in (
        ("can_update", UPDATE),
        ("can_transfer", TRANSFER),
        ("can_deactivate", DEACTIVATE),
    ):
        data[flag] = can_view and scope(request, code).contains_employee(e)
    return data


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
        view = scope(request, VIEW)
        if params.get("manager") == "top":
            # Top of the caller's org chart: no manager, an inactive one, or one outside the scope.
            top = Q(manager__isnull=True) | Q(manager__status=Employee.Status.INACTIVE)
            if not view.all:
                top |= ~view.employee_q("manager__")
            queryset = queryset.filter(top)
        else:
            manager = uuid_param(params, "manager")
            if manager is not None:
                queryset = queryset.filter(manager_id=manager)
        queryset = with_reports_count(queryset, view)
        show_user = _show_user(request)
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
        _check_manager(request, data.get("dotted_line_manager_id"), "dotted_line_manager_id")
        employee = services.create_employee(data, actor=actor(request))
        return Response(
            _detail(request, employee.pk),
            status=201,
        )


_Count = inline_serializer(
    "NamedCount",
    {
        "id": serializers.UUIDField(allow_null=True),
        "name": serializers.CharField(),
        "count": serializers.IntegerField(),
    },
)
_Month = inline_serializer(
    "MonthCount", {"month": serializers.CharField(), "count": serializers.IntegerField()}
)
_Anniversary = inline_serializer(
    "Anniversary",
    {
        "employee": _EmployeeRef.__class__(),
        "date": serializers.DateField(),
        "years": serializers.IntegerField(),
    },
)


def _months_back(today: dt.date, count: int) -> list[dt.date]:
    first = today.replace(day=1)
    months = []
    for _ in range(count):
        months.append(first)
        first = (first - dt.timedelta(days=1)).replace(day=1)
    return list(reversed(months))


def _anniversary(joined: dt.date, year: int) -> dt.date:
    try:
        return joined.replace(year=year)
    except ValueError:  # 29 February in a common year
        return joined.replace(year=year, day=28)


class EmployeeSummaryView(_PeopleView):
    """Workforce at a glance, counted only over employees the caller may see."""

    access = RequiresPermission(VIEW)

    @extend_schema(
        operation_id="employeesSummary",
        summary="Headcount, hires, leavers and anniversaries within the caller's scope",
        responses={
            200: inline_serializer(
                "WorkforceSummary",
                {
                    "active": serializers.IntegerField(),
                    "inactive": serializers.IntegerField(),
                    "joined_this_month": serializers.IntegerField(),
                    "left_last_90_days": serializers.IntegerField(),
                    "without_manager": serializers.IntegerField(),
                    "by_department": _Count.__class__(many=True),
                    "by_branch": _Count.__class__(many=True),
                    "hires_by_month": _Month.__class__(many=True),
                    "leavers_by_month": _Month.__class__(many=True),
                    "anniversaries": _Anniversary.__class__(many=True),
                },
            )
        },
    )
    def get(self, request: Request) -> Response:
        query(request, ())
        today = dt.date.today()
        visible = employees(include_inactive=True).filter(scope(request, VIEW).employee_q())
        active = visible.filter(status=Employee.Status.ACTIVE)

        def grouped(field: str) -> list[dict[str, Any]]:
            rows = (
                active.values(f"{field}_id", f"{field}__name")
                .annotate(count=Count("id"))
                .order_by("-count", f"{field}__name")
            )
            return [
                {"id": r[f"{field}_id"], "name": r[f"{field}__name"] or "", "count": r["count"]}
                for r in rows
            ]

        months = _months_back(today, 12)
        start = months[0]

        def per_month(field: str) -> list[dict[str, Any]]:
            counts: dict[str, int] = {m.strftime("%Y-%m"): 0 for m in months}
            for value in visible.filter(**{f"{field}__gte": start}).values_list(field, flat=True):
                key = value.strftime("%Y-%m")
                if key in counts:
                    counts[key] += 1
            return [{"month": k, "count": v} for k, v in counts.items()]

        horizon = today + dt.timedelta(days=30)
        upcoming = []
        for e in (
            active.exclude(joined_on__isnull=True)
            .select_related(None)
            .only("id", "employee_code", "first_name", "last_name", "joined_on")
        ):
            if e.joined_on is None:
                continue
            day = _anniversary(e.joined_on, today.year)
            if day < today:
                day = _anniversary(e.joined_on, today.year + 1)
            years = day.year - e.joined_on.year
            if years >= 1 and day <= horizon:
                upcoming.append((day, e, years))
        upcoming.sort(key=lambda item: (item[0], item[1].first_name))
        return Response(
            {
                "active": active.count(),
                "inactive": visible.filter(status=Employee.Status.INACTIVE).count(),
                "joined_this_month": visible.filter(joined_on__gte=today.replace(day=1)).count(),
                "left_last_90_days": visible.filter(
                    left_on__gte=today - dt.timedelta(days=90)
                ).count(),
                "without_manager": active.filter(manager__isnull=True).count(),
                "by_department": grouped("department"),
                "by_branch": grouped("branch"),
                "hires_by_month": per_month("joined_on"),
                "leavers_by_month": per_month("left_on"),
                "anniversaries": [
                    {"employee": _summary(e), "date": day, "years": years}
                    for day, e, years in upcoming[:10]
                ],
            }
        )


class NextEmployeeCodeView(_PeopleView):
    """The code the next new employee will get when none is given (a preview: the code is
    assigned when the employee is saved)."""

    access = RequiresPermission(CREATE)

    @extend_schema(
        operation_id="employeesNextCode",
        summary="Next automatic employee code",
        responses={200: inline_serializer("NextCode", {"code": serializers.CharField()})},
    )
    def get(self, request: Request) -> Response:
        query(request, ())
        return Response({"code": next_employee_code()}, headers={"Cache-Control": "no-store"})


class JobTitleListView(_PeopleView):
    """Job titles in use in the organization; a new one is added when an employee first gets it."""

    access = RequiresPermission(VIEW)

    @extend_schema(
        operation_id="jobTitlesList",
        summary="Job titles to choose from",
        parameters=params(("q", str, "Part of the title")),
        responses={
            200: inline_serializer(
                "JobTitleList",
                {"results": serializers.ListField(child=serializers.CharField())},
            )
        },
    )
    def get(self, request: Request) -> Response:
        filters = query(request, {"q"})
        names = list(job_titles(filters.get("q") or None).values_list("name", flat=True)[:500])
        return Response({"results": names})


_Suggestion = inline_serializer(
    "ManagerSuggestion",
    {
        "employee": inline_serializer(
            "SuggestedPerson",
            {
                "id": serializers.UUIDField(),
                "employee_code": serializers.CharField(),
                "full_name": serializers.CharField(),
                "job_title": serializers.CharField(),
                "department": _Ref.__class__(allow_null=True),
                "branch": _Ref.__class__(allow_null=True),
            },
        ),
        "reason": serializers.ChoiceField(
            choices=[
                "team_manager",
                "department_head_here",
                "branch_head",
                "department_head",
                "parent_department_head",
            ]
        ),
    },
)


def _suggested(pair: tuple[Employee, str]) -> dict[str, Any]:
    person, reason = pair
    return {
        "employee": {
            "id": person.pk,
            "employee_code": person.employee_code,
            "full_name": person.full_name,
            "job_title": person.job_title,
            "department": None
            if person.department is None
            else {"id": person.department.pk, "name": person.department.name},
            "branch": None
            if person.branch is None
            else {"id": person.branch.pk, "name": person.branch.name},
        },
        "reason": reason,
    }


class ManagerSuggestionsView(_PeopleView):
    """Who someone placed in a department and branch should report to, following the hierarchy
    (see ``selectors.manager_suggestions``). Only employees the caller may see are offered."""

    access = RequiresPermission(VIEW)

    @extend_schema(
        operation_id="employeesManagerSuggestions",
        summary="Suggested line and dotted-line managers for a placement",
        parameters=params(
            ("department", str, "Department ID (required)"),
            ("branch", str, "Branch ID (required)"),
            (
                "employee",
                str,
                "The employee being placed, when editing (excluded with their reports)",
            ),
        ),
        responses={
            200: inline_serializer(
                "ManagerSuggestions",
                {
                    "line": _Suggestion.__class__(many=True),
                    "dotted_line": _Suggestion.__class__(many=True),
                    "recommended": inline_serializer(
                        "RecommendedManagers",
                        {
                            "manager_id": serializers.UUIDField(),
                            "dotted_line_manager_id": serializers.UUIDField(allow_null=True),
                        },
                    ).__class__(allow_null=True),
                },
            ),
            400: error_response("INVALID_FILTER"),
        },
    )
    def get(self, request: Request) -> Response:
        filters = query(request, {"department", "branch", "employee"})
        department_id = uuid_param(filters, "department")
        branch_id = uuid_param(filters, "branch")
        if department_id is None or branch_id is None:
            raise ValidationFailed(
                details=[
                    {"field": f, "code": "REQUIRED", "message": "Required."}
                    for f in ("department", "branch")
                    if uuid_param(filters, f) is None
                ]
            )
        employee_id = uuid_param(filters, "employee")
        if employee_id is not None:
            _in(request, VIEW, employee_id)
        found = manager_suggestions(
            department_id=department_id,
            branch_id=branch_id,
            employee_id=employee_id,
            visible=scope(request, VIEW).employee_q(),
        )
        return Response(
            {
                "line": [_suggested(p) for p in found.line],
                "dotted_line": [_suggested(p) for p in found.dotted_line],
                "recommended": found.recommended,
            },
            headers={"Cache-Control": "no-store"},
        )


class EmployeeDetailView(_PeopleView):
    access = {"GET": RequiresPermission(VIEW), "PATCH": RequiresPermission(UPDATE)}

    @extend_schema(
        operation_id="employeesGet",
        summary="An employee",
        responses={200: _Employee, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        return Response(_detail(request, _in(request, VIEW, employee_id).pk))

    @extend_schema(
        operation_id="employeesUpdate",
        summary="Update profile fields or the manager",
        request=_EmployeeWrite,
        responses={200: _Employee},
    )
    def patch(self, request: Request, employee_id: str) -> Response:
        target = _in(request, UPDATE, employee_id)
        data = body(request)
        if "manager_id" in data and getattr(request.user, "employee_id", None) == target.pk:
            # Your own reporting line decides who approves your requests, and with no manager
            # your leave is only a notice (PO, 2026-12-14). Someone else must change it.
            record(
                module="people",
                action="employee.update",
                entity_type="people.employee",
                entity_id=target.pk,
                actor=actor(request),
                context={"outcome": "denied", "reason": "own_reporting_line"},
                security=True,
            )
            raise PermissionDenied("You cannot change who you report to.")
        for field in ("manager_id", "dotted_line_manager_id"):
            if field in data:
                _check_manager(request, data[field], field)
        if any(f in data for f in services.PRIVATE_FIELDS) and not may_see_personal(
            request, target
        ):
            # Personal details can be entered at onboarding; changing them later needs the right to
            # see them (nobody overwrites what they cannot see).
            raise ValidationFailed(
                details=[
                    {"field": f, "code": "FORBIDDEN", "message": "You cannot change this."}
                    for f in services.PRIVATE_FIELDS
                    if f in data
                ]
            )
        services.update_employee(target.pk, data, actor=actor(request))
        return Response(_detail(request, target.pk))


_OwnContact = inline_serializer(
    "OwnContact",
    fields={
        "personal_email": serializers.CharField(allow_blank=True),
        "personal_phone": serializers.CharField(allow_blank=True),
    },
)


class MyContactView(_PeopleView):
    access = AUTHENTICATED

    @staticmethod
    def _me(request: Request) -> Employee:
        employee_id = getattr(request.user, "employee_id", None)
        target = (
            employees(include_inactive=True).filter(pk=employee_id).first() if employee_id else None
        )
        if target is None:
            raise ValidationFailed(
                details=[
                    {
                        "field": "",
                        "code": "NO_EMPLOYEE",
                        "message": "Your account is not linked to an employee.",
                    }
                ]
            )
        return target

    @staticmethod
    def _body(e: Employee) -> Response:
        return Response({"personal_email": e.personal_email, "personal_phone": e.personal_phone})

    @extend_schema(
        operation_id="meContactGet",
        summary="Your own personal email and phone",
        responses={200: _OwnContact, 400: error_response("NO_EMPLOYEE")},
    )
    def get(self, request: Request) -> Response:
        return self._body(self._me(request))

    @extend_schema(
        operation_id="meContactUpdate",
        summary="Change your own personal email and phone",
        request=_OwnContact,
        responses={200: _OwnContact, 400: error_response("VALIDATION_ERROR or NO_EMPLOYEE")},
    )
    def patch(self, request: Request) -> Response:
        me = self._me(request)
        services.update_own_contact(me.pk, body(request), actor=actor(request))
        return self._body(self._me(request))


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
        return Response(_detail(request, target.pk))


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
        return Response(_detail(request, target.pk))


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
        return Response(_detail(request, target.pk))


# --- employee report (RPT-01) -------------------------------------------------------------------

REPORT_VIEW = "people.report.view"
_REPORT_FIXED = {"from", "to", "department", "branch", "job_title"}
_REPORT_DOC = params(
    ("from", str, "First day (YYYY-MM-DD, default 1 January this year)"),
    ("to", str, "Last day (YYYY-MM-DD, default today)"),
    ("department", str, "Department ID (with its sub-departments)"),
    ("branch", str, "Branch ID"),
    ("job_title", str, "Job title (exact, any case)"),
    ("employment_type", str, "Employment type value (when HR is on)"),
)
_ReportRow = inline_serializer(
    "EmployeeReportRow",
    {
        "key": serializers.CharField(),
        "label": serializers.CharField(),
        "headcount": serializers.IntegerField(),
        "joiners": serializers.IntegerField(),
        "leavers": serializers.IntegerField(),
    },
)
_EmployeeReport = inline_serializer(
    "EmployeeReport",
    {
        "from": serializers.DateField(),
        "to": serializers.DateField(),
        "totals": inline_serializer(
            "EmployeeReportTotals",
            {
                "headcount": serializers.IntegerField(),
                "joiners": serializers.IntegerField(),
                "leavers": serializers.IntegerField(),
            },
        ),
        "dimensions": inline_serializer(
            "EmployeeReportDimension",
            {"key": serializers.CharField(), "label": serializers.CharField()},
        ).__class__(many=True),
        "groups": serializers.DictField(child=_ReportRow.__class__(many=True)),
    },
)


def _employee_report(request: Request) -> dict[str, Any]:
    allowed = _REPORT_FIXED | {d["key"] for d in employee_report.available_dimensions()}
    found = query(request, allowed | {"group"})
    today = organization_today()
    first, last = employee_report.default_period(today)
    start = date_param(found, "from") or first
    end = date_param(found, "to") or last
    extra = {k: v for k, v in found.items() if k not in _REPORT_FIXED | {"group"} and v != ""}
    return employee_report.build(
        reach=scope(request, REPORT_VIEW),
        viewer=request.user,
        start=start,
        end=end,
        department_id=uuid_param(found, "department"),
        branch_id=uuid_param(found, "branch"),
        job_title=found.get("job_title", "").strip(),
        extra=extra,
    )


class EmployeeReportView(_PeopleView):
    access = RequiresPermission(REPORT_VIEW)

    @extend_schema(
        operation_id="peopleReportEmployees",
        summary="Headcount, joiners and leavers by department, branch, job title and type",
        parameters=_REPORT_DOC,
        responses={200: _EmployeeReport, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        return Response(_employee_report(request))


class EmployeeReportExportView(_PeopleView):
    access = RequiresPermission(REPORT_VIEW)

    @extend_schema(
        operation_id="peopleReportEmployeesExport",
        summary="One grouping of the employee report as a CSV file",
        parameters=_REPORT_DOC
        + params(("group", str, "department (default), branch, job_title, ...")),
        responses={(200, "text/csv"): OpenApiTypes.STR, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> HttpResponse:
        report = _employee_report(request)
        group = choice_param(
            request.query_params, "group", [d["key"] for d in report["dimensions"]], "department"
        )
        response = HttpResponse(
            employee_report.to_csv(report, group), content_type="text/csv; charset=utf-8"
        )
        response["Content-Disposition"] = f'attachment; filename="employees-by-{group}.csv"'
        response["X-Content-Type-Options"] = "nosniff"
        return response
