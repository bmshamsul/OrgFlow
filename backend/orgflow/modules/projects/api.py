"""HTTP API for projects.

A project is opened by its members and by holders of ``projects.project.view`` or ``.manage``
reaching its owner; anyone else gets "not found". Tasks of a project are tasks (``/tasks/<id>``);
adding and listing them goes through the project.
"""

import uuid
from collections import defaultdict
from typing import Any

from django.db.models import Count, Q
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
from orgflow.common.errors import InvalidFilter, NotFound
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import in_scope_or_404, resolve, scope
from orgflow.modules.modules.interface import AUTHENTICATED, DeclaredAPIView, RequiresPermission
from orgflow.modules.people.interface import employees as employee_directory
from orgflow.modules.projects import access, reports, services
from orgflow.modules.projects.models import Project
from orgflow.modules.tasks import interface as tasks

CREATE = "projects.project.create"
REPORT_VIEW = "projects.report.view"
STATUSES = services.STATUSES
BOARD = ("todo", "in_progress", "blocked", "done")
BOARD_LABELS = {
    "todo": "To do",
    "in_progress": "In progress",
    "blocked": "Blocked",
    "done": "Done",
}

_Obj = serializers.DictField()
_Project = inline_serializer(
    "Project",
    {
        "id": serializers.UUIDField(),
        "code": serializers.CharField(),
        "name": serializers.CharField(),
        "status": serializers.CharField(),
        "owner": _Obj,
        "department": serializers.DictField(allow_null=True),
        "start_on": serializers.DateField(allow_null=True),
        "due_on": serializers.DateField(allow_null=True),
        "my_role": serializers.CharField(allow_null=True),
        "member_count": serializers.IntegerField(),
        "progress": _Obj,
        "can_edit": serializers.BooleanField(),
        "can_manage_members": serializers.BooleanField(),
        "can_add_tasks": serializers.BooleanField(),
        "description": serializers.CharField(required=False),
        "members": serializers.ListField(child=serializers.DictField(), required=False),
        "milestones": serializers.ListField(child=serializers.DictField(), required=False),
    },
)
_ProjectWrite = inline_serializer(
    "ProjectWrite",
    {
        "code": serializers.CharField(required=False),
        "name": serializers.CharField(required=False),
        "description": serializers.CharField(required=False),
        "owner_id": serializers.UUIDField(required=False),
        "department_id": serializers.UUIDField(required=False, allow_null=True),
        "start_on": serializers.DateField(required=False, allow_null=True),
        "due_on": serializers.DateField(required=False, allow_null=True),
        "status": serializers.CharField(required=False),
    },
)
_MemberWrite = inline_serializer(
    "ProjectMemberWrite",
    {
        "employee_id": serializers.UUIDField(required=False),
        "role": serializers.ChoiceField(choices=services.ROLES, required=False),
    },
)
_MilestoneWrite = inline_serializer(
    "ProjectMilestoneWrite",
    {
        "name": serializers.CharField(required=False),
        "due_on": serializers.DateField(required=False, allow_null=True),
        "done": serializers.BooleanField(required=False),
    },
)
_Board = inline_serializer(
    "ProjectBoard",
    {"columns": serializers.ListField(child=serializers.DictField())},
)
_Report = inline_serializer(
    "ProjectReport",
    {
        "by_status": serializers.ListField(child=serializers.DictField()),
        "projects": serializers.ListField(child=serializers.DictField()),
        "workload": serializers.ListField(child=serializers.DictField()),
    },
)
_Person = inline_serializer(
    "ProjectPerson",
    {
        "id": serializers.UUIDField(),
        "employee_code": serializers.CharField(),
        "full_name": serializers.CharField(),
    },
)


_TaskOut = inline_serializer(
    "ProjectTask",
    {
        "id": serializers.UUIDField(),
        "title": serializers.CharField(),
        "status": serializers.CharField(),
    },
)


class _View(DeclaredAPIView):
    module = "projects"
    feature = "projects.projects"


def _person(e: Any) -> dict[str, Any]:
    return {"id": e.pk, "employee_code": e.employee_code, "full_name": e.full_name}


def _stats(rows: list[Project]) -> dict[str, dict[str, int]]:
    ids = [str(p.pk) for p in rows]
    found = tasks.context_stats(services.CONTEXT, ids, services.today())
    out: dict[str, dict[str, int]] = {}
    for row in Project.objects.filter(pk__in=[p.pk for p in rows]).annotate(
        ms_total=Count("milestones"), ms_done=Count("milestones", filter=Q(milestones__done=True))
    ):
        s = found[str(row.pk)]
        out[str(row.pk)] = {
            "tasks_total": s["total"],
            "tasks_done": s["done"],
            "tasks_overdue": s["overdue"],
            "milestones_total": row.ms_total,
            "milestones_done": row.ms_done,
            "percent": services.progress(s["done"], s["total"], row.ms_done, row.ms_total),
        }
    return out


def project_body(
    p: Project, user: Any, stats: dict[str, int], *, detail: bool = False
) -> dict[str, Any]:
    role = access.role_of(user, p)
    data: dict[str, Any] = {
        "id": p.pk,
        "code": p.code,
        "name": p.name,
        "status": p.status,
        "owner": _person(p.owner),
        "department": (
            {"id": p.department_id, "name": p.department.name} if p.department else None
        ),
        "start_on": p.start_on,
        "due_on": p.due_on,
        "my_role": role,
        "member_count": len(p.members.all()),
        "progress": stats,
        "can_edit": access.may_edit(user, p),
        "can_manage_members": access.may_manage_members(user, p),
        "can_add_tasks": access.may_add_tasks(user, p),
    }
    if detail:
        data["description"] = p.description
        data["members"] = [
            {"employee": _person(m.employee), "role": m.role}
            for m in p.members.select_related("employee").order_by("created_at")
        ]
        data["milestones"] = [
            {"id": m.pk, "name": m.name, "due_on": m.due_on, "done": m.done}
            for m in p.milestones.all()
        ]
    return data


def _detail(request: Request, project_id: Any) -> dict[str, Any]:
    found = services.get_project(project_id)
    if found is None:
        raise NotFound("Not found.")
    out: dict[str, Any] = plain(
        project_body(found, request.user, _stats([found])[str(found.pk)], detail=True)
    )
    return out


def _project_or_404(request: Request, project_id: str) -> Project:
    found = services.get_project(project_id)
    in_scope_or_404(
        found is not None and access.may_view(request.user, found), "Project not found."
    )
    if found is None:
        raise NotFound("Not found.")
    return found


class ProjectsView(_View):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(CREATE)}

    @extend_schema(
        operation_id="projectsList",
        summary="Projects I am a member of or may see",
        parameters=PAGE_DOC
        + params(
            ("status", str, "A status"),
            ("department", str, "Department ID"),
            ("owner", str, "Employee ID of the owner"),
            ("mine", bool, "Only projects I am a member of"),
            ("q", str, "Words in the name or code"),
        ),
        responses={200: paged("ProjectPage", _Project)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"status", "department", "owner", "mine", "q"})
        queryset = access.visible(
            Project.objects.select_related("owner", "owner__department", "department"),
            request.user,
        ).prefetch_related("members")
        if found.get("status"):
            queryset = queryset.filter(status=choice_param(found, "status", STATUSES, ""))
        department = uuid_param(found, "department")
        if department is not None:
            queryset = queryset.filter(department_id=department)
        owner = uuid_param(found, "owner")
        if owner is not None:
            queryset = queryset.filter(owner_id=owner)
        if bool_param(found, "mine"):
            queryset = queryset.filter(
                members__employee_id=getattr(request.user, "employee_id", None) or uuid.UUID(int=0)
            )
        if found.get("q"):
            q = found["q"][:100]
            queryset = queryset.filter(Q(name__icontains=q) | Q(code__icontains=q))
        holder: dict[str, Any] = {}

        def prepare(rows: list[Project]) -> None:
            holder["stats"] = _stats(rows)

        def serialize(p: Project) -> dict[str, Any]:
            out: dict[str, Any] = plain(project_body(p, request.user, holder["stats"][str(p.pk)]))
            return out

        return page(request, self, queryset, serialize, prepare)

    @extend_schema(
        operation_id="projectsCreate",
        summary="Create a project",
        request=_ProjectWrite,
        responses={
            201: _Project,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        made = services.create_project(body(request), user=request.user)
        return Response(_detail(request, made.pk), status=201)


class PeopleView(_View):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="projectsPeople",
        summary="People I may name as owner or add as member",
        parameters=params(("q", str, "Part of a name or code")),
        responses={200: _Person.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"q"})
        reaches = [
            resolve(request.user, code)
            for code in (CREATE, access.MANAGE, access.VIEW, "people.employee.view")
        ]
        queryset = employee_directory(q=found.get("q") or None)
        if not any(r.all for r in reaches):
            cond = Q(pk=getattr(request.user, "employee_id", None))
            for reach in reaches:
                if not reach.empty:
                    cond |= reach.employee_q()
            queryset = queryset.filter(cond)
        return Response([_person(e) for e in queryset.order_by("first_name", "last_name")[:30]])


class ProjectDetailView(_View):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="projectsGet",
        summary="One project I may see",
        responses={200: _Project, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, project_id: str) -> Response:
        found = _project_or_404(request, project_id)
        return Response(_detail(request, found.pk))

    @extend_schema(
        operation_id="projectsUpdate",
        summary="Change a project",
        request=_ProjectWrite,
        responses={
            200: _Project,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
        },
    )
    def patch(self, request: Request, project_id: str) -> Response:
        found = _project_or_404(request, project_id)
        services.update_project(found.pk, body(request), user=request.user)
        return Response(_detail(request, found.pk))

    @extend_schema(
        operation_id="projectsDelete",
        summary="Delete a project that never had a task",
        responses={
            204: None,
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("DEPENDENCY_VIOLATION"),
        },
    )
    def delete(self, request: Request, project_id: str) -> Response:
        found = _project_or_404(request, project_id)
        services.delete_project(found.pk, user=request.user)
        return Response(status=204)


class MembersView(_View):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="projectsMembersAdd",
        summary="Add a member",
        request=_MemberWrite,
        responses={
            201: _Project,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request, project_id: str) -> Response:
        found = _project_or_404(request, project_id)
        services.add_member(found.pk, body(request), user=request.user)
        return Response(_detail(request, found.pk), status=201)


class MemberView(_View):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="projectsMembersUpdate",
        summary="Change a member's role",
        request=_MemberWrite,
        responses={200: _Project, 404: error_response("NOT_FOUND")},
    )
    def patch(self, request: Request, project_id: str, employee_id: str) -> Response:
        found = _project_or_404(request, project_id)
        services.update_member(found.pk, employee_id, body(request), user=request.user)
        return Response(_detail(request, found.pk))

    @extend_schema(
        operation_id="projectsMembersRemove",
        summary="Remove a member (their open tasks here become unassigned)",
        responses={200: _Project, 404: error_response("NOT_FOUND")},
    )
    def delete(self, request: Request, project_id: str, employee_id: str) -> Response:
        found = _project_or_404(request, project_id)
        services.remove_member(found.pk, employee_id, user=request.user)
        return Response(_detail(request, found.pk))


class MilestonesView(_View):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="projectsMilestonesCreate",
        summary="Add a milestone",
        request=_MilestoneWrite,
        responses={201: _Project, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request, project_id: str) -> Response:
        found = _project_or_404(request, project_id)
        services.create_milestone(found.pk, body(request), user=request.user)
        return Response(_detail(request, found.pk), status=201)


class MilestoneView(_View):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="projectsMilestonesUpdate",
        summary="Change or tick a milestone",
        request=_MilestoneWrite,
        responses={200: _Project, 404: error_response("NOT_FOUND")},
    )
    def patch(self, request: Request, project_id: str, milestone_id: str) -> Response:
        found = _project_or_404(request, project_id)
        services.update_milestone(found.pk, milestone_id, body(request), user=request.user)
        return Response(_detail(request, found.pk))

    @extend_schema(
        operation_id="projectsMilestonesDelete",
        summary="Delete a milestone",
        responses={200: _Project, 404: error_response("NOT_FOUND")},
    )
    def delete(self, request: Request, project_id: str, milestone_id: str) -> Response:
        found = _project_or_404(request, project_id)
        services.delete_milestone(found.pk, milestone_id, user=request.user)
        return Response(_detail(request, found.pk))


class ProjectTasksView(_View):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="projectsTasksList",
        summary="Tasks of a project",
        responses={
            200: inline_serializer(
                "ProjectTaskList", {"tasks": serializers.ListField(child=serializers.DictField())}
            )
        },
    )
    def get(self, request: Request, project_id: str) -> Response:
        found = _project_or_404(request, project_id)
        return Response(
            plain({"tasks": tasks.tasks_in_context(request.user, services.CONTEXT, str(found.pk))})
        )

    @extend_schema(
        operation_id="projectsTasksCreate",
        summary="Add a task to a project",
        request=inline_serializer("ProjectTaskWrite", {"title": serializers.CharField()}),
        responses={
            201: _TaskOut,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
        },
    )
    def post(self, request: Request, project_id: str) -> Response:
        found = _project_or_404(request, project_id)
        return Response(
            plain(services.create_task(found.pk, body(request), user=request.user)), status=201
        )


class BoardView(_View):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="projectsBoard",
        summary="The board: the project's tasks in columns by status",
        responses={200: _Board, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, project_id: str) -> Response:
        found = _project_or_404(request, project_id)
        grouped: dict[str, list[Any]] = defaultdict(list)
        for task in tasks.tasks_in_context(request.user, services.CONTEXT, str(found.pk)):
            if task["status"] in BOARD:
                grouped[task["status"]].append(task)
        return Response(
            plain(
                {
                    "columns": [
                        {"status": s, "label": BOARD_LABELS[s], "tasks": grouped.get(s, [])}
                        for s in BOARD
                    ]
                }
            )
        )


# --- reports ----------------------------------------------------------------------------------

_REPORT_PARAMS = params(
    ("status", str, "A status"),
    ("department", str, "Department ID"),
    ("report", str, "CSV only: projects (default) or workload"),
)


def _report(request: Request) -> dict[str, Any]:
    found = query(request, {"status", "department", "report"})
    reach = scope(request, REPORT_VIEW)
    queryset = Project.objects.select_related("owner", "department").order_by("name")
    if not reach.all:
        queryset = queryset.filter(reach.employee_q("owner__"))
    if found.get("status"):
        queryset = queryset.filter(status=choice_param(found, "status", STATUSES, ""))
    department = uuid_param(found, "department")
    if department is not None:
        queryset = queryset.filter(department_id=department)
    rows = list(queryset)
    stats = _stats(rows)
    by_status: dict[str, int] = defaultdict(int)
    projects = []
    names: dict[Any, str] = {}
    workload: dict[Any, dict[str, int]] = defaultdict(lambda: {"open": 0, "done": 0, "overdue": 0})
    today = services.today()
    active: list[str] = []
    for p in rows:
        by_status[p.status] += 1
        s = stats[str(p.pk)]
        projects.append(
            {
                "id": p.pk,
                "code": p.code,
                "name": p.name,
                "status": p.status,
                "owner": p.owner.full_name,
                "due_on": p.due_on,
                "tasks_total": s["tasks_total"],
                "tasks_done": s["tasks_done"],
                "tasks_overdue": s["tasks_overdue"],
                "progress": s["percent"],
            }
        )
        if p.status not in ("completed", "cancelled"):
            active.append(str(p.pk))
    for row in tasks.context_workload(services.CONTEXT, active, today):
        key = row["assignee_id"]
        for k in ("open", "done", "overdue"):
            workload[key][k] += row[k]
    from orgflow.modules.people.interface import Employee

    for e in Employee.objects.filter(pk__in=[k for k in workload if k]):
        names[e.pk] = e.full_name
    return {
        "by_status": [{"status": s, "count": by_status.get(s, 0)} for s in reports.STATUS_ORDER],
        "projects": projects,
        "workload": sorted(
            (
                {"employee_id": k, "name": names.get(k, "Not assigned"), **v}
                for k, v in workload.items()
            ),
            key=lambda r: r["name"],
        ),
    }


class _ReportView(DeclaredAPIView):
    module = "projects"
    feature = "projects.reports"
    access = RequiresPermission(REPORT_VIEW)


class ReportSummaryView(_ReportView):
    @extend_schema(
        operation_id="projectsReportSummary",
        summary="Projects by status, their progress and the workload per person",
        parameters=_REPORT_PARAMS,
        responses={200: _Report, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        return Response(plain(_report(request)))


class ReportExportView(_ReportView):
    @extend_schema(
        operation_id="projectsReportExport",
        summary="The report as a CSV file (report=projects or workload)",
        parameters=_REPORT_PARAMS,
        responses={(200, "text/csv"): OpenApiTypes.STR, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> HttpResponse:
        kind = request.query_params.get("report", "projects")
        if kind not in ("projects", "workload"):
            raise InvalidFilter(
                details=[{"field": "report", "code": "INVALID", "message": "projects or workload"}]
            )
        response = HttpResponse(
            reports.to_csv(_report(request), kind), content_type="text/csv; charset=utf-8"
        )
        response["Content-Disposition"] = f'attachment; filename="projects-{kind}.csv"'
        response["X-Content-Type-Options"] = "nosniff"
        return response
