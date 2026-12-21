"""Who may do what with a folder and its documents.

A person's level on a folder (none, view, edit, manage) comes from the folder that governs it: the
folder itself when it has its own access, otherwise the nearest folder above that does (a top-level
folder always has its own). On the governing folder the level is the highest of:

- its owner: manage;
- a holder of the built-in Owner level: manage, on every folder, confidential ones included;
- somebody whose reporting line the folder's owner is below (the owner's manager, and that
  manager's manager, and so on): view;
- an access entry that names the person, one of their departments (their own department or one
  above it, so a department entry reaches its sub-departments), their branch, an access level they
  hold, or everyone;
- the department the folder is tied to: view, for that department's members.

Levels: open only opens a document in the application (a watermark names the viewer) and never
downloads, edits or deletes; view reads and downloads; edit also uploads documents and versions,
makes subfolders and changes documents; manage also changes the folder, its access and deletes
documents.
``documents.admin.manage`` lets a person see every folder and set its access. It never reads a
document: that needs a level, like for anybody else, and every access change is audited.
"""

import contextlib
import contextvars
import uuid
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError

from orgflow.modules.accounts.interface import active_users_for_employees, holds_owner, resolve
from orgflow.modules.documents.models import Document, DocumentVersion, Folder, FolderAccess
from orgflow.modules.organization.interface import ancestor_ids
from orgflow.modules.people.interface import reports_of

MODULE = "documents"
FOLDERS = "documents.folders"
SHARING = "documents.sharing"
FOLDER_CREATE = "documents.folder.create"
UPLOAD = "documents.document.upload"
ADMIN = "documents.admin.manage"
FILE_PURPOSE = "documents.file"
FILE_OWNER = "documents.version"

# OPEN is the lowest level that sees a folder or a document at all; VIEW also downloads.
NONE, OPEN, VIEW, EDIT, MANAGE = 0, 1, 2, 3, 4
RANK = {"view_only": OPEN, "view": VIEW, "edit": EDIT, "manage": MANAGE}
NAME = {OPEN: "view_only", VIEW: "view", EDIT: "edit", MANAGE: "manage"}

# Set while the documents download service reads a file, so that the generic file route cannot
# be used to read a confidential document without the audit entry.
_via_documents = contextvars.ContextVar("orgflow_documents_download", default=False)


@contextlib.contextmanager
def download_allowed() -> Iterator[None]:
    token = _via_documents.set(True)
    try:
        yield
    finally:
        _via_documents.reset(token)


def holds(user: Any, code: str) -> bool:
    return not resolve(user, code).empty


@dataclass
class Access:
    """The folder tree and the access entries, read once, and one person's identity."""

    user: Any
    _tree: dict[uuid.UUID, Folder] | None = None
    _entries: dict[uuid.UUID, list[FolderAccess]] | None = None
    _who: dict[str, Any] | None = None
    _levels: dict[uuid.UUID, int] = field(default_factory=dict)
    _owner: bool | None = None
    _below: set[uuid.UUID] | None = None

    @property
    def tree(self) -> dict[uuid.UUID, Folder]:
        if self._tree is None:
            self._tree = {f.pk: f for f in Folder.objects.all()}
        return self._tree

    @property
    def entries(self) -> dict[uuid.UUID, list[FolderAccess]]:
        if self._entries is None:
            found: dict[uuid.UUID, list[FolderAccess]] = {}
            for row in FolderAccess.objects.all():
                found.setdefault(row.folder_id, []).append(row)
            self._entries = found
        return self._entries

    @property
    def who(self) -> dict[str, Any]:
        if self._who is None:
            employee = getattr(self.user, "employee", None)
            if employee is not None and employee.status != "active":
                employee = None
            chain: set[uuid.UUID] = set()
            if employee is not None and employee.department_id is not None:
                chain = {employee.department_id, *ancestor_ids(employee.department_id)}
            self._who = {
                "departments": chain,
                "branch": employee.branch_id if employee is not None else None,
                "roles": set(
                    self.user.role_assignments.filter(role__is_active=True).values_list(
                        "role_id", flat=True
                    )
                ),
            }
        return self._who

    @property
    def is_owner(self) -> bool:
        if self._owner is None:
            self._owner = holds_owner(self.user)
        return self._owner

    @property
    def below(self) -> set[uuid.UUID]:
        """Ids of the accounts of everybody below this person in the reporting line (two queries,
        once per ``Access``). Somebody who left, or has no account, owns nothing that counts."""
        if self._below is None:
            found: set[uuid.UUID] = set()
            employee = getattr(self.user, "employee", None)
            if employee is not None and employee.status == "active":
                ids = reports_of(employee.pk)
                if ids:
                    found = {u.pk for u in active_users_for_employees(ids)}
            self._below = found
        return self._below

    def governing(self, folder_id: uuid.UUID) -> Folder | None:
        """The folder whose access applies to ``folder_id``."""
        seen: set[uuid.UUID] = set()
        current = self.tree.get(folder_id)
        while current is not None and current.pk not in seen:
            seen.add(current.pk)
            if current.parent_id is None or current.access_mode == Folder.Mode.OWN:
                return current
            current = self.tree.get(current.parent_id)
        return current

    def level(self, folder_id: uuid.UUID) -> int:
        if folder_id in self._levels:
            return self._levels[folder_id]
        found = self.governing(folder_id)
        best = NONE
        if found is not None:
            best = self._level_on(found)
        self._levels[folder_id] = best
        return best

    def _level_on(self, folder: Folder) -> int:
        user, who = self.user, self.who
        if folder.owner_id == user.pk or self.is_owner:
            return MANAGE
        best = VIEW if folder.owner_id in self.below else NONE
        if folder.department_id is not None and folder.department_id in who["departments"]:
            best = max(best, VIEW)
        for row in self.entries.get(folder.pk, []):
            match = (
                row.subject_kind == FolderAccess.Kind.EVERYONE
                or (row.subject_kind == FolderAccess.Kind.USER and row.subject_id == user.pk)
                or (
                    row.subject_kind == FolderAccess.Kind.DEPARTMENT
                    and row.subject_id in who["departments"]
                )
                or (
                    row.subject_kind == FolderAccess.Kind.BRANCH
                    and who["branch"] is not None
                    and row.subject_id == who["branch"]
                )
                or (row.subject_kind == FolderAccess.Kind.ROLE and row.subject_id in who["roles"])
            )
            if match:
                best = max(best, RANK[row.level])
        return best

    def confidential(self, folder_id: uuid.UUID) -> bool:
        """The folder or any folder above it is confidential."""
        seen: set[uuid.UUID] = set()
        current = self.tree.get(folder_id)
        while current is not None and current.pk not in seen:
            if current.is_confidential:
                return True
            seen.add(current.pk)
            current = self.tree.get(current.parent_id) if current.parent_id else None
        return False

    def path(self, folder_id: uuid.UUID) -> list[Folder]:
        """The folders from the top to ``folder_id``."""
        chain: list[Folder] = []
        seen: set[uuid.UUID] = set()
        current = self.tree.get(folder_id)
        while current is not None and current.pk not in seen:
            seen.add(current.pk)
            chain.append(current)
            current = self.tree.get(current.parent_id) if current.parent_id else None
        return list(reversed(chain))

    def readable_ids(self) -> list[uuid.UUID]:
        return [pk for pk in self.tree if self.level(pk) >= OPEN]

    def is_admin(self) -> bool:
        return holds(self.user, ADMIN)

    def may_set_access(self, folder_id: uuid.UUID) -> bool:
        return self.is_admin() or self.level(folder_id) >= MANAGE


# --- files --------------------------------------------------------------------------------------


def _version(owner_id: str) -> DocumentVersion | None:
    try:
        return (
            DocumentVersion.objects.select_related("document")
            .filter(pk=uuid.UUID(str(owner_id)))
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _open_file(user: Any, owner_type: str, owner_id: str, minimum: int) -> bool:
    if owner_type != FILE_OWNER:
        return False
    found = _version(owner_id)
    if found is None or found.document.deleted_at is not None:
        return False
    access = Access(user)
    folder_id = found.document.folder_id
    if access.level(folder_id) < minimum:
        return False
    return not access.confidential(folder_id) or _via_documents.get()


def can_read_file(user: Any, owner_type: str, owner_id: str) -> bool:
    """A file follows its document's folder (BR-91). A confidential folder's files are read only
    through the documents routes, which leave the audit entry. "Open only" may open it."""
    return _open_file(user, owner_type, owner_id, OPEN)


def can_download_file(user: Any, owner_type: str, owner_id: str) -> bool:
    """Taking a copy needs the view level: "open only" never does."""
    return _open_file(user, owner_type, owner_id, VIEW)


def can_attach_to(user: Any, owner_type: str, owner_id: str) -> bool:
    """Only the person who uploaded the version, with edit access to the folder."""
    if owner_type != FILE_OWNER:
        return False
    found = _version(owner_id)
    return (
        found is not None
        and found.uploaded_by_id == user.pk
        and found.document.deleted_at is None
        and Access(user).level(found.document.folder_id) >= EDIT
    )


def live_documents(access: Access) -> Any:
    return Document.objects.filter(deleted_at__isnull=True, folder_id__in=access.readable_ids())
