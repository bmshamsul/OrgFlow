"""JSON shapes of the Documents API."""

from collections.abc import Sequence
from typing import Any

from orgflow.common.preview import is_previewable
from orgflow.common.shapes import person
from orgflow.modules.documents import services
from orgflow.modules.documents.models import Document, DocumentVersion, Folder
from orgflow.modules.documents.policies import EDIT, MANAGE, VIEW, Access


def folder_row(access: Access, f: Folder, counts: dict[Any, int]) -> dict[str, Any]:
    level = access.level(f.pk)
    return {
        "id": f.pk,
        "name": f.name,
        "parent_id": f.parent_id,
        "department_id": f.department_id,
        "is_confidential": f.is_confidential,
        "access_mode": f.access_mode,
        "my_level": services.my_level(access, f.pk),
        "can_read": level >= 1,
        "document_count": counts.get(f.pk, 0),
    }


def folder_rows(access: Access, rows: Sequence[Folder]) -> list[dict[str, Any]]:
    counts = services.document_counts([f.pk for f in rows])
    return [folder_row(access, f, counts) for f in rows]


def folder_detail(access: Access, f: Folder, user: Any) -> dict[str, Any]:
    level = access.level(f.pk)
    body = folder_row(access, f, services.document_counts([f.pk]))
    path = [
        p
        for p in access.path(f.pk)
        if p.pk != f.pk and (access.level(p.pk) >= 1 or access.is_admin())
    ]
    body["path"] = [{"id": p.pk, "name": p.name} for p in path]
    body["owner"] = person(f.owner)
    body["can_upload"] = level >= EDIT and not _no_upload(user)
    body["can_create_folder"] = level >= EDIT
    body["can_set_access"] = access.may_set_access(f.pk)
    body["can_delete"] = access.may_set_access(f.pk)
    if access.may_set_access(f.pk):
        gov = services.inherited_from(access, f)
        shown = gov or f
        body["inherited_from"] = {"id": gov.pk, "name": gov.name} if gov else None
        body["department_default"] = (
            {"id": shown.department_id, "level": "view"} if shown.department_id else None
        )
        body["entries"] = services.describe_entries(services.access_entries(shown))
    return body


def _no_upload(user: Any) -> bool:
    from orgflow.modules.documents import policies

    return not policies.holds(user, policies.UPLOAD)


def version_body(v: DocumentVersion, file: Any, *, can_download: bool) -> dict[str, Any]:
    return {
        "number": v.number,
        "note": v.note,
        "uploaded_by": person(v.uploaded_by),
        "created_at": v.created_at,
        "name": file.original_name if file is not None else "",
        "content_type": file.content_type if file is not None else "",
        "size": file.size if file is not None else 0,
        "available": file is not None,
        "previewable": file is not None and is_previewable(file.content_type),
        "can_download": can_download and file is not None,
    }


def document_row(
    d: Document,
    current: tuple[Any, Any] | None,
    *,
    with_folder: bool = False,
    can_download: bool = True,
) -> dict[str, Any]:
    version, file = current if current is not None else (None, None)
    return {
        "id": d.pk,
        "title": d.title,
        "folder_id": d.folder_id,
        "folder": d.folder.name if with_folder else None,
        "current_number": d.current_number,
        "name": file.original_name if file is not None else "",
        "content_type": file.content_type if file is not None else "",
        "size": file.size if file is not None else 0,
        "uploaded_by": person(version.uploaded_by) if version is not None else None,
        "updated_at": d.updated_at,
        "created_at": d.created_at,
        "previewable": file is not None and is_previewable(file.content_type),
        "can_download": can_download and file is not None,
    }


def document_rows(
    access: Access, rows: Sequence[Document], *, with_folder: bool = False
) -> list[dict[str, Any]]:
    found = services.version_files([d.pk for d in rows])
    wanted = {d.pk: d.current_number for d in rows}
    current = {
        v.document_id: (v, f) for v, f in found.values() if v.number == wanted.get(v.document_id)
    }
    return [
        document_row(
            d,
            current.get(d.pk),
            with_folder=with_folder,
            can_download=access.level(d.folder_id) >= VIEW,
        )
        for d in rows
    ]


def document_detail(access: Access, d: Document, user: Any) -> dict[str, Any]:
    found = services.version_files([d.pk])
    versions = sorted(found.values(), key=lambda pair: -pair[0].number)
    level = access.level(d.folder_id)
    can_download = level >= VIEW
    body = document_row(
        d,
        next((p for p in versions if p[0].number == d.current_number), None),
        can_download=can_download,
    )
    body["versions"] = [version_body(v, f, can_download=can_download) for v, f in versions]
    body["my_level"] = services.my_level(access, d.folder_id)
    body["can_edit"] = level >= EDIT
    body["can_delete"] = level >= MANAGE or (level >= EDIT and d.created_by_id == user.pk)
    body["is_confidential"] = access.confidential(d.folder_id)
    body["path"] = [
        {"id": p.pk, "name": p.name} for p in access.path(d.folder_id) if access.level(p.pk) >= 1
    ]
    return body
