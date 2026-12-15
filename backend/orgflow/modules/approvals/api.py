"""HTTP API for approvals: the inbox, a request, decisions, comments, history and workflow
configuration.

Being an approver is not a permission: the engine shows a person only the requests they made or
were asked to decide, plus the open requests of people below them in the reporting line (the
``team`` inbox, PO decision 2026-12-14) and, through the subject's own rules, the ones they may
view. Workflow
configuration needs ``approvals.workflow.manage`` and an enabled consuming module.
"""

from typing import Any, ClassVar

from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.api import PAGE_DOC, PAGE_PARAMS, body, choice_param, page, paged, params, query
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import user_labels
from orgflow.modules.approvals import services
from orgflow.modules.approvals.models import ApprovalRequest, ApprovalStep
from orgflow.modules.audit.interface import Actor
from orgflow.modules.modules.interface import (
    AUTHENTICATED,
    AccessDeclaration,
    DeclaredAPIView,
    RequiresPermission,
)

MANAGE = services.MANAGE

_InboxScopes = ("assigned", "team")
_Summary = inline_serializer(
    "ApprovalRequestSummary",
    {
        "id": serializers.UUIDField(),
        "subject_module": serializers.CharField(),
        "subject_type": serializers.CharField(),
        "title": serializers.CharField(),
        "summary": serializers.CharField(),
        "status": serializers.CharField(),
        "current_level": serializers.IntegerField(),
        "created_at": serializers.DateTimeField(),
        "decided_at": serializers.DateTimeField(allow_null=True),
        "requested_by": serializers.DictField(required=False),
        "requester": serializers.DictField(required=False, allow_null=True),
        "is_notice": serializers.BooleanField(),
    },
)
_Detail = inline_serializer(
    "ApprovalRequestDetail",
    {
        "id": serializers.UUIDField(),
        "subject_module": serializers.CharField(),
        "subject_type": serializers.CharField(),
        "subject_id": serializers.CharField(),
        "title": serializers.CharField(),
        "summary": serializers.CharField(),
        "status": serializers.CharField(),
        "current_level": serializers.IntegerField(),
        "levels": serializers.ListField(child=serializers.DictField()),
        "requested_by": serializers.DictField(),
        "created_at": serializers.DateTimeField(),
        "decided_at": serializers.DateTimeField(allow_null=True),
        "resubmission_of": serializers.UUIDField(allow_null=True),
        "is_requester": serializers.BooleanField(),
        "is_notice": serializers.BooleanField(),
        "requester": serializers.DictField(allow_null=True),
        "can_decide": serializers.BooleanField(),
        "decide_as": serializers.CharField(allow_null=True),
        "can_cancel": serializers.BooleanField(),
        "steps": serializers.ListField(child=serializers.DictField()),
        "comments": serializers.ListField(child=serializers.DictField()),
        "subject": serializers.DictField(),
    },
)
_Comment = inline_serializer(
    "ApprovalDecision",
    {
        "comment": serializers.CharField(required=False),
        "level": serializers.IntegerField(
            required=False,
            help_text="The level the person was shown. A decision on another level is refused "
            "with 409 (someone decided first). Required when deciding as a superior.",
        ),
    },
)
_NewComment = inline_serializer("ApprovalCommentWrite", {"body": serializers.CharField()})
_Level = inline_serializer(
    "ApprovalLevelWrite",
    {
        "approver_rule": serializers.ChoiceField(choices=services.RULES),
        "rule_param": serializers.CharField(required=False),
        "name": serializers.CharField(required=False),
        "when_unavailable": serializers.ChoiceField(
            choices=services.WHEN_UNAVAILABLE,
            required=False,
            help_text="pass_up (default): when the approver is on leave or has no account the "
            "level goes to the next available person up their reporting line; wait: an approver "
            "on leave keeps the level.",
        ),
    },
)
_Workflow = inline_serializer(
    "ApprovalWorkflow",
    {
        "id": serializers.UUIDField(allow_null=True),
        "key": serializers.CharField(),
        "subject_type": serializers.CharField(),
        "subject_module": serializers.CharField(),
        "name": serializers.CharField(),
        "is_active": serializers.BooleanField(),
        "levels": serializers.ListField(child=serializers.DictField()),
        "notice_only_role_ids": serializers.ListField(child=serializers.UUIDField()),
        "notice_only_roles": serializers.ListField(child=serializers.DictField()),
        "is_default": serializers.BooleanField(),
        "updated_at": serializers.DateTimeField(allow_null=True),
    },
)
_WorkflowWrite = inline_serializer(
    "ApprovalWorkflowWrite",
    {
        "name": serializers.CharField(required=False),
        "is_active": serializers.BooleanField(required=False),
        "levels": _Level.__class__(many=True),
        "notice_only_role_ids": serializers.ListField(
            child=serializers.UUIDField(), required=False
        ),
    },
)


class _View(DeclaredAPIView):
    module = "approvals"
    access: ClassVar[AccessDeclaration] = AUTHENTICATED


_InboxPage = inline_serializer(
    "ApprovalInboxPage",
    {
        "count": serializers.IntegerField(),
        "page": serializers.IntegerField(),
        "page_size": serializers.IntegerField(),
        "results": _Summary.__class__(many=True),
        "team_count": serializers.IntegerField(),
    },
)


class InboxView(_View):
    @extend_schema(
        operation_id="approvalsInbox",
        summary="Requests waiting for my decision, or open requests of my team",
        description=(
            "`scope=assigned` (default): requests waiting for my decision. `scope=team`: open "
            "requests of people below me in the reporting line that are not waiting for me; I may "
            "decide them as their superior. `team_count` is always the size of the team list."
        ),
        parameters=PAGE_DOC + params(("scope", str, "assigned (default) or team")),
        responses={200: _InboxPage},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"scope"})
        scope = choice_param(found, "scope", list(_InboxScopes), "assigned")
        if scope == "team":
            return self._team(request)

        def prepare(rows: list[ApprovalStep]) -> None:
            labels = user_labels({s.request.requested_by_id for s in rows})
            for s in rows:
                s.requester_name = labels.get(s.request.requested_by_id, "")  # type: ignore[attr-defined]

        def serialize(step: ApprovalStep) -> dict[str, Any]:
            data = services.request_summary(step.request)
            data["requested_by"] = {
                "id": step.request.requested_by_id,
                "name": step.requester_name,  # type: ignore[attr-defined]
            }
            employee = step.request.requester
            data["requester"] = (
                {"id": employee.pk, "name": employee.full_name} if employee is not None else None
            )
            return data

        response = page(request, self, services.inbox(request.user), serialize, prepare)
        response.data["team_count"] = services.team_count(request.user)
        return response

    def _team(self, request: Request) -> Response:
        def prepare(rows: list[ApprovalRequest]) -> None:
            labels = user_labels({r.requested_by_id for r in rows})
            for r in rows:
                r.requester_name = labels.get(r.requested_by_id, "")  # type: ignore[attr-defined]

        def serialize(r: ApprovalRequest) -> dict[str, Any]:
            data = services.request_summary(r)
            data["requested_by"] = {"id": r.requested_by_id, "name": r.requester_name}  # type: ignore[attr-defined]
            data["requester"] = (
                {"id": r.requester_id, "name": r.requester.full_name}
                if r.requester is not None
                else None
            )
            return data

        response = page(request, self, services.team_inbox(request.user), serialize, prepare)
        response.data["team_count"] = response.data["count"]
        return response


class HistoryView(_View):
    @extend_schema(
        operation_id="approvalsHistory",
        summary="Requests I submitted or decided",
        parameters=PAGE_DOC
        + params(("status", str, "pending, approved, rejected, cancelled or blocked")),
        responses={200: paged("ApprovalHistoryPage", _Summary)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"status"})
        status = (
            choice_param(found, "status", [c for c, _ in ApprovalRequest.Status.choices], "")
            if found.get("status")
            else ""
        )

        def prepare(rows: list[ApprovalRequest]) -> None:
            labels = user_labels({r.requested_by_id for r in rows})
            for r in rows:
                r.requester_name = labels.get(r.requested_by_id, "")  # type: ignore[attr-defined]

        def serialize(r: ApprovalRequest) -> dict[str, Any]:
            data = services.request_summary(r)
            data["requested_by"] = {"id": r.requested_by_id, "name": r.requester_name}  # type: ignore[attr-defined]
            return data

        return page(request, self, services.history(request.user, status), serialize, prepare)


class RequestDetailView(_View):
    @extend_schema(
        operation_id="approvalsGet",
        summary="One approval request",
        responses={200: _Detail, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, request_id: str) -> Response:
        found = services.request_for(request.user, request_id)
        return Response(services.detail(found, request.user))


class _DecisionView(_View):
    decision = ""

    def post(self, request: Request, request_id: str) -> Response:
        data = body(request) if request.data else {}
        found = services.decide(
            request_id, request.user, self.decision, data.get("comment", ""), data.get("level")
        )
        return Response(services.detail(found, request.user))


class ApproveView(_DecisionView):
    decision = "approved"

    @extend_schema(
        operation_id="approvalsApprove",
        summary="Approve the request at my level",
        request=_Comment,
        responses={
            200: _Detail,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, request_id: str) -> Response:
        return super().post(request, request_id)


class RejectView(_DecisionView):
    decision = "rejected"

    @extend_schema(
        operation_id="approvalsReject",
        summary="Reject the request (a comment is required)",
        request=_Comment,
        responses={
            200: _Detail,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, request_id: str) -> Response:
        return super().post(request, request_id)


class CancelView(_View):
    @extend_schema(
        operation_id="approvalsCancel",
        summary="Withdraw my open request",
        request=None,
        responses={
            200: _Detail,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, request_id: str) -> Response:
        found = services.cancel_request(request_id, request.user)
        return Response(services.detail(found, request.user))


class CommentView(_View):
    @extend_schema(
        operation_id="approvalsComment",
        summary="Add a comment to a request",
        request=_NewComment,
        responses={
            200: _Detail,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
        },
    )
    def post(self, request: Request, request_id: str) -> Response:
        services.add_comment(request_id, request.user, body(request).get("body", ""))
        return Response(
            services.detail(services.request_for(request.user, request_id), request.user)
        )


class WorkflowListView(_View):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="approvalWorkflowsList",
        summary="Approval workflows of the enabled modules",
        responses={200: _Workflow.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        return Response(services.workflows_visible())


class WorkflowDetailView(_View):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="approvalWorkflowsGet",
        summary="One approval workflow (the default until it is saved)",
        responses={
            200: _Workflow,
            403: error_response("MODULE_DISABLED"),
            404: error_response("NOT_FOUND"),
        },
    )
    def get(self, request: Request, key: str) -> Response:
        subject_type = _subject_type(key)
        services.consume_subject(subject_type)
        return Response(services.workflow_body(subject_type))

    @extend_schema(
        operation_id="approvalWorkflowsPut",
        summary="Replace an approval workflow",
        request=_WorkflowWrite,
        responses={
            200: _Workflow,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("MODULE_DISABLED"),
        },
    )
    def put(self, request: Request, key: str) -> Response:
        subject_type = _subject_type(key)
        return Response(
            services.put_workflow(subject_type, body(request), actor=Actor(user_id=request.user.pk))
        )


def _subject_type(key: str) -> str:
    from orgflow.common.errors import NotFound
    from orgflow.modules.approvals.handlers import handler_for

    if handler_for(key) is None:
        raise NotFound("Workflow not found.")
    return key
