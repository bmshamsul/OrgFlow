"""Public interface of the ``files`` platform service. Consumers register a ``FileAccessPolicy``
per purpose, link uploaded files to their records and list them; nothing else is public."""

from orgflow.modules.files.policies import FileAccessPolicy, register_policy
from orgflow.modules.files.services import (
    PURGE_AFTER_HOURS,
    link,
    links_of,
    links_of_many,
    may_read,
    purge_unlinked,
)
from orgflow.modules.files.storage import FileStorage, LocalDiskStorage, storage

__all__ = [
    "PURGE_AFTER_HOURS",
    "FileAccessPolicy",
    "FileStorage",
    "LocalDiskStorage",
    "link",
    "links_of",
    "links_of_many",
    "may_read",
    "purge_unlinked",
    "register_policy",
    "storage",
]
