"""HTTP API for tasks.

``/tasks/me`` and the personal lists need ``tasks.task.create`` (everyone who uses tasks). A task is
opened by id by anyone who may see it (creator, assignee, watcher, a viewer whose scope reaches the
person it belongs to, a context member); anyone else gets "not found" (authorization-model.md 4).
"""

from collections.abc import Mapping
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
from orgflow.modules.tasks import access, bodies, reports, selectors, services
from orgflow.modules.tasks.models import Task, TaskList

CREATE = "tasks.task.create"
ASSIGN = "tasks.task.assign"
VIEW = "tasks.task.view"
REPORT_VIEW = "tasks.report.view"

_Obj = serializers.DictField()
_Task = inline_serializer(
    "Task",
    {
        "id": serializers.UUIDField(),
        "title": serializers.CharField(),
        "status": serializers.CharField(),
        "priority": serializers.CharField(),
        "due_on": serializers.DateField(allow_null=True),
        "due_time": serializers.CharField(allow_null=True),
        "is_overdue": serializers.BooleanField(),
        "completed_at": serializers.DateTimeField(allow_null=True),
        "assignee": serializers.DictField(allow_null=True),
        "created_by": _Obj,
        "context": serializers.DictField(allow_null=True),
        "checklist_total": serializers.IntegerField(),
        "checklist_done": serializers.IntegerField(),
        "can_edit": serializers.BooleanField(),
        "can_progress": serializers.BooleanField(),
        "created_at": serializers.DateTimeField(),
        "description": serializers.CharField(required=False),
        "watchers": serializers.ListField(child=serializers.DictField(), required=False),
        "checklist": serializers.ListField(child=serializers.DictField(), required=False),
        "comments": serializers.ListField(child=serializers.DictField(), required=False),
        "attachments": serializers.ListField(child=serializers.DictField(), required=False),
    },
)
_TaskWrite = inline_serializer(
    "TaskWrite",
    {
        "title": serializers.CharField(required=False),
        "description": serializers.CharField(required=False),
        "assignee_id": serializers.UUIDField(required=False, allow_null=True),
        "watcher_ids": serializers.ListField(child=serializers.UUIDField(), required=False),
        "due_on": serializers.DateField(required=False, allow_null=True),
        "due_time": serializers.CharField(required=False, allow_null=True),
        "priority": serializers.CharField(required=False),
        "status": serializers.CharField(required=False),
        "checklist": serializers.ListField(child=serializers.DictField(), required=False),
    },
)
_List = inline_serializer(
    "TaskList",
    {
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "position": serializers.IntegerField(),
        "count": serializers.IntegerField(),
    },
)
_ListWrite = inline_serializer("TaskListWrite", {"name": serializers.CharField()})
_Person = inline_serializer(
    "TaskPerson",
    {
        "id": serializers.UUIDField(),
        "employee_code": serializers.CharField(),
        "full_name": serializers.CharField(),
    },
)
_Report = inline_serializer(
    "TaskReport",
    {
        "group": serializers.CharField(),
        "rows": serializers.ListField(child=serializers.DictField()),
        "totals": _Obj,
    },
)
_Comment = inline_serializer("TaskCommentWrite", {"body": serializers.CharField()})
_Attach = inline_serializer("TaskAttach", {"file_id": serializers.UUIDField()})
_Ids = inline_serializer(
    "TaskOrder",
    {
        "list_ids": serializers.ListField(child=serializers.UUIDField(), required=False),
        "task_ids": serializers.ListField(child=serializers.UUIDField(), required=False),
        "task_id": serializers.UUIDField(required=False),
    },
)


class _View(DeclaredAPIView):
    module = "tasks"
    feature = "tasks.tasks"


def _task_or_404(request: Request, task_id: str) -> Task:
    found = services.get_task(task_id)
    in_scope_or_404(found is not None and access.may_view(request.user, found), "Task not found.")
    if found is None:
        raise NotFound("Not found.")
    return found


def _detail(request: Request, task_id: Any) -> dict[str, Any]:
    found = services.get_task(task_id)
    if found is None:
        raise NotFound("Not found.")
    shown = bodies.prepare([found], request.user, detail=True)
    out: dict[str, Any] = plain(bodies.body(found, shown, detail=True))
    return out


def _page(request: Request, view: Any, queryset: Any) -> Response:
    holder: dict[str, Any] = {}

    def prepare(rows: list[Task]) -> None:
        holder["shown"] = bodies.prepare(rows, request.user)

    def serialize(task: Task) -> dict[str, Any]:
        out: dict[str, Any] = plain(bodies.body(task, holder["shown"]))
        return out

    return page(request, view, queryset, serialize, prepare)


_LIST_FILTERS = params(
    ("status", str, "A status"),
    ("priority", str, "A priority"),
    ("q", str, "Words in the title"),
)


def _filtered(queryset: Any, found: Mapping[str, str]) -> Any:
    if found.get("status"):
        queryset = queryset.filter(status=choice_param(found, "status", services.STATUSES, ""))
    if found.get("priority"):
        queryset = queryset.filter(
            priority=choice_param(found, "priority", services.PRIORITIES, "")
        )
    if found.get("q"):
        queryset = queryset.filter(title__icontains=found["q"][:100])
    return queryset


# --- my tasks ---------------------------------------------------------------------------------


class MyTasksView(_View):
    access = RequiresPermission(CREATE)

    @extend_schema(
        operation_id="tasksMyList",
        summary="My tasks by view: today, upcoming, overdue, assigned_by_me, watching, list, all",
        parameters=PAGE_DOC
        + _LIST_FILTERS
        + params(
            ("view", str, "today, upcoming, overdue, assigned_by_me, watching, list or all"),
            ("list", str, "List ID (view=list)"),
        ),
        responses={200: paged("TaskPage", _Task)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"view", "list", "status", "priority", "q"})
        view = choice_param(found, "view", selectors.VIEWS, "all")
        list_id = uuid_param(found, "list")
        if view == "list":
            if list_id is None:
                raise InvalidFilter(
                    details=[{"field": "list", "code": "REQUIRED", "message": "Choose a list."}]
                )
            in_scope_or_404(
                TaskList.objects.filter(pk=list_id, owner_id=request.user.pk).exists(),
                "List not found.",
            )
        queryset = selectors.mine(request.user, view, services.today(), list_id=list_id)
        return _page(request, self, _filtered(queryset, found))


class TaskListView(_View):
    access = {"GET": RequiresPermission(VIEW), "POST": RequiresPermission(CREATE)}

    @extend_schema(
        operation_id="tasksList",
        summary="Tasks of the people I may see",
        parameters=PAGE_DOC
        + _LIST_FILTERS
        + params(
            ("assignee", str, "Employee ID"),
            ("department", str, "Department ID"),
            ("overdue", bool, "Only open tasks past their due date"),
        ),
        responses={200: paged("TaskScopedPage", _Task)},
    )
    def get(self, request: Request) -> Response:
        found = query(
            request, PAGE_PARAMS | {"status", "priority", "q", "assignee", "department", "overdue"}
        )
        reach = scope(request, VIEW)
        queryset = selectors.tasks()
        if not reach.all:
            queryset = queryset.filter(access.reach_q(reach))
        queryset = _filtered(queryset, found)
        assignee = uuid_param(found, "assignee")
        if assignee is not None:
            queryset = queryset.filter(assignee_id=assignee)
        department = uuid_param(found, "department")
        if department is not None:
            queryset = queryset.filter(assignee__department_id=department)
        if found.get("overdue") in ("true", "1"):
            queryset = queryset.filter(status__in=services.OPEN, due_on__lt=services.today())
        return _page(request, self, queryset)

    @extend_schema(
        operation_id="tasksCreate",
        summary="Create a task (for myself unless assignee_id says otherwise)",
        request=_TaskWrite,
        responses={
            201: _Task,
            400: error_response("VALIDATION_ERROR"),
        },
    )
    def post(self, request: Request) -> Response:
        made = services.create_task(body(request), user=request.user)
        return Response(_detail(request, made.pk), status=201)


class AssignableView(_View):
    access = RequiresPermission(CREATE)

    @extend_schema(
        operation_id="tasksAssignable",
        summary="People I may give a task to (myself and those in my assign scope)",
        parameters=params(("q", str, "Part of a name or code")),
        responses={200: _Person.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"q"})
        reach = resolve(request.user, ASSIGN)
        queryset = employee_directory(q=found.get("q") or None)
        own = getattr(request.user, "employee_id", None)
        if not reach.all:
            queryset = queryset.filter(reach.employee_q() | _only(own))
        rows = list(queryset.order_by("first_name", "last_name")[:30])
        return Response(
            [{"id": e.pk, "employee_code": e.employee_code, "full_name": e.full_name} for e in rows]
        )


def _only(employee_id: Any) -> Any:
    from django.db.models import Q

    return Q(pk=employee_id) if employee_id else Q(pk__in=[])


class TaskDetailView(_View):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="tasksGet",
        summary="One task I may see",
        responses={200: _Task, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, task_id: str) -> Response:
        found = _task_or_404(request, task_id)
        return Response(_detail(request, found.pk))

    @extend_schema(
        operation_id="tasksUpdate",
        summary="Change a task (the assignee may change status and checklist)",
        request=_TaskWrite,
        responses={
            200: _Task,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
        },
    )
    def patch(self, request: Request, task_id: str) -> Response:
        found = _task_or_404(request, task_id)
        services.update_task(found.pk, body(request), user=request.user)
        return Response(_detail(request, found.pk))

    @extend_schema(
        operation_id="tasksDelete",
        summary="Delete a task",
        responses={
            204: None,
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
        },
    )
    def delete(self, request: Request, task_id: str) -> Response:
        found = _task_or_404(request, task_id)
        services.delete_task(found.pk, user=request.user)
        return Response(status=204)


class TaskCommentView(_View):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="tasksComment",
        summary="Comment on a task I may see",
        request=_Comment,
        responses={201: _Task, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request, task_id: str) -> Response:
        found = _task_or_404(request, task_id)
        services.add_comment(found.pk, body(request).get("body"), user=request.user)
        return Response(_detail(request, found.pk), status=201)


class TaskAttachView(_View):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="tasksAttach",
        summary="Attach an uploaded file (purpose tasks.attachment)",
        request=_Attach,
        responses={200: _Task, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request, task_id: str) -> Response:
        found = _task_or_404(request, task_id)
        services.attach(found.pk, body(request).get("file_id"), user=request.user)
        return Response(_detail(request, found.pk))


# --- personal lists ---------------------------------------------------------------------------


class _ListView(DeclaredAPIView):
    module = "tasks"
    feature = "tasks.personal-lists"
    access = RequiresPermission(CREATE)


def _list_body(row: TaskList, count: int) -> dict[str, Any]:
    return {"id": row.pk, "name": row.name, "position": row.position, "count": count}


class ListsView(_ListView):
    @extend_schema(
        operation_id="taskListsList",
        summary="My personal lists",
        responses={200: _List.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        return Response(
            plain([_list_body(r, getattr(r, "count", 0)) for r in selectors.lists_of(request.user)])
        )

    @extend_schema(
        operation_id="taskListsCreate",
        summary="Create a personal list",
        request=_ListWrite,
        responses={201: _List, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        made = services.create_list(body(request), user=request.user)
        return Response(plain(_list_body(made, 0)), status=201)

    @extend_schema(
        operation_id="taskListsOrder",
        summary="Put my lists in order",
        request=_Ids,
        responses={200: _List.__class__(many=True), 400: error_response("VALIDATION_ERROR")},
    )
    def put(self, request: Request) -> Response:
        services.reorder_lists(body(request).get("list_ids"), user=request.user)
        return Response(
            plain([_list_body(r, getattr(r, "count", 0)) for r in selectors.lists_of(request.user)])
        )


class ListDetailView(_ListView):
    @extend_schema(
        operation_id="taskListsRename",
        summary="Rename a personal list",
        request=_ListWrite,
        responses={200: _List, 404: error_response("NOT_FOUND")},
    )
    def patch(self, request: Request, list_id: str) -> Response:
        row = services.rename_list(list_id, body(request), user=request.user)
        return Response(plain(_list_body(row, selectors.visible_count(row, request.user))))

    @extend_schema(
        operation_id="taskListsDelete",
        summary="Delete a personal list (its tasks stay)",
        responses={204: None, 404: error_response("NOT_FOUND")},
    )
    def delete(self, request: Request, list_id: str) -> Response:
        services.delete_list(list_id, user=request.user)
        return Response(status=204)


class ListItemsView(_ListView):
    @extend_schema(
        operation_id="taskListsAddTask",
        summary="Add a task I may see to a list",
        request=_Ids,
        responses={200: _List, 404: error_response("NOT_FOUND")},
    )
    def post(self, request: Request, list_id: str) -> Response:
        services.add_to_list(list_id, body(request).get("task_id"), user=request.user)
        row = TaskList.objects.get(pk=list_id)
        return Response(plain(_list_body(row, selectors.visible_count(row, request.user))))

    @extend_schema(
        operation_id="taskListsOrderTasks",
        summary="Put the tasks of a list in order",
        request=_Ids,
        responses={204: None, 400: error_response("VALIDATION_ERROR")},
    )
    def put(self, request: Request, list_id: str) -> Response:
        services.reorder_items(list_id, body(request).get("task_ids"), user=request.user)
        return Response(status=204)


class ListItemView(_ListView):
    @extend_schema(
        operation_id="taskListsRemoveTask",
        summary="Take a task out of a list",
        responses={204: None, 404: error_response("NOT_FOUND")},
    )
    def delete(self, request: Request, list_id: str, task_id: str) -> Response:
        services.remove_from_list(list_id, task_id, user=request.user)
        return Response(status=204)


# --- reports ----------------------------------------------------------------------------------

_REPORT_PARAMS = params(
    ("group", str, "status (default), assignee, department or priority"),
    ("department", str, "Department ID"),
)


def _report(request: Request) -> dict[str, Any]:
    found = query(request, {"group", "department"})
    group = choice_param(found, "group", reports.GROUPS, "status")
    reach = scope(request, REPORT_VIEW)
    queryset = selectors.tasks()
    if not reach.all:
        queryset = queryset.filter(access.reach_q(reach))
    department = uuid_param(found, "department")
    if department is not None:
        queryset = queryset.filter(assignee__department_id=department)
    return reports.summary(queryset, services.today(), group)


class _ReportView(DeclaredAPIView):
    module = "tasks"
    feature = "tasks.reports"
    access = RequiresPermission(REPORT_VIEW)


class ReportSummaryView(_ReportView):
    @extend_schema(
        operation_id="tasksReportSummary",
        summary="Tasks by status, assignee, department or priority",
        parameters=_REPORT_PARAMS,
        responses={200: _Report, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        return Response(plain(_report(request)))


class ReportExportView(_ReportView):
    @extend_schema(
        operation_id="tasksReportExport",
        summary="The same report as a CSV file",
        parameters=_REPORT_PARAMS,
        responses={(200, "text/csv"): OpenApiTypes.STR, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> HttpResponse:
        report = _report(request)
        response = HttpResponse(reports.to_csv(report), content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = 'attachment; filename="tasks-report.csv"'
        response["X-Content-Type-Options"] = "nosniff"
        return response
