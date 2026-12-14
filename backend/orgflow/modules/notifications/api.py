"""HTTP API for in-app notifications. A user sees only their own, and only those of enabled
modules (BR-98)."""

from typing import Any

from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.api import PAGE_DOC, PAGE_PARAMS, bool_param, page, paged, params, query
from orgflow.common.schema import error_response
from orgflow.modules.modules.interface import AUTHENTICATED, DeclaredAPIView
from orgflow.modules.notifications import services
from orgflow.modules.notifications.models import Notification

_Notification = inline_serializer(
    "Notification",
    {
        "id": serializers.UUIDField(),
        "source_module": serializers.CharField(),
        "kind": serializers.CharField(),
        "subject_type": serializers.CharField(),
        "subject_id": serializers.CharField(),
        "title": serializers.CharField(),
        "body": serializers.CharField(),
        "link": serializers.CharField(),
        "created_at": serializers.DateTimeField(),
        "read_at": serializers.DateTimeField(allow_null=True),
    },
)


def notification_body(n: Notification) -> dict[str, Any]:
    return {
        "id": n.pk,
        "source_module": n.source_module,
        "kind": n.kind,
        "subject_type": n.subject_type,
        "subject_id": n.subject_id,
        "title": n.title,
        "body": n.body,
        "link": n.link,
        "created_at": n.created_at,
        "read_at": n.read_at,
    }


class _View(DeclaredAPIView):
    module = "notifications"
    feature = "notifications.in-app"
    access = AUTHENTICATED


class NotificationListView(_View):
    @extend_schema(
        operation_id="notificationsList",
        summary="My notifications, newest first",
        parameters=PAGE_DOC + params(("unread", bool, "Only unread notifications")),
        responses={200: paged("NotificationPage", _Notification)},
    )
    def get(self, request: Request) -> Response:
        params = query(request, PAGE_PARAMS | {"unread"})
        queryset = services.visible(request.user)
        if bool_param(params, "unread"):
            queryset = queryset.filter(read_at__isnull=True)
        return page(request, self, queryset, notification_body)


class NotificationUnreadCountView(_View):
    @extend_schema(
        operation_id="notificationsUnreadCount",
        summary="Number of unread notifications",
        responses={200: inline_serializer("UnreadCount", {"count": serializers.IntegerField()})},
    )
    def get(self, request: Request) -> Response:
        return Response({"count": services.unread_count(request.user)})


class NotificationReadView(_View):
    @extend_schema(
        operation_id="notificationsRead",
        summary="Mark a notification as read",
        request=None,
        responses={200: _Notification, 404: error_response("NOT_FOUND")},
    )
    def post(self, request: Request, notification_id: str) -> Response:
        return Response(
            notification_body(services.mark_read(request.user, notification_id)), status=200
        )


class NotificationReadAllView(_View):
    @extend_schema(
        operation_id="notificationsReadAll",
        summary="Mark all my notifications as read",
        request=None,
        responses={200: inline_serializer("ReadAll", {"updated": serializers.IntegerField()})},
    )
    def post(self, request: Request) -> Response:
        return Response({"updated": services.mark_all_read(request.user)})
