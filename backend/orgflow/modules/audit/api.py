"""Audit log and login history viewers (P1-F.2). Both are newest-first cursor feeds and need the
viewing permission at organization scope (they are on the reviewed organization-only list)."""

import uuid
from typing import Any

from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.api import (
    FEED_DOC,
    FEED_PARAMS,
    choice_param,
    date_param,
    feed,
    feed_of,
    params,
    query,
    uuid_param,
)
from orgflow.modules.accounts.interface import LOGIN_OUTCOMES, LoginEvent, login_events
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules.interface import DeclaredAPIView, RequiresPermission

_AuditEntry = inline_serializer(
    "AuditEntry",
    {
        "id": serializers.UUIDField(),
        "at": serializers.DateTimeField(),
        "actor_type": serializers.CharField(),
        "actor_user_id": serializers.UUIDField(allow_null=True),
        "module": serializers.CharField(),
        "action": serializers.CharField(),
        "entity_type": serializers.CharField(),
        "entity_id": serializers.CharField(),
        "changes": serializers.DictField(),
        "context": serializers.DictField(),
        "severity": serializers.CharField(),
        "request_id": serializers.CharField(allow_null=True),
        "ip": serializers.CharField(allow_null=True),
    },
)
_LoginEvent = inline_serializer(
    "LoginEvent",
    {
        "id": serializers.IntegerField(),
        "at": serializers.DateTimeField(),
        "user_id": serializers.UUIDField(allow_null=True),
        "ip": serializers.CharField(allow_null=True),
        "channel": serializers.CharField(),
        "outcome": serializers.CharField(),
        "reason": serializers.CharField(),
        "user_agent": serializers.CharField(),
    },
)


def audit_body(e: AuditEntry) -> dict[str, Any]:
    return {
        "id": e.pk,
        "at": e.at,
        "actor_type": e.actor_type,
        "actor_user_id": e.actor_user_id,
        "module": e.module,
        "action": e.action,
        "entity_type": e.entity_type,
        "entity_id": e.entity_id,
        "changes": e.changes,
        "context": e.context,
        "severity": e.severity,
        "request_id": e.request_id,
        "ip": e.ip,
    }


def login_event_body(e: LoginEvent) -> dict[str, Any]:
    return {
        "id": e.pk,
        "at": e.at,
        "user_id": e.user_id,
        "ip": e.ip,
        "channel": e.channel,
        "outcome": e.outcome,
        "reason": e.reason,
        "user_agent": e.user_agent,
    }


class AuditEntryListView(DeclaredAPIView):
    module = "audit"
    access = RequiresPermission("audit.log.view")

    @extend_schema(
        operation_id="auditEntriesList",
        summary="Audit log (newest first; sensitive values are masked)",
        parameters=FEED_DOC
        + params(
            ("entity_type", str, "Entity type, for example people.employee"),
            ("entity_id", str, "Entity ID"),
            ("actor", str, "Acting user ID"),
            ("action", str, "Action code"),
            ("module", str, "Module key"),
            ("severity", str, "info or security"),
            ("from", str, "From date (YYYY-MM-DD)"),
            ("to", str, "To date (YYYY-MM-DD)"),
        ),
        responses={200: feed_of("AuditEntryFeed", _AuditEntry)},
    )
    def get(self, request: Request) -> Response:
        params = query(
            request,
            FEED_PARAMS
            | {"entity_type", "entity_id", "actor", "action", "module", "severity", "from", "to"},
        )
        queryset = AuditEntry.objects.all()
        for name, column in (
            ("entity_type", "entity_type"),
            ("entity_id", "entity_id"),
            ("action", "action"),
            ("module", "module"),
        ):
            if params.get(name):
                queryset = queryset.filter(**{column: params[name]})
        actor: uuid.UUID | None = uuid_param(params, "actor")
        if actor:
            queryset = queryset.filter(actor_user_id=actor)
        if params.get("severity"):
            queryset = queryset.filter(
                severity=choice_param(params, "severity", ("info", "security"), "info")
            )
        start, end = date_param(params, "from"), date_param(params, "to")
        if start:
            queryset = queryset.filter(at__date__gte=start)
        if end:
            queryset = queryset.filter(at__date__lte=end)
        return feed(request, self, queryset, audit_body, ordering="-at")


class LoginEventListView(DeclaredAPIView):
    module = "audit"
    access = RequiresPermission("audit.login_history.view")

    @extend_schema(
        operation_id="loginEventsList",
        summary="Login history (newest first)",
        parameters=FEED_DOC
        + params(
            ("user", str, "User ID"),
            ("outcome", str, "success, failure, throttled, logout or password_reset"),
            ("from", str, "From date (YYYY-MM-DD)"),
            ("to", str, "To date (YYYY-MM-DD)"),
        ),
        responses={200: feed_of("LoginEventFeed", _LoginEvent)},
    )
    def get(self, request: Request) -> Response:
        params = query(request, FEED_PARAMS | {"user", "outcome", "from", "to"})
        queryset = login_events()
        user = uuid_param(params, "user")
        if user:
            queryset = queryset.filter(user_id=user)
        if params.get("outcome"):
            queryset = queryset.filter(outcome=choice_param(params, "outcome", LOGIN_OUTCOMES, ""))
        start, end = date_param(params, "from"), date_param(params, "to")
        if start:
            queryset = queryset.filter(at__date__gte=start)
        if end:
            queryset = queryset.filter(at__date__lte=end)
        return feed(request, self, queryset, login_event_body, ordering="-id")
