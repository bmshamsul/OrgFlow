"""Liveness endpoint for the P1-A skeleton. Public by explicit declaration.

P1-B replaces this with the documented health/system-info endpoints and the
route-declaration framework.
"""

from typing import Any

from drf_spectacular.utils import OpenApiResponse, extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.permissions import AllowAny
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

_HealthSerializer = inline_serializer("Health", {"status": serializers.CharField()})


class HealthView(APIView):
    authentication_classes: list[Any] = []
    permission_classes = [AllowAny]

    @extend_schema(
        operation_id="health",
        summary="Liveness check",
        responses={200: OpenApiResponse(response=_HealthSerializer, description="Process is up")},
    )
    def get(self, request: Request) -> Response:
        return Response({"status": "ok"})
