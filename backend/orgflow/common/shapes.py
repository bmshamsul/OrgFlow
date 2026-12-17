"""Response shapes shared by the Phase 7 modules (OpenAPI and file bodies)."""

from typing import Any

from drf_spectacular.utils import inline_serializer
from rest_framework import serializers as s

from orgflow.common.schema import error_response

Obj = s.DictField()
OptObj = s.DictField(allow_null=True)

AttachedFile = inline_serializer(
    "AttachedFile",
    {
        "id": s.UUIDField(),
        "name": s.CharField(),
        "content_type": s.CharField(),
        "size": s.IntegerField(),
    },
)
AttachedFileLink = inline_serializer("AttachedFileLink", {"file_id": s.UUIDField()})
PersonRef = inline_serializer(
    "PersonRef",
    {
        "id": s.UUIDField(),
        "name": s.CharField(),
        "employee_id": s.UUIDField(allow_null=True),
        "job_title": s.CharField(),
    },
)
Done = inline_serializer("Done", {"ok": s.BooleanField()})

READ = {404: error_response("NOT_FOUND")}
ACTION = {
    400: error_response("VALIDATION_ERROR"),
    404: error_response("NOT_FOUND"),
    409: error_response("STATE_INVALID"),
}


def file_body(file: Any) -> dict[str, Any]:
    return {
        "id": file.pk,
        "name": file.original_name,
        "content_type": file.content_type,
        "size": file.size,
    }


def person(user: Any) -> dict[str, Any] | None:
    """A short description of an account: id, name and the linked employee's department."""
    if user is None:
        return None
    employee = getattr(user, "employee", None)
    name = employee.full_name if employee is not None else (user.display_name or user.email)
    return {
        "id": user.pk,
        "name": name,
        "employee_id": employee.pk if employee is not None else None,
        "job_title": employee.job_title if employee is not None else "",
    }
