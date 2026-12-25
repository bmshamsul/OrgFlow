"""Public interface of the ``files`` platform service. Consumers register a ``FileAccessPolicy``
per purpose, link uploaded files to their records and list them; nothing else is public."""

from orgflow.modules.files.policies import FileAccessPolicy, register_policy
from orgflow.modules.files.services import (
    PURGE_AFTER_HOURS,
    Download,
    is_attachable,
    link,
    links_of,
    links_of_many,
    may_download,
    may_read,
    open_for_download,
    open_for_view,
    purge_unlinked,
    read_trusted,
    retire,
    upload,
    upload_public,
)
from orgflow.modules.files.storage import FileStorage, LocalDiskStorage, storage
from orgflow.modules.files.viewing import attachment_response, is_first_request, view_response

__all__ = [
    "PURGE_AFTER_HOURS",
    "Download",
    "FileAccessPolicy",
    "FileStorage",
    "LocalDiskStorage",
    "attachment_response",
    "is_attachable",
    "is_first_request",
    "link",
    "links_of",
    "links_of_many",
    "may_download",
    "may_read",
    "open_for_download",
    "open_for_view",
    "purge_unlinked",
    "read_trusted",
    "register_policy",
    "retire",
    "storage",
    "upload",
    "upload_public",
    "view_response",
]
