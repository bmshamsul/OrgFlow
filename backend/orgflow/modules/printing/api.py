"""The print design: read, save, logo, versions, kinds and the sample preview."""

import json
from typing import Any

from django.http import HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.api import body, query
from orgflow.common.errors import ValidationFailed
from orgflow.common.schema import error_response
from orgflow.modules.modules.interface import (
    DeclaredAPIView,
    RequiresPermission,
    current,
)
from orgflow.modules.printing import blocks, design, documents, kinds, policies, render, services
from orgflow.modules.printing.models import PrintDesignVersion

MODULE = "printing"

_Settings = serializers.DictField()
_Design = inline_serializer(
    "PrintDesign",
    {
        "version": serializers.UUIDField(),
        "number": serializers.IntegerField(),
        "settings": _Settings,
        "created_at": serializers.DateTimeField(),
        "note": serializers.CharField(),
    },
)
_Version = inline_serializer(
    "PrintDesignVersion",
    {
        "version": serializers.UUIDField(),
        "number": serializers.IntegerField(),
        "created_at": serializers.DateTimeField(),
        "created_by": serializers.CharField(allow_null=True),
        "note": serializers.CharField(),
    },
)
_SectionSchema = inline_serializer(
    "PrintSectionSchema",
    {
        "key": serializers.CharField(),
        "label": serializers.CharField(),
        "can_hide": serializers.BooleanField(),
        "movable": serializers.BooleanField(),
        "labelled": serializers.BooleanField(),
    },
)
_ColumnSchema = inline_serializer(
    "PrintColumnSchema",
    {
        "key": serializers.CharField(),
        "label": serializers.CharField(),
        "weight": serializers.FloatField(),
        "can_hide": serializers.BooleanField(),
    },
)
_Kind = inline_serializer(
    "PrintKind",
    {
        "key": serializers.CharField(),
        "label": serializers.CharField(),
        "sections": _SectionSchema.__class__(many=True),
        "columns": _ColumnSchema.__class__(many=True),
        "defaults": serializers.DictField(),
        "layouts": serializers.ListField(child=serializers.CharField()),
        "positions": serializers.ListField(child=serializers.CharField()),
        "limits": serializers.DictField(child=serializers.IntegerField()),
    },
)
_DesignUpdate = inline_serializer("PrintDesignUpdate", {"settings": _Settings})
_PreviewRequest = inline_serializer(
    "PrintPreviewRequest",
    {
        "kind": serializers.CharField(),
        "settings": serializers.DictField(required=False),
        "status_label": serializers.CharField(required=False),
    },
)
_Upload = inline_serializer("PrintLogoUpload", {"file": serializers.FileField()})


class _Printing(DeclaredAPIView):
    module = MODULE


def _version_body(v: PrintDesignVersion) -> dict[str, Any]:
    who = v.created_by
    return {
        "version": v.pk,
        "number": v.number,
        "created_at": v.created_at,
        "created_by": (who.display_name or who.email) if who else None,
        "note": v.note,
    }


class DesignView(_Printing):
    access = RequiresPermission(policies.MANAGE)

    @extend_schema(
        operation_id="printingDesignGet",
        summary="The current print design",
        responses={200: _Design},
    )
    def get(self, request: Request) -> Response:
        return Response(services.body(services.current()))

    @extend_schema(
        operation_id="printingDesignUpdate",
        summary="Save the print design as a new version",
        request=_DesignUpdate,
        responses={
            200: _Design,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
        },
    )
    def put(self, request: Request) -> Response:
        data = body(request)
        settings_ = data.get("settings", data)
        if not isinstance(settings_, dict):
            raise ValidationFailed("The settings must be an object.")
        return Response(services.body(services.update(settings_, user=request.user)))


class DesignResetView(_Printing):
    access = RequiresPermission(policies.MANAGE)

    @extend_schema(
        operation_id="printingDesignReset",
        summary="Save the default design as a new version",
        request=None,
        responses={200: _Design},
    )
    def post(self, request: Request) -> Response:
        return Response(services.body(services.reset(user=request.user)))


class LogoView(_Printing):
    access = RequiresPermission(policies.MANAGE)
    parser_classes = [MultiPartParser, JSONParser]

    @extend_schema(
        operation_id="printingLogoUpload",
        summary="Upload the logo (PNG or JPEG, at most 2 MB) and save a new version",
        request={"multipart/form-data": _Upload},
        responses={
            200: _Design,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
        },
    )
    def post(self, request: Request) -> Response:
        upload = request.FILES.get("file")
        if upload is None:
            raise ValidationFailed(
                details=[{"field": "file", "code": "REQUIRED", "message": "Choose a picture."}]
            )
        if upload.size is not None and upload.size > policies.MAX_LOGO_BYTES:
            raise ValidationFailed(
                details=[
                    {
                        "field": "file",
                        "code": "FILE_TOO_LARGE",
                        "message": "The logo must be 2 MB or smaller.",
                    }
                ]
            )
        made = services.set_logo(
            user=request.user, filename=upload.name or "logo", content=upload.read()
        )
        return Response(services.body(made))

    @extend_schema(
        operation_id="printingLogoRemove",
        summary="Remove the logo (saves a new version)",
        responses={200: _Design},
    )
    def delete(self, request: Request) -> Response:
        return Response(services.body(services.remove_logo(user=request.user)))


class VersionListView(_Printing):
    access = RequiresPermission(policies.MANAGE)

    @extend_schema(
        operation_id="printingDesignVersions",
        summary="The saved versions of the design, newest first",
        responses={200: _Version.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        return Response([_version_body(v) for v in services.versions()])


class KindListView(_Printing):
    access = RequiresPermission(policies.MANAGE)

    @extend_schema(
        operation_id="printingKinds",
        summary="The kinds of document that can be previewed, with their sections and columns",
        responses={200: _Kind.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        state = current().state
        return Response(
            [
                documents.schema(k)
                for k in kinds.all_kinds()
                if state.is_module_enabled(k.module)
                and (k.feature is None or state.is_feature_enabled(k.feature))
            ]
        )


def _inline_pdf(content: bytes) -> HttpResponse:
    response = HttpResponse(content, content_type="application/pdf")
    response["Content-Disposition"] = 'inline; filename="print-design-preview.pdf"'
    response["X-Content-Type-Options"] = "nosniff"
    response["Content-Security-Policy"] = blocks.PDF_FRAME_POLICY
    response["X-Frame-Options"] = "SAMEORIGIN"
    response["Cache-Control"] = "private, no-store"
    return response


_QUERY_NUMBERS = {
    "logo_height",
    "base_font_size",
    "margin_mm",
    "watermark_size",
    "watermark_angle",
}


def _from_query(params: dict[str, str], kind: str = "") -> dict[str, Any]:
    """The draft settings of a GET preview: every setting is a scalar, so it travels as a query
    parameter (an inline frame cannot POST, and the page's policy allows frames only from the same
    origin, so a blob address is not an option)."""
    out: dict[str, Any] = {}
    for name, raw in params.items():
        if name in ("kind", "status_label"):
            continue
        if name == "doc":
            # The choices for the kind being previewed, as JSON (nested, so not a scalar).
            try:
                parsed = json.loads(raw)
            except ValueError:
                raise ValidationFailed(
                    details=[{"field": "doc", "code": "INVALID", "message": "Send valid JSON."}]
                ) from None
            out["documents"] = {kind: parsed}
            continue
        default = design.DEFAULTS.get(name)
        if isinstance(default, bool):
            out[name] = raw == "true" if raw in ("true", "false") else raw
        elif name in _QUERY_NUMBERS:
            out[name] = int(raw) if raw.lstrip("-").isdigit() else raw
        elif name == "watermark_opacity":
            try:
                out[name] = float(raw)
            except ValueError:
                out[name] = raw
        else:
            out[name] = raw
    return out


class PreviewView(_Printing):
    access = RequiresPermission(policies.MANAGE)

    @extend_schema(
        operation_id="printingPreview",
        summary="A sample document drawn with the unsaved settings (invented data only)",
        request=_PreviewRequest,
        responses={
            (200, "application/pdf"): OpenApiTypes.BINARY,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
        },
    )
    def post(self, request: Request) -> HttpResponse:
        data = body(request)
        kind = data.get("kind")
        draft = data.get("settings") or {}
        if not isinstance(kind, str) or not isinstance(draft, dict):
            raise ValidationFailed("Send the kind and the settings.")
        label = data.get("status_label")
        return _inline_pdf(
            render.preview(kind, draft, status_label=label if isinstance(label, str) else None)
        )

    @extend_schema(
        operation_id="printingPreviewGet",
        summary="The same preview with the settings as query parameters (for a frame)",
        responses={
            (200, "application/pdf"): OpenApiTypes.BINARY,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
        },
    )
    def get(self, request: Request) -> HttpResponse:
        allowed = {"kind", "status_label", "doc", *design.DEFAULTS} - {"documents"}
        params = dict(query(request, allowed))
        kind = params.get("kind", "")
        if not kind:
            raise ValidationFailed(
                details=[{"field": "kind", "code": "REQUIRED", "message": "Choose a document."}]
            )
        return _inline_pdf(
            render.preview(kind, _from_query(params, kind), status_label=params.get("status_label"))
        )
