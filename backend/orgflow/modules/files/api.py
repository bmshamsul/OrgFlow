"""HTTP API for files (BR-90 to BR-92). Upload needs an enabled consumer and its attach permission;
download follows the access rules of the record the file is attached to (BR-91)."""

from typing import Any, BinaryIO, cast

from django.http.response import HttpResponseBase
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
from orgflow.modules.files.viewing import attachment_response, is_first_request, view_response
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
        # The spooled upload (a temporary file for anything large) is handed over as it is and
        # processed in chunks.
        row = services.upload(
            user=request.user,
            purpose=purpose,
            filename=upload.name or "",
            content=cast(BinaryIO, upload),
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
    def get(self, request: Request, file_id: str) -> HttpResponseBase:
        found = services.open_for_download(file_id, request.user, read_content=False)
        services.audit_read(found.file, request.user, "file.download")
        return attachment_response(found)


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
    def get(self, request: Request, file_id: str) -> HttpResponseBase:
        found = services.open_for_view(file_id, request.user)
        if is_first_request(request):  # a video is fetched in many ranges: one entry per open
            services.audit_read(found.file, request.user, "file.view")
        return view_response(request, found, request.user)
