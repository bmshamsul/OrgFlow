"""``GET /api/v1/health`` (liveness) and ``GET /api/v1/system/info`` (server discovery).

``/system/info`` is public, rate-limited and exposes only the minimal fields of api-standards.md 2.
The organization display name is not included: whether it may be public is open under DR-06.
"""

from django.conf import settings
from drf_spectacular.utils import OpenApiResponse, extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.schema import error_response
from orgflow.common.throttles import ClientAddressScopedThrottle
from orgflow.modules.modules.interface import PUBLIC, SYSTEM, DeclaredAPIView
from orgflow.version import __version__

_HealthSerializer = inline_serializer("Health", {"status": serializers.CharField()})
_SystemInfoSerializer = inline_serializer(
    "SystemInfo",
    {
        "product": serializers.CharField(),
        "server_version": serializers.CharField(),
        "supported_api_versions": serializers.ListField(child=serializers.CharField()),
        "minimum_app_version": serializers.CharField(),
        "auth_methods": serializers.ListField(child=serializers.CharField()),
    },
)

SUPPORTED_API_VERSIONS = ["v1"]


def auth_methods() -> list[str]:
    """Web session and mobile token always; email reset only when SMTP is configured (DR-18)."""
    methods = ["session", "token"]
    if settings.ORGFLOW_EMAIL_CONFIGURED:
        methods.append("password_reset_email")
    return methods


class HealthView(DeclaredAPIView):
    """Liveness: the process is up. Public; module-independent."""

    module = SYSTEM
    access = PUBLIC
    authentication_classes = []

    @extend_schema(
        operation_id="health",
        summary="Liveness check",
        responses={
            200: OpenApiResponse(response=_HealthSerializer, description="Process is up"),
            500: error_response("Internal error"),
        },
    )
    def get(self, request: Request) -> Response:
        return Response({"status": "ok"})


class SystemInfoView(DeclaredAPIView):
    """Server discovery for clients (mobile server-URL validation, compatibility checks).

    Public and rate-limited (`RATE_LIMITED`). Returns only product, versions and authentication
    methods."""

    module = SYSTEM
    access = PUBLIC
    authentication_classes = []
    throttle_classes = [ClientAddressScopedThrottle]
    throttle_scope = "system_info"

    @extend_schema(
        operation_id="systemInfo",
        summary="Server discovery: product, versions and authentication methods",
        responses={
            200: OpenApiResponse(response=_SystemInfoSerializer, description="Server information"),
            429: error_response("Rate limited (RATE_LIMITED)"),
        },
    )
    def get(self, request: Request) -> Response:
        return Response(
            {
                "product": "OrgFlow",
                "server_version": __version__,
                "supported_api_versions": SUPPORTED_API_VERSIONS,
                "minimum_app_version": settings.ORGFLOW_MIN_APP_VERSION,
                "auth_methods": auth_methods(),
            }
        )
