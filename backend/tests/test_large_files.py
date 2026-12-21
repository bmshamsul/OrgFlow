"""Large files (100 MB limit): uploads are processed from the spooled file in chunks, and the
in-app view and downloads read only what they send."""

import hashlib
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any, BinaryIO

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from orgflow.modules.files import services
from orgflow.modules.files.models import FileObject
from orgflow.modules.files.sniff import sniff_stream
from orgflow.modules.files.storage import LocalDiskStorage, new_key, storage
from tests.leave_world import LeaveWorld, V

pytestmark = pytest.mark.django_db
MB = 1024 * 1024
PURPOSE = "leave.attachment"


def big_pdf(size: int) -> bytes:
    head = b"%PDF-1.4\n"
    return (head + bytes(range(256)) * (size // 256 + 1))[:size]


def post(lw: LeaveWorld, content: bytes, name: str = "big.pdf") -> Any:
    lw.grant("dina", ("leave.application.apply", "own"))
    return lw.client("dina").post(
        f"{V}files",
        {
            "file": SimpleUploadedFile(name, content, content_type="application/pdf"),
            "purpose": PURPOSE,
        },
        format="multipart",
    )


def streamed(response: Any) -> bytes:
    return b"".join(response.streaming_content)


class Reads:
    """Counts the bytes read from storage handles and flags a whole-file ``read``."""

    def __init__(self) -> None:
        self.bytes = 0
        self.whole_reads = 0


@contextmanager
def spy_on_storage(monkeypatch: pytest.MonkeyPatch) -> Iterator[Reads]:
    reads = Reads()
    real_open, real_read = LocalDiskStorage.open, LocalDiskStorage.read

    class Handle:
        def __init__(self, inner: BinaryIO) -> None:
            self.inner = inner

        def read(self, size: int = -1) -> bytes:
            if size is None or size < 0:
                reads.whole_reads += 1
            data = self.inner.read(size)
            reads.bytes += len(data)
            return data

        def __getattr__(self, name: str) -> Any:
            return getattr(self.inner, name)

    def spying_open(self: LocalDiskStorage, key: str) -> Any:
        return Handle(real_open(self, key))

    def spying_read(self: LocalDiskStorage, key: str) -> bytes:
        reads.whole_reads += 1
        return real_read(self, key)

    monkeypatch.setattr(LocalDiskStorage, "open", spying_open)
    monkeypatch.setattr(LocalDiskStorage, "read", spying_read)
    yield reads


def test_a_30_mb_upload_is_stored_from_the_spooled_file(
    lw: LeaveWorld, files_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    content = big_pdf(30 * MB)
    seen: list[type] = []
    real_save = LocalDiskStorage.save

    def save(self: LocalDiskStorage, key: str, data: Any) -> None:
        seen.append(type(data))
        real_save(self, key, data)

    monkeypatch.setattr(LocalDiskStorage, "save", save)
    response = post(lw, content)
    assert response.status_code == 201, response.content
    row = FileObject.objects.get()
    assert row.size == len(content) and row.sha256 == hashlib.sha256(content).hexdigest()
    assert row.content_type == "application/pdf"
    assert storage().read(row.storage_key) == content
    assert seen and seen[0] is not bytes  # copied from the file, never held as one bytes object


def test_the_default_limit_is_100_mb(settings: Any) -> None:
    assert settings.ORGFLOW_FILES_MAX_BYTES == 100 * MB
    assert settings.ORGFLOW_FILES_UNATTACHED_MAX_BYTES >= 500 * MB


def test_an_over_limit_upload_is_refused_with_the_size_in_the_message(
    lw: LeaveWorld, settings: Any
) -> None:
    settings.ORGFLOW_FILES_MAX_BYTES = 5 * MB
    response = post(lw, big_pdf(6 * MB))
    assert response.status_code == 413
    assert "larger than the allowed size of 5 MB" in response.json()["error"]["message"]
    assert not FileObject.objects.exists()


def test_the_service_still_takes_plain_bytes(lw: LeaveWorld) -> None:
    lw.grant("dina", ("leave.application.apply", "own"))
    row = services.upload(
        user=lw.user("dina"), purpose=PURPOSE, filename="a.pdf", content=big_pdf(2048)
    )
    assert row.size == 2048


def test_streaming_sniffer_checks_text_and_office_without_loading_them(tmp_path: Path) -> None:
    import io

    from orgflow.modules.files.sniff import TXT

    assert sniff_stream(io.BytesIO(("é" * 100_000).encode())) is TXT  # a character may span chunks
    assert sniff_stream(io.BytesIO(b"a" * 70_000 + b"\x00")) is None
    assert sniff_stream(io.BytesIO(b"a" * 70_000 + b"\xff")) is None
    assert sniff_stream(io.BytesIO(b"")) is None


def planted(lw: LeaveWorld, content: bytes, content_type: str = "video/mp4") -> FileObject:
    key = new_key(2031, 1)
    storage().save(key, content)
    return FileObject.objects.create(
        storage_key=key,
        original_name="clip.mp4",
        content_type=content_type,
        size=len(content),
        sha256=hashlib.sha256(content).hexdigest(),
        purpose=PURPOSE,
        uploaded_by=lw.user("dina"),
    )


def test_a_range_of_a_large_file_reads_only_that_span(
    lw: LeaveWorld, files_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lw.grant("dina", ("leave.application.apply", "own"))
    content = big_pdf(30 * MB)
    found = planted(lw, content)
    client = lw.client("dina")
    url = f"{V}files/{found.pk}/view"
    with spy_on_storage(monkeypatch) as reads:
        part = client.get(url, HTTP_RANGE=f"bytes={20 * MB}-{20 * MB + 99}")
        assert part.status_code == 206 and part.content == content[20 * MB : 20 * MB + 100]
        assert part["Content-Range"] == f"bytes {20 * MB}-{20 * MB + 99}/{len(content)}"
        assert reads.bytes == 100 and reads.whole_reads == 0
    with spy_on_storage(monkeypatch) as reads:
        tail = client.get(url, HTTP_RANGE="bytes=-10")
        assert tail.status_code == 206 and tail.content == content[-10:]
        assert reads.bytes == 10 and reads.whole_reads == 0


def test_a_large_span_is_streamed_in_chunks(
    lw: LeaveWorld, files_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lw.grant("dina", ("leave.application.apply", "own"))
    content = big_pdf(30 * MB)
    found = planted(lw, content)
    with spy_on_storage(monkeypatch) as reads:
        response = lw.client("dina").get(f"{V}files/{found.pk}/view", HTTP_RANGE="bytes=1000-")
        assert response.status_code == 206 and response.streaming
        assert response["Content-Length"] == str(len(content) - 1000)
        assert streamed(response) == content[1000:]
        assert reads.whole_reads == 0


def test_downloads_stream_without_the_accel_prefix_and_hand_over_with_it(
    lw: LeaveWorld, files_dir: Path, settings: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    lw.grant("dina", ("leave.application.apply", "own"))
    content = big_pdf(10 * MB)
    found = planted(lw, content, "application/pdf")
    client, url = lw.client("dina"), f"{V}files/{found.pk}"
    settings.ORGFLOW_FILES_ACCEL_PREFIX = ""
    with spy_on_storage(monkeypatch) as reads:
        response = client.get(url)
        assert response.status_code == 200 and response.streaming
        assert response["Content-Length"] == str(len(content))
        assert response["Content-Disposition"].startswith("attachment")
        assert streamed(response) == content
        assert reads.whole_reads == 0
    settings.ORGFLOW_FILES_ACCEL_PREFIX = "/protected-files"
    with spy_on_storage(monkeypatch) as reads:
        handed = client.get(url)
        assert handed["X-Accel-Redirect"] == f"/protected-files/{found.storage_key}"
        assert handed.content == b"" and reads.bytes == 0
    small = planted(lw, content[:2048], "application/pdf")
    settings.ORGFLOW_FILES_ACCEL_PREFIX = ""
    assert client.get(f"{V}files/{small.pk}").content == content[:2048]
