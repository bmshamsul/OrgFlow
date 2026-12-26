"""Upload, link, authorize, download and purge (BR-90 to BR-92)."""

import datetime as dt
import hashlib
import io
import os
import re
import uuid
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any, BinaryIO

from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Count, Sum

from orgflow.common import clock
from orgflow.common.errors import (
    NotFound,
    NotPreviewable,
    PayloadTooLarge,
    PermissionDenied,
    UploadLimitReached,
    ValidationFailed,
)
from orgflow.common.preview import is_previewable
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.files.models import FileLink, FileObject
from orgflow.modules.files.policies import FileAccessPolicy, policy_for
from orgflow.modules.files.sniff import ALL_KINDS, FileKind, sniff_stream
from orgflow.modules.files.storage import new_key, storage
from orgflow.modules.modules.interface import Consumer, check_consumer, current, ensure_enabled

MODULE = "files"
ENTITY = "file"
PURGE_AFTER_HOURS = 24
_NAME_CHARS = re.compile(r"[^\w .()\-]", re.UNICODE)


def _error(field: str, code: str, message: str) -> dict[str, str]:
    return {"field": field, "code": code, "message": message}


def allowed_kinds() -> tuple[FileKind, ...]:
    allowed = set(settings.ORGFLOW_FILES_ALLOWED_TYPES)
    return tuple(k for k in ALL_KINDS if k.key in allowed)


def safe_filename(name: str, kind: FileKind) -> str:
    """A display and download name that cannot break out of a header or a path."""
    base = re.split(r"[\\/]", name or "")[-1]
    base = _NAME_CHARS.sub("_", base).strip(" .")[:100]
    stem, dot, extension = base.rpartition(".")
    if not dot or extension.lower() not in kind.extensions:
        stem = base if not dot else stem or base
        base = f"{stem or 'file'}.{kind.extensions[0]}"
    return base


def _megabytes(size: int) -> str:
    return f"{size / (1024 * 1024):g} MB" if size >= 1024 * 1024 else f"{size // 1024} KB"


def _extension_matches(name: str, kind: FileKind) -> bool:
    _, dot, extension = (name or "").rpartition(".")
    return not dot or extension.lower() in kind.extensions


def _policy(purpose: str) -> FileAccessPolicy:
    registry = current().registry
    if registry.purpose_owner(purpose) is None or (found := policy_for(purpose)) is None:
        raise ValidationFailed(
            details=[_error("purpose", "UNKNOWN_PURPOSE", "This kind of file is not accepted.")]
        )
    return found


_HASH_CHUNK = 1024 * 1024


def _measure(content: bytes | BinaryIO) -> tuple[BinaryIO, int]:
    """A seekable handle for ``content`` and its size, without reading it."""
    if isinstance(content, bytes):
        handle: BinaryIO = io.BytesIO(content)
        return handle, len(content)
    content.seek(0, os.SEEK_END)
    size = content.tell()
    content.seek(0)
    return content, size


def _sha256(handle: BinaryIO) -> str:
    digest = hashlib.sha256()
    handle.seek(0)
    while chunk := handle.read(_HASH_CHUNK):
        digest.update(chunk)
    handle.seek(0)
    return digest.hexdigest()


def upload(*, user: Any, purpose: str, filename: str, content: bytes | BinaryIO) -> FileObject:
    """Store ``content`` (bytes, or a seekable file such as Django's spooled upload, which is
    processed in chunks and never held whole) for ``purpose``. The purpose's module and feature
    must be enabled (consumer gate) and the user must hold the purpose's attach permission."""
    policy = _policy(purpose)
    check_consumer("files", Consumer(policy.module, policy.feature, purpose))
    if policy.attach_permission is None:
        if policy.can_upload is None:
            raise PermissionDenied()
    elif not current().permissions.has_permission(user, policy.attach_permission):
        raise PermissionDenied()
    if policy.can_upload is not None and not policy.can_upload(user):
        raise PermissionDenied()
    handle, size = _measure(content)
    if size > settings.ORGFLOW_FILES_MAX_BYTES:
        limit = _megabytes(settings.ORGFLOW_FILES_MAX_BYTES)
        raise PayloadTooLarge(f"The file is larger than the allowed size of {limit}.")
    if not size:
        raise ValidationFailed(details=[_error("file", "EMPTY", "The file is empty.")])
    kind = sniff_stream(handle)
    accepted = tuple(k for k in allowed_kinds() if policy.allow_media or not k.media)
    if kind is None or kind not in accepted:
        raise ValidationFailed(
            details=[
                _error(
                    "file",
                    "TYPE_NOT_ALLOWED",
                    "Allowed files: " + ", ".join(k.key.upper() for k in accepted) + ".",
                )
            ]
        )
    if not _extension_matches(filename, kind):
        raise ValidationFailed(
            details=[_error("file", "TYPE_MISMATCH", "The file name does not match its content.")]
        )
    now = clock.now()
    _check_unattached_limit(user, size, now)
    key = new_key(now.year, now.month)
    with transaction.atomic():
        row = FileObject.objects.create(
            storage_key=key,
            original_name=safe_filename(filename, kind),
            content_type=kind.content_type,
            size=size,
            sha256=_sha256(handle),
            purpose=purpose,
            uploaded_by_id=user.pk,
        )
        record(
            module=MODULE,
            action="file.upload",
            entity_type=ENTITY,
            entity_id=row.pk,
            actor=Actor(user_id=user.pk),
            after={"name": row.original_name, "size": row.size, "type": row.content_type},
            context={"purpose": purpose, "sha256": row.sha256},
            sensitive_fields=("name",),
        )
        # Bytes last: if the store fails the row rolls back.
        storage().save(key, handle)
    return row


def upload_public(
    *,
    purpose: str,
    filename: str,
    content: bytes | BinaryIO,
    owner_module: str,
    owner_type: str,
    owner_id: Any,
) -> FileObject:
    """Store a file sent by somebody with no account (an applicant's CV) and attach it to a
    record in one step. Only a purpose whose policy names ``public_kinds`` accepts this; the kind
    is decided from the content (never from the name or the sent type), the size is capped by the
    policy, and the file has no uploader: nobody can read it except through the owner's policy for
    the record. The caller has already checked the record and its own rate limits."""
    policy = _policy(purpose)
    if not policy.public_kinds or policy.module != owner_module:
        raise PermissionDenied()
    check_consumer("files", Consumer(policy.module, policy.feature, purpose))
    handle, size = _measure(content)
    limit = policy.public_max_bytes or settings.ORGFLOW_FILES_MAX_BYTES
    if size > limit:
        raise PayloadTooLarge(f"The file is larger than the allowed size of {_megabytes(limit)}.")
    if not size:
        raise ValidationFailed(details=[_error("file", "EMPTY", "The file is empty.")])
    kind = sniff_stream(handle)
    accepted = tuple(k for k in allowed_kinds() if k.key in policy.public_kinds)
    if kind is None or kind not in accepted:
        raise ValidationFailed(
            details=[
                _error(
                    "file",
                    "TYPE_NOT_ALLOWED",
                    "Allowed files: " + ", ".join(k.key.upper() for k in accepted) + ".",
                )
            ]
        )
    if not _extension_matches(filename, kind):
        raise ValidationFailed(
            details=[_error("file", "TYPE_MISMATCH", "The file name does not match its content.")]
        )
    now = clock.now()
    key = new_key(now.year, now.month)
    with transaction.atomic():
        row = FileObject.objects.create(
            storage_key=key,
            original_name=safe_filename(filename, kind),
            content_type=kind.content_type,
            size=size,
            sha256=_sha256(handle),
            purpose=purpose,
            uploaded_by=None,
        )
        FileLink.objects.create(
            file=row,
            owner_module=owner_module,
            owner_type=owner_type,
            owner_id=str(owner_id),
            purpose=purpose,
        )
        record(
            module=MODULE,
            action="file.upload",
            entity_type=ENTITY,
            entity_id=row.pk,
            actor=SYSTEM_ACTOR,
            after={"name": row.original_name, "size": row.size, "type": row.content_type},
            context={"purpose": purpose, "sha256": row.sha256, "public": True},
            sensitive_fields=("name",),
        )
        storage().save(key, handle)
    return row


def _check_unattached_limit(user: Any, size: int, now: dt.datetime) -> None:
    """A person cannot pile up uploads that are never attached: at most
    ``ORGFLOW_FILES_UNATTACHED_MAX_COUNT`` files or ``ORGFLOW_FILES_UNATTACHED_MAX_BYTES`` bytes
    waiting within the purge window. Attached files do not count."""
    since = now - dt.timedelta(hours=PURGE_AFTER_HOURS)
    waiting = FileObject.objects.filter(
        uploaded_by_id=user.pk,
        created_at__gte=since,
        links__isnull=True,
        status=FileObject.Status.ACTIVE,
    ).aggregate(count=Count("pk"), total=Sum("size"))
    count, total = waiting["count"] or 0, waiting["total"] or 0
    if (
        count >= settings.ORGFLOW_FILES_UNATTACHED_MAX_COUNT
        or total + size > settings.ORGFLOW_FILES_UNATTACHED_MAX_BYTES
    ):
        raise UploadLimitReached(
            "You have too many files waiting to be attached. Attach or wait a day for the "
            "unused ones to be removed."
        )


def link(
    file_id: uuid.UUID | str,
    *,
    user: Any,
    owner_module: str,
    owner_type: str,
    owner_id: Any,
    purpose: str,
) -> FileLink:
    """Attach an unlinked file to a record of ``owner_module`` (called by that module's service,
    in its transaction). Only the uploader may attach a file, once, and only for its purpose."""
    policy = _policy(purpose)
    if policy.module != owner_module:
        raise ValidationFailed(
            details=[
                _error("attachment_file_id", "WRONG_PURPOSE", "This file cannot be attached here.")
            ]
        )
    check_consumer("files", Consumer(owner_module, policy.feature, purpose))
    try:
        row = FileObject.objects.select_for_update().get(pk=file_id, status="active")
    except (FileObject.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise ValidationFailed(
            details=[_error("attachment_file_id", "NOT_FOUND", "The attachment was not found.")]
        ) from None
    if row.uploaded_by_id != user.pk or row.purpose != purpose or row.links.exists():
        raise ValidationFailed(
            details=[_error("attachment_file_id", "NOT_FOUND", "The attachment was not found.")]
        )
    if not policy.can_attach_to(user, owner_type, str(owner_id)):
        raise ValidationFailed(
            details=[
                _error("attachment_file_id", "WRONG_PURPOSE", "This file cannot be attached here.")
            ]
        )
    return FileLink.objects.create(
        file=row,
        owner_module=owner_module,
        owner_type=owner_type,
        owner_id=str(owner_id),
        purpose=purpose,
    )


def is_attachable(file_id: uuid.UUID | str, *, user: Any, purpose: str) -> bool:
    """Whether ``user`` may still attach this upload for ``purpose`` (dry-run checks; ``link``
    stays the authority at save time)."""
    try:
        row = FileObject.objects.get(pk=file_id, status="active")
    except (FileObject.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        return False
    return row.uploaded_by_id == user.pk and row.purpose == purpose and not row.links.exists()


def retire(
    file_id: uuid.UUID | str,
    *,
    owner_type: str,
    owner_id: Any,
    actor: Actor = SYSTEM_ACTOR,
) -> bool:
    """Detach a file from a record that no longer shows it (a replaced or cleared value). The file
    is marked purged, so nobody can download it any more, and its content is deleted once the
    transaction commits. Returns False when the file is not linked to that record or is shared with
    another record (then only this link is removed)."""
    try:
        row = FileObject.objects.select_for_update().get(pk=file_id, status="active")
    except (FileObject.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        return False
    links = list(row.links.select_for_update())
    mine = [
        item for item in links if item.owner_type == owner_type and item.owner_id == str(owner_id)
    ]
    if not mine:
        return False
    for item in mine:
        item.delete()
    if len(mine) < len(links):
        return True
    row.status = FileObject.Status.PURGED
    row.save(update_fields=["status", "updated_at"])
    record(
        module=MODULE,
        action="file.retire",
        entity_type=ENTITY,
        entity_id=row.pk,
        actor=actor,
        before={"name": row.original_name, "size": row.size},
        context={"owner_type": owner_type, "reason": "replaced or cleared"},
        sensitive_fields=("name",),
    )
    key = row.storage_key
    transaction.on_commit(lambda: storage().delete(key))
    return True


def links_of(owner_type: str, owner_id: Any) -> list[FileObject]:
    rows = FileLink.objects.filter(owner_type=owner_type, owner_id=str(owner_id)).select_related(
        "file"
    )
    return [r.file for r in rows if r.file.status == "active"]


def links_of_many(owner_type: str, owner_ids: Iterable[Any]) -> dict[str, list[FileObject]]:
    """The active files of several records at once (one query), keyed by the owner id."""
    ids = [str(i) for i in owner_ids]
    found: dict[str, list[FileObject]] = {i: [] for i in ids}
    rows = FileLink.objects.filter(owner_type=owner_type, owner_id__in=ids).select_related("file")
    for row in rows:
        if row.file.status == "active":
            found[row.owner_id].append(row.file)
    return found


def _may(file: FileObject, user: Any, download: bool) -> bool:
    links = list(file.links.all())
    if not links:
        if file.uploaded_by_id != user.pk:
            return False
        # The uploader's own unattached file follows its purpose's module and feature too.
        own = policy_for(file.purpose)
        if own is not None:
            ensure_enabled(own.module, own.feature)
        return True
    for item in links:
        policy = policy_for(item.purpose)
        if policy is None:
            continue
        if not policy.can_read(user, item.owner_type, item.owner_id):
            continue
        if (
            download
            and policy.can_download is not None
            and not policy.can_download(user, item.owner_type, item.owner_id)
        ):
            continue
        ensure_enabled(policy.module, policy.feature)
        return True
    return False


def may_read(file: FileObject, user: Any) -> bool:
    """BR-91, the right to open (view) a file. Unlinked files: only the uploader. Linked files: the
    owner's policy for the record. The owner module must be enabled, but that is only said to
    people who may read the file: anyone else gets "not found" whether or not the file exists."""
    return _may(file, user, False)


def may_download(file: FileObject, user: Any) -> bool:
    """The right to take a copy. Equal to ``may_read`` unless the owner's policy narrows it
    (Documents' "open only" level)."""
    return _may(file, user, True)


@dataclass(frozen=True)
class Download:
    """A file the person may fetch. ``content`` is filled only when asked for (small files, tests,
    internal readers); responses use ``open()`` and stream."""

    file: FileObject
    content: bytes = b""

    def open(self) -> BinaryIO:
        """A read handle on the stored bytes; the caller closes it."""
        return storage().open(self.file.storage_key)


def _found(file_id: str, user: Any, allowed: Any) -> FileObject:
    try:
        file = FileObject.objects.get(pk=file_id, status="active")
    except (FileObject.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("File not found.") from None
    if not allowed(file, user):
        raise NotFound("File not found.")
    if not storage().exists(file.storage_key):
        raise NotFound("File not found.")
    return file


# Files that hold personal, medical or pay data: every time someone opens or downloads one, a
# security audit entry says who and which (permission audit 2026-12-26, F10). The person who
# uploaded the file reading it again is not recorded. Documents audits its own downloads.
AUDITED_READ_PURPOSES = frozenset(
    {
        "hr.document",
        "hr.field_file",
        "hr.request_document",
        "hr.onboarding_evidence",
        "leave.attachment",
        "payroll.import",
        "payroll.payslip",
        "payroll.payslip_pdf",
        "payroll.settlement_pdf",
        "recruitment.cv",
        "recruitment.offer_letter",
    }
)


def audit_read(file: FileObject, user: Any, action: str) -> None:
    """Record that ``user`` opened (``file.view``) or downloaded (``file.download``) ``file``."""
    if file.purpose not in AUDITED_READ_PURPOSES or file.uploaded_by_id == getattr(
        user, "pk", None
    ):
        return
    record(
        module=MODULE,
        action=action,
        entity_type=ENTITY,
        entity_id=file.pk,
        actor=Actor(user_id=user.pk),
        context={"purpose": file.purpose, "name_length": len(file.original_name)},
        security=True,
    )


def open_for_download(file_id: str, user: Any, *, read_content: bool = True) -> Download:
    file = _found(file_id, user, may_download)
    return Download(file, storage().read(file.storage_key) if read_content else b"")


def open_for_view(file_id: str, user: Any) -> Download:
    """The file a person may open in the application. Access is decided first (so a
    stranger learns nothing about the type), then the type: only the preview allow-list is shown."""
    file = _found(file_id, user, may_read)
    if not is_previewable(file.content_type):
        raise NotPreviewable()
    return Download(file)


def read_trusted(file_id: uuid.UUID | str, *, purpose: str) -> bytes | None:
    """The bytes of an active file of ``purpose`` for a service that renders it on behalf of
    everybody (a logo printed on a quotation): no user is asked, so the caller must have decided
    that the content may be shown. ``None`` when the file is missing or of another purpose."""
    try:
        file = FileObject.objects.get(pk=file_id, status="active", purpose=purpose)
    except (FileObject.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        return None
    if not storage().exists(file.storage_key):
        return None
    return storage().read(file.storage_key)


def purge_unlinked(*, older_than_hours: int = PURGE_AFTER_HOURS) -> int:
    """Delete uploads that were never attached to a record. Safe to run any time."""
    cutoff = clock.now() - dt.timedelta(hours=older_than_hours)
    removed = 0
    ids = list(
        FileObject.objects.filter(
            created_at__lt=cutoff, links__isnull=True, status=FileObject.Status.ACTIVE
        ).values_list("pk", flat=True)
    )
    for pk in ids:
        with transaction.atomic():
            row = FileObject.objects.select_for_update(skip_locked=True).filter(pk=pk).first()
            if row is None or row.links.exists():
                continue
            record(
                module=MODULE,
                action="file.purge",
                entity_type=ENTITY,
                entity_id=row.pk,
                actor=SYSTEM_ACTOR,
                before={"name": row.original_name, "size": row.size},
                sensitive_fields=("name",),
                context={"reason": "never attached"},
            )
            key = row.storage_key
            row.delete()
        storage().delete(key)
        removed += 1
    return removed
