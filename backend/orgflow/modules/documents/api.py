"""HTTP API of Documents. A folder or document the caller has no access to is "not found"."""

from typing import Any, ClassVar

from django.conf import settings
from django.http import HttpResponse
from django.utils.http import content_disposition_header
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.api import PAGE_DOC, PAGE_PARAMS, body, paged, params, plain, query
from orgflow.common.errors import InvalidFilter
from orgflow.common.schema import error_response
from orgflow.common.shapes import ACTION, READ
from orgflow.modules.documents import bodies, policies, schemas, services
from orgflow.modules.documents.models import Document
from orgflow.modules.documents.policies import Access
from orgflow.modules.files.interface import is_first_request, view_response
from orgflow.modules.modules.interface import (
    AUTHENTICATED,
    AccessDeclaration,
    DeclaredAPIView,
    RequiresPermission,
)


class _View(DeclaredAPIView):
    module = "documents"
    feature = "documents.folders"
    access: ClassVar[AccessDeclaration] = AUTHENTICATED


def _folder(request: Request, folder_id: Any) -> Response:
    access = Access(request.user)
    found = services.folder_or_404(access, folder_id)
    return Response(plain(bodies.folder_detail(access, found, request.user)))


class FolderListView(_View):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(policies.FOLDER_CREATE)}

    @extend_schema(
        operation_id="documentsFoldersList",
        summary="Folders I can open: those at the top, or the ones inside one folder",
        parameters=params(("parent", str, "Folder id; leave out for the top level")),
        responses={200: schemas.Folder.__class__(many=True), **READ},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"parent"})
        access = Access(request.user)
        parent = None
        if found.get("parent"):
            parent = services.folder_or_404(access, found["parent"]).pk
        return Response(plain(bodies.folder_rows(access, services.children(access, parent))))

    @extend_schema(
        operation_id="documentsFoldersCreate",
        summary="Make a folder (a top-level one, or inside a folder I can edit)",
        request=schemas.FolderWrite,
        responses={201: schemas.FolderDetail, 400: error_response("VALIDATION_ERROR"), **READ},
    )
    def post(self, request: Request) -> Response:
        made = services.create_folder(request.user, body(request))
        response = _folder(request, made.pk)
        response.status_code = 201
        return response


class FolderDetailView(_View):
    @extend_schema(
        operation_id="documentsFoldersGet",
        summary="One folder: where it is, what I may do and, for its managers, who has access",
        responses={200: schemas.FolderDetail, **READ},
    )
    def get(self, request: Request, folder_id: str) -> Response:
        return _folder(request, folder_id)

    @extend_schema(
        operation_id="documentsFoldersUpdate",
        summary="Rename a folder, tie it to a department, or mark it confidential",
        request=schemas.FolderWrite,
        responses={200: schemas.FolderDetail, **ACTION},
    )
    def patch(self, request: Request, folder_id: str) -> Response:
        services.update_folder(request.user, folder_id, body(request))
        return _folder(request, folder_id)

    @extend_schema(
        operation_id="documentsFoldersDelete",
        summary="Delete an empty folder",
        responses={204: None, **ACTION},
    )
    def delete(self, request: Request, folder_id: str) -> Response:
        services.delete_folder(request.user, folder_id)
        return Response(status=204)


class FolderAccessView(_View):
    feature = "documents.sharing"

    @extend_schema(
        operation_id="documentsFoldersSetAccess",
        summary="Set who has access to a folder (or let it follow the folder above)",
        request=schemas.AccessWrite,
        responses={200: schemas.FolderDetail, **ACTION},
    )
    def put(self, request: Request, folder_id: str) -> Response:
        services.set_access(request.user, folder_id, body(request))
        return _folder(request, folder_id)


class FolderDocumentsView(_View):
    @extend_schema(
        operation_id="documentsFolderDocuments",
        summary="Documents in a folder",
        parameters=PAGE_DOC + params(("q", str, "Part of the title")),
        responses={200: paged("DocumentPage", schemas.Document), **READ},
    )
    def get(self, request: Request, folder_id: str) -> Response:
        found = query(request, PAGE_PARAMS | {"q"})
        rows = services.documents_in(request.user, folder_id, found.get("q", ""))
        return _paged_documents(request, self, rows)

    @extend_schema(
        operation_id="documentsDocumentsCreate",
        summary="Add a document to a folder (upload the file first, purpose documents.file)",
        request=schemas.DocumentWrite,
        responses={201: schemas.DocumentDetail, **ACTION},
    )
    def post(self, request: Request, folder_id: str) -> Response:
        made = services.create_document(request.user, folder_id, body(request))
        return _document(request, made.pk, 201)


def _paged_documents(
    request: Request, view: Any, rows: Any, *, with_folder: bool = False
) -> Response:
    from orgflow.common.pagination import PagePagination

    paginator = PagePagination()
    chunk: list[Document] = paginator.paginate_queryset(rows, request, view=view) or []
    return paginator.get_paginated_response(
        plain(bodies.document_rows(Access(request.user), chunk, with_folder=with_folder))
    )


def _document(request: Request, document_id: Any, status: int = 200) -> Response:
    access = Access(request.user)
    found = services.document_or_404(request.user, document_id)
    return Response(plain(bodies.document_detail(access, found, request.user)), status=status)


class SearchView(_View):
    @extend_schema(
        operation_id="documentsSearch",
        summary="Search document titles in the folders I can read",
        parameters=PAGE_DOC + params(("q", str, "Part of the title (two letters at least)")),
        responses={200: paged("DocumentSearchPage", schemas.Document)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"q"})
        rows = services.search(request.user, found.get("q", ""))
        return _paged_documents(request, self, rows, with_folder=True)


class DocumentDetailView(_View):
    @extend_schema(
        operation_id="documentsDocumentsGet",
        summary="One document with its versions",
        responses={200: schemas.DocumentDetail, **READ},
    )
    def get(self, request: Request, document_id: str) -> Response:
        return _document(request, document_id)

    @extend_schema(
        operation_id="documentsDocumentsUpdate",
        summary="Rename a document or move it to another folder",
        request=schemas.DocumentWrite,
        responses={200: schemas.DocumentDetail, **ACTION},
    )
    def patch(self, request: Request, document_id: str) -> Response:
        services.update_document(request.user, document_id, body(request))
        return _document(request, document_id)

    @extend_schema(
        operation_id="documentsDocumentsDelete",
        summary="Delete a document",
        responses={204: None, **ACTION},
    )
    def delete(self, request: Request, document_id: str) -> Response:
        services.delete_document(request.user, document_id)
        return Response(status=204)


class DocumentVersionsView(_View):
    @extend_schema(
        operation_id="documentsVersionsAdd",
        summary="Upload a new version (purpose documents.file)",
        request=schemas.VersionWrite,
        responses={201: schemas.DocumentDetail, **ACTION},
    )
    def post(self, request: Request, document_id: str) -> Response:
        services.add_version(request.user, document_id, body(request))
        return _document(request, document_id, 201)


def _version_number(request: Request) -> int | None:
    found = query(request, {"version"})
    try:
        return int(found["version"]) if found.get("version") else None
    except ValueError:
        raise InvalidFilter(
            details=[{"field": "version", "code": "INVALID", "message": "Use a number."}]
        ) from None


class DocumentViewView(_View):
    @extend_schema(
        operation_id="documentsView",
        summary="Open a document inside the application (inline; any level that sees it)",
        parameters=params(("version", int, "Version number")),
        responses={
            (200, "application/octet-stream"): OpenApiTypes.BINARY,
            (206, "application/octet-stream"): OpenApiTypes.BINARY,
            415: error_response("NOT_PREVIEWABLE"),
            **READ,
        },
    )
    def get(self, request: Request, document_id: str) -> HttpResponse:
        found = services.view(
            request.user,
            document_id,
            _version_number(request),
            first_request=is_first_request(request),
        )
        return view_response(request, found, request.user)


class DocumentDownloadView(_View):
    @extend_schema(
        operation_id="documentsDownload",
        summary="Download a document (the current version unless a version is given)",
        parameters=params(("version", int, "Version number")),
        responses={(200, "application/octet-stream"): OpenApiTypes.BINARY, **READ},
    )
    def get(self, request: Request, document_id: str) -> HttpResponse:
        number = _version_number(request)
        prefix = settings.ORGFLOW_FILES_ACCEL_PREFIX
        download = services.download(request.user, document_id, number, read_content=not prefix)
        file = download.file
        response = HttpResponse(download.content, content_type=file.content_type)
        if prefix:
            response["X-Accel-Redirect"] = f"{prefix}/{file.storage_key}"
        response["Content-Disposition"] = content_disposition_header(True, file.original_name)
        response["X-Content-Type-Options"] = "nosniff"
        response["Content-Security-Policy"] = "default-src 'none'; sandbox"
        response["Cache-Control"] = "private, no-store"
        return response
