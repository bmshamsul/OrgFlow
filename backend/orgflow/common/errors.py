"""Domain exceptions and the single API error shape (api-standards.md 9).

Every non-2xx API response has the form
``{"error": {"code", "message", "details", "request_id"}}``. Codes are a stable contract; messages
are for people. Unexpected exceptions become ``500 INTERNAL_ERROR`` with the request ID only.
"""

import logging
from collections.abc import Mapping, Sequence
from typing import Any

from django.core.exceptions import PermissionDenied as DjangoPermissionDenied
from django.http import Http404, HttpRequest, JsonResponse
from rest_framework import exceptions as drf
from rest_framework.response import Response

from orgflow.common.request_context import current_request_id

logger = logging.getLogger("orgflow.errors")


class DomainError(Exception):
    """Base for errors raised by services; the handler maps them to the API error shape."""

    status_code = 400
    code = "ERROR"
    default_message = "The request could not be completed."

    def __init__(self, message: str | None = None, details: Sequence[Mapping[str, Any]] = ()):
        self.message = message or self.default_message
        self.details = [dict(d) for d in details]
        super().__init__(self.message)


class ValidationFailed(DomainError):
    status_code = 400
    code = "VALIDATION_ERROR"
    default_message = "One or more fields are invalid."


class NotFound(DomainError):
    status_code = 404
    code = "NOT_FOUND"
    default_message = "Not found."


class PermissionDenied(DomainError):
    status_code = 403
    code = "PERMISSION_DENIED"
    default_message = "You do not have permission to perform this action."


class InvalidFilter(DomainError):
    status_code = 400
    code = "INVALID_FILTER"
    default_message = "Unknown or invalid query parameter."


class Conflict(DomainError):
    status_code = 409
    code = "CONFLICT"
    default_message = "The request conflicts with the current state."


class PayloadTooLarge(DomainError):
    status_code = 413
    code = "FILE_TOO_LARGE"
    default_message = "The file is larger than the allowed size."


class NotPreviewable(DomainError):
    status_code = 415
    code = "NOT_PREVIEWABLE"
    default_message = "This type of file cannot be shown in the application."


class UploadLimitReached(DomainError):
    status_code = 429
    code = "UPLOAD_LIMIT_REACHED"
    default_message = "Too many files are waiting to be attached. Try again later."


class StateInvalid(DomainError):
    status_code = 409
    code = "STATE_INVALID"
    default_message = "The record is not in a state that allows this action."


class DependencyViolation(DomainError):
    status_code = 409
    code = "DEPENDENCY_VIOLATION"
    default_message = "Other records depend on this record."


class AuthenticationError(drf.AuthenticationFailed):
    """401 with a specific code: ``NOT_AUTHENTICATED``, ``TOKEN_EXPIRED``, ``SESSION_REVOKED`` or
    ``INVALID_CREDENTIALS``."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.orgflow_code = code
        self.orgflow_message = message


class PasswordChangeRequired(DomainError):
    status_code = 403
    code = "PASSWORD_CHANGE_REQUIRED"
    default_message = "Change your password to continue."


class TwoStepSetupRequired(DomainError):
    status_code = 403
    code = "TWO_STEP_SETUP_REQUIRED"
    default_message = "Set up two-step sign-in to continue."


class ModuleDisabled(DomainError):
    status_code = 403
    code = "MODULE_DISABLED"
    default_message = "This module is not enabled for the organization."


class FeatureDisabled(DomainError):
    status_code = 403
    code = "FEATURE_DISABLED"
    default_message = "This feature is not enabled for the organization."


def error_body(
    code: str, message: str, details: Sequence[Mapping[str, Any]] = ()
) -> dict[str, Any]:
    return {
        "error": {
            "code": code,
            "message": message,
            "details": [dict(d) for d in details],
            "request_id": current_request_id(),
        }
    }


def _validation_details(data: Any, prefix: str = "") -> list[dict[str, Any]]:
    details: list[dict[str, Any]] = []
    if isinstance(data, Mapping):
        for key, value in data.items():
            name = str(key)
            field = None if name == "non_field_errors" else (f"{prefix}.{name}" if prefix else name)
            details.extend(_validation_details(value, field or prefix))
    elif isinstance(data, list):
        for index, item in enumerate(data):
            if isinstance(item, (Mapping, list)):
                details.extend(
                    _validation_details(item, f"{prefix}.{index}" if prefix else str(index))
                )
            else:
                details.extend(_validation_details(item, prefix))
    else:
        code = getattr(data, "code", "invalid") or "invalid"
        details.append({"field": prefix or None, "code": str(code).upper(), "message": str(data)})
    return details


_DRF_CODES: tuple[tuple[type[Exception], int, str, str], ...] = (
    (drf.NotAuthenticated, 401, "NOT_AUTHENTICATED", "Authentication is required."),
    (drf.AuthenticationFailed, 401, "NOT_AUTHENTICATED", "Authentication is required."),
    (drf.PermissionDenied, 403, "PERMISSION_DENIED", PermissionDenied.default_message),
    (DjangoPermissionDenied, 403, "PERMISSION_DENIED", PermissionDenied.default_message),
    (drf.NotFound, 404, "NOT_FOUND", NotFound.default_message),
    (Http404, 404, "NOT_FOUND", NotFound.default_message),
    (drf.MethodNotAllowed, 405, "METHOD_NOT_ALLOWED", "This method is not allowed here."),
    (drf.NotAcceptable, 406, "NOT_ACCEPTABLE", "The requested response format is not available."),
    (drf.UnsupportedMediaType, 415, "UNSUPPORTED_MEDIA_TYPE", "Unsupported media type."),
    (drf.ParseError, 400, "MALFORMED_REQUEST", "The request body could not be parsed."),
)


def exception_handler(exc: Exception, context: Mapping[str, Any]) -> Response:
    """DRF ``EXCEPTION_HANDLER``: map every exception to the error shape."""
    if isinstance(exc, DomainError):
        return Response(error_body(exc.code, exc.message, exc.details), status=exc.status_code)
    if isinstance(exc, AuthenticationError):
        return Response(error_body(exc.orgflow_code, exc.orgflow_message), status=401)
    if isinstance(exc, drf.ValidationError):
        body = error_body(
            "VALIDATION_ERROR", ValidationFailed.default_message, _validation_details(exc.detail)
        )
        return Response(body, status=400)
    if isinstance(exc, drf.PermissionDenied) and "CSRF" in str(exc.detail):
        return Response(error_body("CSRF_FAILED", "CSRF verification failed."), status=403)
    if isinstance(exc, drf.Throttled):
        wait = getattr(exc, "wait", None)
        headers = {"Retry-After": str(int(wait))} if wait is not None else {}
        return Response(
            error_body("RATE_LIMITED", "Too many requests. Try again later."),
            status=429,
            headers=headers,
        )
    for exc_type, status, code, message in _DRF_CODES:
        if isinstance(exc, exc_type):
            return Response(error_body(code, message), status=status)
    if isinstance(exc, drf.APIException):
        code = str(exc.default_code).upper()
        return Response(
            error_body(code, "The request could not be completed."), status=exc.status_code
        )
    logger.exception("unhandled exception in API view")
    return Response(error_body("INTERNAL_ERROR", "An internal error occurred."), status=500)


def _json_error(status: int, code: str, message: str) -> JsonResponse:
    response = JsonResponse(error_body(code, message), status=status)
    return response


def csrf_failure(request: HttpRequest, reason: str = "") -> JsonResponse:
    """``CSRF_FAILURE_VIEW``: CSRF rejections use the error shape (code ``CSRF_FAILED``)."""
    return _json_error(403, "CSRF_FAILED", "CSRF verification failed.")


def handler400(request: HttpRequest, exception: Exception | None = None) -> JsonResponse:
    return _json_error(400, "MALFORMED_REQUEST", "The request could not be understood.")


def handler403(request: HttpRequest, exception: Exception | None = None) -> JsonResponse:
    return _json_error(403, "PERMISSION_DENIED", PermissionDenied.default_message)


def handler404(request: HttpRequest, exception: Exception | None = None) -> JsonResponse:
    return _json_error(404, "NOT_FOUND", NotFound.default_message)


def handler500(request: HttpRequest) -> JsonResponse:
    return _json_error(500, "INTERNAL_ERROR", "An internal error occurred.")
