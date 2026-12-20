"""Documents services: folders, access, documents, versions, search and downloads."""

import uuid
from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Count, QuerySet

from orgflow.common import clock
from orgflow.common.errors import DependencyViolation, NotFound, PermissionDenied
from orgflow.common.inputs import choice, fail, flag, line, uuid_of
from orgflow.modules.accounts.interface import active_user_ids, resolve, role_labels
from orgflow.modules.audit.interface import Actor, record
from orgflow.modules.documents import policies
from orgflow.modules.documents.models import Document, DocumentVersion, Folder, FolderAccess
from orgflow.modules.documents.policies import EDIT, MANAGE, OPEN, VIEW, Access
from orgflow.modules.files.interface import (
    Download,
    is_attachable,
    links_of,
    open_for_download,
    open_for_view,
    retire,
)
from orgflow.modules.files.interface import link as link_file
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.organization.interface import Branch, Department

MODULE = policies.MODULE
FOLDERS = policies.FOLDERS
SHARING = policies.SHARING
MAX_ENTRIES = 100
Kind = FolderAccess.Kind


def _actor(user: Any) -> Actor:
    return Actor(user_id=user.pk)


# --- finding folders ----------------------------------------------------------------------------


def folder_or_404(access: Access, folder_id: Any, *, minimum: int = 0) -> Folder:
    """The folder when the caller may see it (a person with the documents administration right sees
    every folder), else "not found". ``minimum`` is the level needed, for those without the
    administration right; below it the caller is told they lack the right."""
    try:
        wanted = uuid.UUID(str(folder_id))
    except (ValueError, TypeError):
        raise NotFound() from None
    found = access.tree.get(wanted)
    if found is None:
        raise NotFound()
    level = access.level(wanted)
    if level < OPEN and not access.is_admin():
        raise NotFound()
    if level < minimum:
        raise PermissionDenied()
    return found


def children(access: Access, parent_id: uuid.UUID | None) -> list[Folder]:
    """The folders directly under ``parent_id`` (or at the top) that the caller may see. At the top
    this includes visible folders whose parent the caller cannot see ("shared with me")."""
    admin = access.is_admin()
    tree = access.tree

    def visible(f: Folder) -> bool:
        return admin or access.level(f.pk) >= OPEN

    if parent_id is not None:
        rows = [f for f in tree.values() if f.parent_id == parent_id and visible(f)]
    else:
        rows = [
            f
            for f in tree.values()
            if visible(f)
            and (f.parent_id is None or (not admin and access.level(f.parent_id) < OPEN))
        ]
    return sorted(rows, key=lambda f: (f.name.lower(), str(f.pk)))


def document_counts(folder_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    rows = (
        Document.objects.filter(folder_id__in=folder_ids, deleted_at__isnull=True)
        .order_by()
        .values("folder_id")
        .annotate(n=Count("pk"))
    )
    return {r["folder_id"]: r["n"] for r in rows}


# --- folders ------------------------------------------------------------------------------------


def _describe(folder: Folder) -> dict[str, Any]:
    return {
        "name": folder.name,
        "parent_id": folder.parent_id,
        "department_id": folder.department_id,
        "access_mode": folder.access_mode,
        "confidential": folder.is_confidential,
    }


def _department(user: Any, raw: Any) -> uuid.UUID | None:
    if raw in (None, ""):
        return None
    found = uuid_of(raw, "department_id")
    if not Department.objects.filter(pk=found, is_active=True).exists():
        raise fail("department_id", "NOT_FOUND", "This department does not exist or is inactive.")
    scope = resolve(user, policies.FOLDER_CREATE)
    if not scope.all and found not in scope.department_ids:
        raise fail(
            "department_id", "OUT_OF_SCOPE", "You may tie folders only to departments you reach."
        )
    return found


def _name_free(name: str, parent_id: Any, *, except_id: Any = None) -> None:
    taken = Folder.objects.filter(parent_id=parent_id, name__iexact=name)
    if except_id is not None:
        taken = taken.exclude(pk=except_id)
    if taken.exists():
        raise fail("name", "NAME_TAKEN", "A folder with this name already exists here.")


@requires_module(MODULE, FOLDERS)
@transaction.atomic
def create_folder(user: Any, data: Mapping[str, Any]) -> Folder:
    if not policies.holds(user, policies.FOLDER_CREATE):
        raise PermissionDenied()
    access = Access(user)
    name = line(data, "name", limit=150, required=True, label="A name")
    parent = None
    if data.get("parent_id") not in (None, ""):
        parent = folder_or_404(access, data.get("parent_id"), minimum=EDIT)
    department_id = _department(user, data.get("department_id"))
    if parent is None and department_id is None and not resolve(user, policies.FOLDER_CREATE).all:
        raise fail(
            "department_id", "REQUIRED", "Tie a top-level folder to one of your departments."
        )
    _name_free(name, parent.pk if parent else None)
    folder = Folder.objects.create(
        parent=parent,
        name=name,
        owner=user,
        department_id=department_id,
        access_mode=Folder.Mode.INHERIT if parent else Folder.Mode.OWN,
        is_confidential=flag(data, "is_confidential", False),
    )
    record(
        module=MODULE,
        action="folder.create",
        entity_type="folder",
        entity_id=folder.pk,
        actor=_actor(user),
        after=_describe(folder),
    )
    return folder


@requires_module(MODULE, FOLDERS)
@transaction.atomic
def update_folder(user: Any, folder_id: Any, data: Mapping[str, Any]) -> Folder:
    access = Access(user)
    folder = folder_or_404(access, folder_id)
    if not access.may_set_access(folder.pk):
        raise PermissionDenied()
    folder = Folder.objects.select_for_update().get(pk=folder.pk)
    before = _describe(folder)
    if "name" in data:
        name = line(data, "name", limit=150, required=True, label="A name")
        _name_free(name, folder.parent_id, except_id=folder.pk)
        folder.name = name
    if "department_id" in data:
        folder.department_id = _department(user, data.get("department_id"))
    if "is_confidential" in data:
        folder.is_confidential = flag(data, "is_confidential", folder.is_confidential)
    folder.save()
    record(
        module=MODULE,
        action="folder.update",
        entity_type="folder",
        entity_id=folder.pk,
        actor=_actor(user),
        before=before,
        after=_describe(folder),
        # A department or a change of confidentiality changes who may read the folder.
        security=before["confidential"] != folder.is_confidential
        or before["department_id"] != folder.department_id,
    )
    return folder


@requires_module(MODULE, FOLDERS)
@transaction.atomic
def delete_folder(user: Any, folder_id: Any) -> None:
    access = Access(user)
    folder = folder_or_404(access, folder_id)
    if not access.may_set_access(folder.pk):
        raise PermissionDenied()
    if (
        Folder.objects.filter(parent_id=folder.pk).exists()
        or Document.objects.filter(folder_id=folder.pk).exists()
    ):
        raise DependencyViolation("Only an empty folder can be deleted.")
    before = _describe(folder)
    Folder.objects.filter(pk=folder.pk).delete()
    record(
        module=MODULE,
        action="folder.delete",
        entity_type="folder",
        entity_id=folder.pk,
        actor=_actor(user),
        before=before,
    )


# --- access -------------------------------------------------------------------------------------


def access_entries(folder: Folder) -> list[FolderAccess]:
    return list(folder.access.all())


def describe_entries(rows: list[FolderAccess]) -> list[dict[str, Any]]:
    """Entries with the names of their subjects."""
    ids: dict[str, list[uuid.UUID]] = {
        k: [r.subject_id for r in rows if r.subject_kind == k and r.subject_id is not None]
        for k in Kind.values
    }
    names: dict[tuple[str, Any], str] = {}
    for d in Department.objects.filter(pk__in=ids["department"]):
        names[("department", d.pk)] = d.name
    for b in Branch.objects.filter(pk__in=ids["branch"]):
        names[("branch", b.pk)] = b.name
    for key, label in role_labels(ids["role"]).items():
        names[("role", uuid.UUID(key))] = label
    if ids["user"]:
        from orgflow.modules.accounts.interface import user_labels

        for user_id, label in user_labels(ids["user"]).items():
            names[("user", user_id)] = label
    return [
        {
            "kind": r.subject_kind,
            "id": r.subject_id,
            "name": "Everyone"
            if r.subject_kind == Kind.EVERYONE
            else names.get((r.subject_kind, r.subject_id), ""),
            "level": r.level,
        }
        for r in rows
    ]


def _entry_exists(kind: str, subject: uuid.UUID) -> bool:
    if kind == Kind.DEPARTMENT:
        return Department.objects.filter(pk=subject, is_active=True).exists()
    if kind == Kind.BRANCH:
        return Branch.objects.filter(pk=subject, is_active=True).exists()
    if kind == Kind.ROLE:
        return str(subject) in role_labels([subject])
    return bool(active_user_ids([subject]))


@requires_module(MODULE, SHARING)
@transaction.atomic
def set_access(user: Any, folder_id: Any, data: Mapping[str, Any]) -> Folder:
    """Set the folder's own access (replacing it), or make it follow the folder above."""
    access = Access(user)
    found = folder_or_404(access, folder_id)
    if not access.may_set_access(found.pk):
        raise PermissionDenied()
    folder = Folder.objects.select_for_update().get(pk=found.pk)
    mode = choice(data, "mode", Folder.Mode.values, folder.access_mode)
    if mode == Folder.Mode.INHERIT and folder.parent_id is None:
        raise fail("mode", "INVALID", "A top-level folder has its own access.")
    before = {
        "mode": folder.access_mode,
        "entries": [
            f"{r['kind']}:{r['name']}:{r['level']}"
            for r in describe_entries(access_entries(folder))
        ],
    }
    raw = data.get("entries")
    parsed: list[tuple[str, uuid.UUID | None, str]] = []
    if mode == Folder.Mode.OWN and raw is not None:
        if not isinstance(raw, list):
            raise fail("entries", "INVALID", "Entries must be a list.")
        if len(raw) > MAX_ENTRIES:
            raise fail("entries", "TOO_MANY", f"Use at most {MAX_ENTRIES} entries.")
        seen: set[tuple[str, uuid.UUID | None]] = set()
        for item in raw:
            if not isinstance(item, Mapping):
                raise fail("entries", "INVALID", "Each entry needs a kind and a level.")
            kind = choice(item, "kind", Kind.values)
            level = choice(item, "level", FolderAccess.Level.values)
            subject = None if kind == Kind.EVERYONE else uuid_of(item.get("id"), "entries")
            if kind == Kind.EVERYONE and level == FolderAccess.Level.MANAGE:
                raise fail("entries", "INVALID", "Everyone cannot be given manage access.")
            if subject is not None and not _entry_exists(kind, subject):
                raise fail("entries", "NOT_FOUND", "A person, group or department was not found.")
            if (kind, subject) in seen:
                raise fail("entries", "DUPLICATE", "Each subject can be listed only once.")
            seen.add((kind, subject))
            parsed.append((kind, subject, level))
    folder.access_mode = mode
    folder.save(update_fields=["access_mode", "updated_at"])
    if mode == Folder.Mode.INHERIT:
        folder.access.all().delete()
    elif raw is not None:
        folder.access.all().delete()
        FolderAccess.objects.bulk_create(
            FolderAccess(folder=folder, subject_kind=k, subject_id=s, level=lv)
            for k, s, lv in parsed
        )
    after = {
        "mode": folder.access_mode,
        "entries": [
            f"{r['kind']}:{r['name']}:{r['level']}"
            for r in describe_entries(access_entries(folder))
        ],
    }
    record(
        module=MODULE,
        action="folder.set_access",
        entity_type="folder",
        entity_id=folder.pk,
        actor=_actor(user),
        before=before,
        after=after,
        security=True,
    )
    return folder


# --- documents ----------------------------------------------------------------------------------


def version_files(document_ids: list[Any]) -> dict[Any, Any]:
    """The stored file of every version of the given documents, keyed by version id."""
    versions = list(
        DocumentVersion.objects.filter(document_id__in=document_ids).select_related(
            "uploaded_by", "uploaded_by__employee"
        )
    )
    from orgflow.modules.files.interface import links_of_many

    files = links_of_many(policies.FILE_OWNER, [v.pk for v in versions])
    found: dict[Any, Any] = {}
    for v in versions:
        stored = files.get(str(v.pk)) or []
        found[v.pk] = (v, stored[0] if stored else None)
    return found


def _document_or_404(access: Access, document_id: Any, *, minimum: int = OPEN) -> Document:
    try:
        found = (
            Document.objects.select_related("folder")
            .filter(pk=document_id, deleted_at__isnull=True)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        found = None
    if found is None or access.level(found.folder_id) < OPEN:
        raise NotFound()
    if access.level(found.folder_id) < minimum:
        raise PermissionDenied()
    return found


def document_or_404(user: Any, document_id: Any) -> Document:
    return _document_or_404(Access(user), document_id)


def _bind_file(user: Any, version: DocumentVersion, file_id: Any) -> None:
    link_file(
        file_id,
        user=user,
        owner_module=MODULE,
        owner_type=policies.FILE_OWNER,
        owner_id=version.pk,
        purpose=policies.FILE_PURPOSE,
    )


def _check_file(user: Any, raw: Any) -> uuid.UUID:
    file_id = uuid_of(raw, "file_id")
    if not is_attachable(file_id, user=user, purpose=policies.FILE_PURPOSE):
        raise fail("file_id", "NOT_FOUND", "The file was not found.")
    return file_id


@requires_module(MODULE, FOLDERS)
@transaction.atomic
def create_document(user: Any, folder_id: Any, data: Mapping[str, Any]) -> Document:
    if not policies.holds(user, policies.UPLOAD):
        raise PermissionDenied()
    access = Access(user)
    folder = folder_or_404(access, folder_id, minimum=EDIT)
    if access.level(folder.pk) < EDIT:
        raise PermissionDenied()
    file_id = _check_file(user, data.get("file_id"))
    title = line(data, "title", limit=200, required=True, label="A title")
    document = Document.objects.create(folder=folder, title=title, created_by=user)
    version = DocumentVersion.objects.create(
        document=document,
        number=1,
        file_id=file_id,
        note=line(data, "note", limit=300),
        uploaded_by=user,
    )
    _bind_file(user, version, file_id)
    record(
        module=MODULE,
        action="document.create",
        entity_type="document",
        entity_id=document.pk,
        actor=_actor(user),
        after={"title": title, "folder_id": folder.pk},
    )
    return document


@requires_module(MODULE, FOLDERS)
@transaction.atomic
def add_version(user: Any, document_id: Any, data: Mapping[str, Any]) -> DocumentVersion:
    if not policies.holds(user, policies.UPLOAD):
        raise PermissionDenied()
    access = Access(user)
    found = _document_or_404(access, document_id, minimum=EDIT)
    document = Document.objects.select_for_update().get(pk=found.pk, deleted_at__isnull=True)
    file_id = _check_file(user, data.get("file_id"))
    number = document.current_number + 1
    version = DocumentVersion.objects.create(
        document=document,
        number=number,
        file_id=file_id,
        note=line(data, "note", limit=300),
        uploaded_by=user,
    )
    _bind_file(user, version, file_id)
    document.current_number = number
    document.save(update_fields=["current_number", "updated_at"])
    record(
        module=MODULE,
        action="document.add_version",
        entity_type="document",
        entity_id=document.pk,
        actor=_actor(user),
        after={"version": number},
    )
    return version


@requires_module(MODULE, FOLDERS)
@transaction.atomic
def update_document(user: Any, document_id: Any, data: Mapping[str, Any]) -> Document:
    """Rename a document, or move it to another folder (edit access to both)."""
    access = Access(user)
    found = _document_or_404(access, document_id, minimum=EDIT)
    document = Document.objects.select_for_update().get(pk=found.pk, deleted_at__isnull=True)
    before = {"title": document.title, "folder_id": document.folder_id}
    leaves_confidential = False
    if "title" in data:
        document.title = line(data, "title", limit=200, required=True, label="A title")
    if "folder_id" in data and uuid_of(data.get("folder_id"), "folder_id") != document.folder_id:
        target = folder_or_404(access, data.get("folder_id"), minimum=EDIT)
        # Downloads from a confidential folder are audited; a move out of one ends that, so the
        # move itself is recorded as a security event.
        leaves_confidential = access.confidential(document.folder_id) and not access.confidential(
            target.pk
        )
        document.folder = target
    document.save()
    record(
        module=MODULE,
        action="document.update",
        entity_type="document",
        entity_id=document.pk,
        actor=_actor(user),
        before=before,
        after={"title": document.title, "folder_id": document.folder_id},
        security=leaves_confidential,
    )
    return document


@requires_module(MODULE, FOLDERS)
@transaction.atomic
def delete_document(user: Any, document_id: Any) -> None:
    """Remove a document. Whoever manages the folder may; whoever has edit access may remove what
    they uploaded. The stored files are deleted; the record of the versions stays."""
    access = Access(user)
    found = _document_or_404(access, document_id, minimum=EDIT)
    document = Document.objects.select_for_update().get(pk=found.pk, deleted_at__isnull=True)
    if access.level(document.folder_id) < MANAGE and document.created_by_id != user.pk:
        raise PermissionDenied()
    for version in document.versions.all():
        for file in links_of(policies.FILE_OWNER, version.pk):
            retire(file.pk, owner_type=policies.FILE_OWNER, owner_id=version.pk, actor=_actor(user))
    document.deleted_at = clock.now()
    document.deleted_by = user
    document.save(update_fields=["deleted_at", "deleted_by", "updated_at"])
    record(
        module=MODULE,
        action="document.delete",
        entity_type="document",
        entity_id=document.pk,
        actor=_actor(user),
        before={"title": document.title, "folder_id": document.folder_id},
    )


def documents_in(user: Any, folder_id: Any, q: str = "") -> QuerySet[Document]:
    access = Access(user)
    folder = folder_or_404(access, folder_id)
    if access.level(folder.pk) < OPEN:
        raise NotFound()  # the administration right shows the folder, never its documents
    found = Document.objects.filter(folder_id=folder.pk, deleted_at__isnull=True)
    if q.strip():
        found = found.filter(title__icontains=q.strip())
    return found.select_related("created_by", "created_by__employee")


def search(user: Any, q: str) -> QuerySet[Document]:
    """Documents with ``q`` in the title, in folders the caller may read."""
    if len(q.strip()) < 2:
        raise fail("q", "TOO_SHORT", "Type at least two characters.")
    access = Access(user)
    return (
        Document.objects.filter(
            deleted_at__isnull=True,
            folder_id__in=access.readable_ids(),
            title__icontains=q.strip(),
        )
        .select_related("folder", "created_by", "created_by__employee")
        .order_by("title", "id")
    )


def _version_of(document: Document, number: int | None) -> DocumentVersion:
    version = DocumentVersion.objects.filter(
        document=document, number=number or document.current_number
    ).first()
    if version is None:
        raise NotFound()
    return version


@requires_module(MODULE, FOLDERS)
def download(user: Any, document_id: Any, number: int | None, *, read_content: bool) -> Download:
    """The file of a version (the current one by default). Needs the view level: "open only" opens a
    document but never takes a copy. Downloads from a confidential folder are audited with who,
    what and which version."""
    access = Access(user)
    document = _document_or_404(access, document_id, minimum=VIEW)
    version = _version_of(document, number)
    with policies.download_allowed():
        found = open_for_download(str(version.file_id), user, read_content=read_content)
    if access.confidential(document.folder_id):
        record(
            module=MODULE,
            action="document.download",
            entity_type="document",
            entity_id=document.pk,
            actor=_actor(user),
            context={
                "version": version.number,
                "folder_id": str(document.folder_id),
                "title": document.title,
            },
        )
    return found


@requires_module(MODULE, FOLDERS)
def view(
    user: Any, document_id: Any, number: int | None, *, first_request: bool = True
) -> Download:
    """Open a version inside the application (any level that sees the document). Every open of a
    Documents file is an audit entry (``file.view``); a browser's follow-up byte ranges are not."""
    access = Access(user)
    document = _document_or_404(access, document_id)
    version = _version_of(document, number)
    with policies.download_allowed():
        found = open_for_view(str(version.file_id), user)
    if first_request:
        record(
            module=MODULE,
            action="file.view",
            entity_type="document",
            entity_id=document.pk,
            actor=_actor(user),
            context={
                "version": version.number,
                "folder_id": str(document.folder_id),
                "title": document.title,
                "level": policies.NAME.get(access.level(document.folder_id), ""),
            },
        )
    return found


def my_level(access: Access, folder_id: uuid.UUID) -> str:
    return policies.NAME.get(access.level(folder_id), "")


def inherited_from(access: Access, folder: Folder) -> Folder | None:
    governing = access.governing(folder.pk)
    return governing if governing is not None and governing.pk != folder.pk else None
