"""HTTP API for forms.

Managers (``forms.form.manage``) work on form definitions. People fill in the forms open to them
(``forms.submission.create`` and the form's audience) and see their own submissions. Holders of
``forms.submission.view`` read submissions of people in their scope; anything else is "not found".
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
from orgflow.common.errors import NotFound
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import active_role_choices, in_scope_or_404, scope
from orgflow.modules.forms import services
from orgflow.modules.forms.models import Form, Submission
from orgflow.modules.modules.interface import DeclaredAPIView, RequiresPermission

MANAGE = "forms.form.manage"
CREATE = "forms.submission.create"
VIEW = "forms.submission.view"
STATUSES = [c for c, _ in Submission.Status.choices]

_Form = inline_serializer(
    "Form",
    {
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "description": serializers.CharField(),
        "audience": serializers.CharField(),
        "audience_ids": serializers.ListField(child=serializers.CharField()),
        "is_active": serializers.BooleanField(),
        "accepts_submissions": serializers.BooleanField(),
        "requires_approval": serializers.BooleanField(),
        "fields": serializers.ListField(child=serializers.DictField()),
        "submission_count": serializers.IntegerField(required=False),
    },
)
_FormWrite = inline_serializer(
    "FormWrite",
    {
        "name": serializers.CharField(required=False),
        "description": serializers.CharField(required=False),
        "audience": serializers.CharField(required=False),
        "audience_ids": serializers.ListField(child=serializers.CharField(), required=False),
        "is_active": serializers.BooleanField(required=False),
        "accepts_submissions": serializers.BooleanField(required=False),
        "requires_approval": serializers.BooleanField(required=False),
        "fields": serializers.ListField(child=serializers.DictField(), required=False),
    },
)
_OpenForm = inline_serializer(
    "OpenForm",
    {
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "description": serializers.CharField(),
        "requires_approval": serializers.BooleanField(),
        "fields": serializers.ListField(child=serializers.DictField()),
    },
)
_Submission = inline_serializer(
    "FormSubmission",
    {
        "id": serializers.UUIDField(),
        "form": serializers.DictField(),
        "submitter": serializers.DictField(),
        "department": serializers.DictField(allow_null=True),
        "branch": serializers.DictField(allow_null=True),
        "status": serializers.CharField(),
        "approval_request_id": serializers.UUIDField(allow_null=True),
        "created_at": serializers.DateTimeField(),
        "can_cancel": serializers.BooleanField(),
        "answers": serializers.ListField(child=serializers.DictField(), required=False),
        "attachments": serializers.ListField(child=serializers.DictField(), required=False),
    },
)
_SubmitWrite = inline_serializer("FormSubmitWrite", {"values": serializers.DictField()})


class _Manage(DeclaredAPIView):
    module = "forms"
    feature = "forms.forms"
    access = RequiresPermission(MANAGE)


class _Fill(DeclaredAPIView):
    module = "forms"
    feature = "forms.submissions"
    access = RequiresPermission(CREATE)


class _Read(DeclaredAPIView):
    module = "forms"
    feature = "forms.submissions"
    access = RequiresPermission(VIEW)


def form_body(f: Form, *, count: int | None = None) -> dict[str, Any]:
    data: dict[str, Any] = {name: getattr(f, name) for name in ("id", *services.FORM_FIELDS)}
    if count is not None:
        data["submission_count"] = count
    return data


def _open_body(f: Form) -> dict[str, Any]:
    fields = [d for d in f.fields if not d.get("retired")]
    return {
        "id": f.pk,
        "name": f.name,
        "description": f.description,
        "requires_approval": f.requires_approval,
        "fields": fields,
    }


# --- managers ---------------------------------------------------------------------------------


class FormsView(_Manage):
    @extend_schema(
        operation_id="formsList",
        summary="All forms (managers)",
        responses={200: _Form.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        from django.db.models import Count

        rows = Form.objects.annotate(count=Count("submissions"))
        return Response(plain([form_body(f, count=f.count) for f in rows]))

    @extend_schema(
        operation_id="formsCreate",
        summary="Create a form",
        request=_FormWrite,
        responses={
            201: _Form,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        made = services.create_form(body(request), user=request.user)
        return Response(plain(form_body(made, count=0)), status=201)


class AccessLevelsView(_Manage):
    @extend_schema(
        operation_id="formsAccessLevels",
        summary="Access levels a form audience may name (managers)",
        responses={
            200: inline_serializer(
                "FormAccessLevel", {"id": serializers.UUIDField(), "name": serializers.CharField()}
            ).__class__(many=True)
        },
    )
    def get(self, request: Request) -> Response:
        return Response(active_role_choices())


class FormDetailView(_Manage):
    @staticmethod
    def _found(form_id: str) -> Form:
        found = services.get_form(form_id)
        if found is None:
            raise NotFound("Form not found.")
        return found

    @extend_schema(
        operation_id="formsGet",
        summary="One form (managers)",
        responses={200: _Form, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, form_id: str) -> Response:
        found = self._found(form_id)
        return Response(plain(form_body(found, count=found.submissions.count())))

    @extend_schema(
        operation_id="formsUpdate",
        summary="Change a form (a field with answers keeps its type; choices are retired)",
        request=_FormWrite,
        responses={
            200: _Form,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, form_id: str) -> Response:
        found = self._found(form_id)
        updated = services.update_form(found.pk, body(request), user=request.user)
        return Response(plain(form_body(updated, count=updated.submissions.count())))

    @extend_schema(
        operation_id="formsDelete",
        summary="Delete a form without submissions",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("DEPENDENCY_VIOLATION"),
        },
    )
    def delete(self, request: Request, form_id: str) -> Response:
        found = self._found(form_id)
        services.delete_form(found.pk, user=request.user)
        return Response(status=204)


# --- filling ----------------------------------------------------------------------------------


class OpenFormsView(_Fill):
    @extend_schema(
        operation_id="formsOpenList",
        summary="Forms I may fill in",
        responses={200: _OpenForm.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        return Response(plain([_open_body(f) for f in services.open_forms(request.user)]))


def _open_or_404(request: Request, form_id: str) -> Form:
    found = services.get_form(form_id)
    in_scope_or_404(
        found is not None
        and found.is_active
        and found.accepts_submissions
        and services.in_audience(request.user, found),
        "Form not found.",
    )
    if found is None:
        raise NotFound("Not found.")
    return found


class OpenFormView(_Fill):
    @extend_schema(
        operation_id="formsOpenGet",
        summary="One form I may fill in",
        responses={200: _OpenForm, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, form_id: str) -> Response:
        return Response(plain(_open_body(_open_or_404(request, form_id))))

    @extend_schema(
        operation_id="formsSubmit",
        summary="Fill in a form",
        request=_SubmitWrite,
        responses={
            201: _Submission,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, form_id: str) -> Response:
        found = _open_or_404(request, form_id)
        made = services.submit(found.pk, body(request), user=request.user)
        return Response(_detail(made.pk, request, own=True), status=201)


# --- submissions ------------------------------------------------------------------------------


def _detail(submission_id: Any, request: Request, *, own: bool) -> dict[str, Any]:
    row = services.get_submission(submission_id)
    if row is None:
        raise NotFound("Not found.")
    data = submission_body(row, own=own)
    data["answers"] = services.answer_rows(row)
    data["attachments"] = services.attachments(row.pk)
    out: dict[str, Any] = plain(data)
    return out


def submission_body(row: Submission, *, own: bool) -> dict[str, Any]:
    employee = row.employee
    return {
        "id": row.pk,
        "form": {"id": row.form_id, "name": row.form.name},
        "submitter": {
            "id": row.submitter_id,
            "name": employee.full_name if employee else row.submitter.email,
            "employee_code": employee.employee_code if employee else "",
        },
        "department": (
            {"id": row.department_id, "name": row.department.name} if row.department else None
        ),
        "branch": ({"id": row.branch_id, "name": row.branch.name} if row.branch else None),
        "status": row.status,
        "approval_request_id": row.approval_request_id,
        "created_at": row.created_at,
        "can_cancel": own and row.status == "submitted" and row.approval_request_id is not None,
    }


def _submission_page(request: Request, view: Any, queryset: Any, *, own: bool) -> Response:
    return page(
        request,
        view,
        queryset,
        lambda row: plain(submission_body(row, own=own)),
    )


def _base() -> Any:
    return Submission.objects.select_related(
        "form", "employee", "department", "branch", "submitter"
    )


class MySubmissionsView(_Fill):
    @extend_schema(
        operation_id="formsMySubmissions",
        summary="My submissions",
        parameters=PAGE_DOC + params(("form", str, "Form ID"), ("status", str, "A status")),
        responses={200: paged("FormSubmissionPage", _Submission)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"form", "status"})
        queryset = _base().filter(submitter=request.user)
        form = uuid_param(found, "form")
        if form is not None:
            queryset = queryset.filter(form_id=form)
        if found.get("status"):
            queryset = queryset.filter(status=choice_param(found, "status", STATUSES, ""))
        return _submission_page(request, self, queryset, own=True)


def _own_or_404(request: Request, submission_id: str) -> Submission:
    found = services.get_submission(submission_id)
    in_scope_or_404(found is not None and found.submitter_id == request.user.pk, "Not found.")
    if found is None:
        raise NotFound("Not found.")
    return found


class MySubmissionView(_Fill):
    @extend_schema(
        operation_id="formsMySubmissionGet",
        summary="One of my submissions",
        responses={200: _Submission, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, submission_id: str) -> Response:
        found = _own_or_404(request, submission_id)
        return Response(_detail(found.pk, request, own=True))


class MySubmissionCancelView(_Fill):
    @extend_schema(
        operation_id="formsMySubmissionCancel",
        summary="Withdraw a submission that waits for approval",
        request=None,
        responses={
            200: _Submission,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, submission_id: str) -> Response:
        found = _own_or_404(request, submission_id)
        services.cancel(found.pk, user=request.user)
        return Response(_detail(found.pk, request, own=True))


class SubmissionsView(_Read):
    @extend_schema(
        operation_id="formsSubmissionsList",
        summary="Submissions of the people I may see",
        parameters=PAGE_DOC
        + params(
            ("form", str, "Form ID"),
            ("status", str, "A status"),
            ("department", str, "Department ID"),
            ("branch", str, "Branch ID"),
        ),
        responses={200: paged("FormSubmissionScopedPage", _Submission)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"form", "status", "department", "branch"})
        return _submission_page(request, self, _filtered(request, found), own=False)


def _filtered(request: Request, found: Mapping[str, str]) -> Any:
    reach = scope(request, VIEW)
    queryset = _base()
    if not reach.all:
        queryset = queryset.filter(reach.employee_q("employee__"))
    for name, lookup in (
        ("form", "form_id"),
        ("department", "department_id"),
        ("branch", "branch_id"),
    ):
        value = uuid_param(found, name)
        if value is not None:
            queryset = queryset.filter(**{lookup: value})
    if found.get("status"):
        queryset = queryset.filter(status=choice_param(found, "status", STATUSES, ""))
    return queryset


class SubmissionView(_Read):
    @extend_schema(
        operation_id="formsSubmissionGet",
        summary="One submission of someone I may see",
        responses={200: _Submission, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, submission_id: str) -> Response:
        found = services.get_submission(submission_id)
        in_scope_or_404(
            found is not None
            and found.employee is not None
            and scope(request, VIEW).contains_employee(found.employee),
            "Submission not found.",
        )
        if found is None:
            raise NotFound("Not found.")
        return Response(_detail(found.pk, request, own=False))


class SubmissionsExportView(_Read):
    @extend_schema(
        operation_id="formsSubmissionsExport",
        summary="Submissions of one form as a CSV file",
        parameters=params(("form", str, "Form ID"), ("status", str, "A status")),
        responses={(200, "text/csv"): OpenApiTypes.STR, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request) -> HttpResponse:
        found = query(request, {"form", "status"})
        form = services.get_form(uuid_param(found, "form") or "")
        if form is None:
            raise NotFound("Form not found.")
        queryset = _filtered(request, found).order_by("created_at")
        response = HttpResponse(
            services.export_csv(form, queryset, user=request.user),
            content_type="text/csv; charset=utf-8",
        )
        response["Content-Disposition"] = 'attachment; filename="form-submissions.csv"'
        response["X-Content-Type-Options"] = "nosniff"
        return response
