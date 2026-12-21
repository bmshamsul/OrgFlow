"""The storage seam. ``LocalDiskStorage`` keeps files under one directory; another backend only
has to implement ``FileStorage``."""

import os
import shutil
import tempfile
import uuid
from pathlib import Path
from typing import BinaryIO, Protocol

from django.conf import settings

COPY_CHUNK = 1024 * 1024


class StorageError(RuntimeError):
    pass


class FileStorage(Protocol):
    def save(self, key: str, content: bytes | BinaryIO) -> None: ...

    def read(self, key: str) -> bytes: ...

    def open(self, key: str) -> BinaryIO: ...

    def delete(self, key: str) -> None: ...

    def exists(self, key: str) -> bool: ...


class LocalDiskStorage:
    """Files below ``root``. Keys are validated and resolved, so a key can never leave the root."""

    def __init__(self, root: str | Path) -> None:
        self.root = Path(root)

    def _path(self, key: str) -> Path:
        if not key or key.startswith("/") or "\\" in key or "\x00" in key:
            raise StorageError("invalid storage key")
        root = self.root.resolve()
        path = (root / key).resolve()
        if root != path and root not in path.parents:
            raise StorageError("storage key escapes the storage directory")
        return path

    def save(self, key: str, content: bytes | BinaryIO) -> None:
        """Store bytes or a file-like object (copied in chunks, never read whole)."""
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o750)
        # Write to a temporary file in the same directory, then rename: a reader never sees a
        # partial file.
        fd, temporary = tempfile.mkstemp(dir=path.parent, prefix=".upload-")
        try:
            with os.fdopen(fd, "wb") as handle:
                if isinstance(content, bytes):
                    handle.write(content)
                else:
                    content.seek(0)
                    shutil.copyfileobj(content, handle, COPY_CHUNK)
            os.chmod(temporary, 0o640)
            os.replace(temporary, path)
        except BaseException:
            Path(temporary).unlink(missing_ok=True)
            raise

    def read(self, key: str) -> bytes:
        return self._path(key).read_bytes()

    def open(self, key: str) -> BinaryIO:
        """A read handle; the caller closes it."""
        return self._path(key).open("rb")

    def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)

    def exists(self, key: str) -> bool:
        return self._path(key).is_file()


def new_key(now_year: int, now_month: int) -> str:
    return f"{now_year:04d}/{now_month:02d}/{uuid.uuid4().hex}"


def storage() -> FileStorage:
    """The configured storage (``ORGFLOW_FILES_DIR``); read per call so tests can override it."""
    return LocalDiskStorage(settings.ORGFLOW_FILES_DIR)
