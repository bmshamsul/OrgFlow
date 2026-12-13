"""OpenAPI components for the shared error shape."""

from drf_spectacular.utils import OpenApiResponse, inline_serializer
from rest_framework import serializers

ErrorDetailSerializer = inline_serializer(
    "ErrorDetail",
    {
        "field": serializers.CharField(allow_null=True),
        "code": serializers.CharField(),
        "message": serializers.CharField(),
    },
)
ErrorBodySerializer = inline_serializer(
    "ErrorBody",
    {
        "code": serializers.CharField(),
        "message": serializers.CharField(),
        "details": ErrorDetailSerializer.__class__(many=True),
        "request_id": serializers.CharField(allow_null=True),
    },
)
ErrorResponseSerializer = inline_serializer("ErrorResponse", {"error": ErrorBodySerializer})


def error_response(description: str) -> OpenApiResponse:
    return OpenApiResponse(response=ErrorResponseSerializer, description=description)
