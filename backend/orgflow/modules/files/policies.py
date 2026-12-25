"""File access policies: how a consuming module decides who may attach and read its files.

A module registers one policy per purpose it declares in its manifest
(``consumes={"files": ("leave.attachment",)}``). The ``files`` module never knows what a record is;
it asks the owner (BR-91: a file inherits the access rules of the record it is attached to).
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from orgflow.modules.modules.interface import current


@dataclass(frozen=True)
class FileAccessPolicy:
    module: str
    feature: str | None
    # Permission a user needs to upload a file for this purpose. ``None``: any signed-in user, but
    # then ``can_upload`` must say who (self-service uploads, for example a document HR asked an
    # employee for).
    attach_permission: str | None
    # (user, owner_type, owner_id) -> may this user read the file of that record?
    can_read: Callable[[Any, str, str], bool]
    # (user, owner_type, owner_id) -> may this user attach files to that record?
    can_attach_to: Callable[[Any, str, str], bool]
    # (user) -> may this user upload a file for this purpose at all? Checked besides the permission.
    can_upload: Callable[[Any], bool] | None = None
    # (user, owner_type, owner_id) -> may this user DOWNLOAD the file of that record? ``None``:
    # whoever may read it may also download it (every module except Documents' "open only"
    # level). It is asked only after ``can_read`` said yes, so it can only narrow.
    can_download: Callable[[Any, str, str], bool] | None = None
    # May GIF, video and audio files be uploaded for this purpose? Deliberately narrow purposes
    # (payroll imports, payslips) say no.
    allow_media: bool = True
    # Kinds (``FileKind.key``) a person with NO account may upload for this purpose through
    # ``upload_public`` (the careers page: CVs). Empty: no public upload. ``public_max_bytes`` is
    # the size limit that applies to such uploads.
    public_kinds: tuple[str, ...] = ()
    public_max_bytes: int | None = None


_policies: dict[str, FileAccessPolicy] = {}


def register_policy(purpose: str, policy: FileAccessPolicy) -> None:
    owner = current().registry.purpose_owner(purpose)
    if owner != ("files", policy.module):
        raise ValueError(f"purpose {purpose!r} is not registered by module {policy.module!r}")
    _policies[purpose] = policy


def policy_for(purpose: str) -> FileAccessPolicy | None:
    return _policies.get(purpose)


def registered_purposes() -> frozenset[str]:
    return frozenset(_policies)
