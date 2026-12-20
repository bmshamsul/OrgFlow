"""HTTP API for files (BR-90 to BR-92). Upload needs an enabled consumer and its attach permission;
download follows the access rules of the record the file is attached to (BR-91)."""

from typing import Any

from django.conf import settings
from django.http import HttpResponse
from django.utils.http import content_disposition_header
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.parsers import MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.errors import ValidationFailed
from orgflow.common.preview import is_previewable
from orgflow.common.schema import error_response
from orgflow.modules.files import services
from orgflow.modules.files.models import FileObject
from orgflow.modules.files.viewing import view_response
from orgflow.modules.modules.interface import AUTHENTICATED, DeclaredAPIView

_File = inline_serializer(
    "FileInfo",
    {
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "content_type": serializers.CharField(),
        "size": serializers.IntegerField(),
        "purpose": serializers.CharField(),
        "previewable": serializers.BooleanField(),
        "can_download": serializers.BooleanField(),
    },
)
_Upload = inline_serializer(
    "FileUpload", {"file": serializers.FileField(), "purpose": serializers.CharField()}
)


def file_body(f: FileObject) -> dict[str, Any]:
    return {
        "id": f.pk,
        "name": f.original_name,
        "content_type": f.content_type,
        "size": f.size,
        "purpose": f.purpose,
        "previewable": is_previewable(f.content_type),
        "can_download": True,
    }


class FileUploadView(DeclaredAPIView):
    module = "files"
    access = AUTHENTICATED
    parser_classes = [MultiPartParser]

    @extend_schema(
        operation_id="filesUpload",
        summary="Upload a file for a registered purpose",
        request={"multipart/form-data": _Upload},
        responses={
            201: _File,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED, MODULE_DISABLED or FEATURE_DISABLED"),
            413: error_response("FILE_TOO_LARGE"),
            429: error_response("UPLOAD_LIMIT_REACHED"),
        },
    )
    def post(self, request: Request) -> Response:
        upload = request.FILES.get("file")
        purpose = str(
            request.data.get("purpose", "") if hasattr(request.data, "get") else ""
        ).strip()
        if upload is None or not purpose:
            raise ValidationFailed(
                details=[
                    {"field": n, "code": "REQUIRED", "message": "This field is required."}
                    for n, v in (("file", upload), ("purpose", purpose))
                    if not v
                ]
            )
        # Read at most one byte over the limit, so a huge upload never fills memory.
        content = upload.read(settings.ORGFLOW_FILES_MAX_BYTES + 1)
        row = services.upload(
            user=request.user, purpose=purpose, filename=upload.name or "", content=content
        )
        return Response(file_body(row), status=201)


class FileDownloadView(DeclaredAPIView):
    module = "files"
    access = AUTHENTICATED

    @extend_schema(
        operation_id="filesDownload",
        summary="Download a file (attachment)",
        responses={
            (200, "application/octet-stream"): OpenApiTypes.BINARY,
            404: error_response("NOT_FOUND"),
        },
    )
    def get(self, request: Request, file_id: str) -> HttpResponse:
        prefix = settings.ORGFLOW_FILES_ACCEL_PREFIX
        download = services.open_for_download(file_id, request.user, read_content=not prefix)
        file = download.file
        response = HttpResponse(download.content, content_type=file.content_type)
        if prefix:
            response["X-Accel-Redirect"] = f"{prefix}/{file.storage_key}"
        response["Content-Disposition"] = content_disposition_header(True, file.original_name)
        response["X-Content-Type-Options"] = "nosniff"
        # A download is never rendered as a page: no scripts, no framing, no sub-resources.
        response["Content-Security-Policy"] = "default-src 'none'; sandbox"
        response["Cache-Control"] = "private, no-store"
        return response


class FileViewView(DeclaredAPIView):
    module = "files"
    access = AUTHENTICATED

    @extend_schema(
        operation_id="filesView",
        summary="Open a file inside the application (PDF, image, video, audio; inline)",
        responses={
            (200, "application/octet-stream"): OpenApiTypes.BINARY,
            (206, "application/octet-stream"): OpenApiTypes.BINARY,
            404: error_response("NOT_FOUND"),
            415: error_response("NOT_PREVIEWABLE"),
            416: error_response("RANGE_NOT_SATISFIABLE"),
        },
    )
    def get(self, request: Request, file_id: str) -> HttpResponse:
        return view_response(request, services.open_for_view(file_id, request.user), request.user)
