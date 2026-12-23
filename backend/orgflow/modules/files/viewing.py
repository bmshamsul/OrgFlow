"""The inline response of the preview endpoints: right type, hardened headers, byte ranges.

The bytes of a preview are never trusted to render safely on their own: the type is the sniffed
one stored with the file, ``nosniff`` stops a browser from guessing another, and the response
carries its own Content-Security-Policy (no script, no sub-resources beyond the file itself)."""

import os
import re
from collections.abc import Iterator
from typing import Any, BinaryIO

from django.conf import settings
from django.http import HttpRequest, HttpResponse, StreamingHttpResponse
from django.http.response import HttpResponseBase
from django.utils.http import content_disposition_header

from orgflow.modules.files.services import Download

_RANGE = re.compile(r"^bytes=(\d*)-(\d*)$")

# A PDF is shown by the browser's own viewer, which does not work inside a sandbox. Every other
# preview type is a plain image or media element, so the sandbox applies.
#
# ACCEPTED EXCEPTION (security review 2026-12-23, N5; security-architecture.md section 6): only
# ``application/pdf`` gets the relaxed policy (inline styles for the viewer, no scripts, no
# network, no framing by others). It is chosen by the stored, sniffed content type, never by the
# file name or the request, and tests/test_file_viewer.py proves no other previewable type gets it.
_PDF_POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'"
_MEDIA_POLICY = (
    "default-src 'none'; img-src 'self'; media-src 'self'; sandbox; frame-ancestors 'self'"
)


def _span(header: str, size: int) -> tuple[int, int] | None | bool:
    """``(first, last)`` of the one range asked for, ``None`` when there is none to honour (serve
    the whole file) and ``False`` when it cannot be satisfied."""
    found = _RANGE.match(header.strip())
    if found is None:
        return None  # several ranges or another unit: the whole file is a valid answer
    start, end = found.groups()
    if not start and not end:
        return None
    if not start:  # the last N bytes
        count = int(end)
        if count == 0:
            return False
        return max(size - count, 0), size - 1
    first = int(start)
    last = min(int(end), size - 1) if end else size - 1
    if first >= size or last < first:
        return False
    return first, last


# Up to this many bytes a response is built in memory (one bounded read); anything larger streams
# from the file in chunks, so a 100 MB video never sits in memory.
SMALL_BODY = 4 * 1024 * 1024
STREAM_CHUNK = 256 * 1024


def _stream(handle: BinaryIO, first: int, length: int) -> Iterator[bytes]:
    try:
        handle.seek(first)
        left = length
        while left > 0:
            chunk = handle.read(min(STREAM_CHUNK, left))
            if not chunk:
                break
            left -= len(chunk)
            yield chunk
    finally:
        handle.close()


def _body(download: Download, first: int, length: int, *, status: int = 200) -> HttpResponseBase:
    """The bytes ``first`` to ``first + length`` of the stored file, read from a file handle: a
    small span as one response, a large one as a stream. The whole file is never read for a span."""
    handle = download.open()
    if length <= SMALL_BODY:
        try:
            handle.seek(first)
            return HttpResponse(handle.read(length), status=status)
        finally:
            handle.close()
    response = StreamingHttpResponse(_stream(handle, first, length), status=status)
    response["Content-Length"] = str(length)
    return response


def _size_of(download: Download) -> int:
    handle = download.open()
    try:
        return os.fstat(handle.fileno()).st_size
    finally:
        handle.close()


def attachment_response(download: Download, *, content_type: str | None = None) -> HttpResponseBase:
    """A download (attachment). Behind nginx the body is handed over with ``X-Accel-Redirect``;
    otherwise it is streamed from the file."""
    file = download.file
    prefix = settings.ORGFLOW_FILES_ACCEL_PREFIX
    kind = content_type or file.content_type
    response: HttpResponseBase
    if prefix:
        response = HttpResponse(content_type=kind)
        response["X-Accel-Redirect"] = f"{prefix}/{file.storage_key}"
    else:
        size = _size_of(download)
        response = _body(download, 0, size)
        response["Content-Type"] = kind
    response["Content-Disposition"] = content_disposition_header(True, file.original_name)
    response["X-Content-Type-Options"] = "nosniff"
    # A download is never rendered as a page: no scripts, no framing, no sub-resources.
    response["Content-Security-Policy"] = "default-src 'none'; sandbox"
    response["Cache-Control"] = "private, no-store"
    return response


def view_response(request: HttpRequest, download: Download, viewer: Any) -> HttpResponseBase:
    size = _size_of(download)
    file = download.file
    asked = request.headers.get("Range", "")
    span = _span(asked, size) if asked else None
    response: HttpResponseBase
    if span is False:
        response = HttpResponse(status=416)
        response["Content-Range"] = f"bytes */{size}"
    elif isinstance(span, tuple):
        first, last = span
        response = _body(download, first, last - first + 1, status=206)
        response["Content-Range"] = f"bytes {first}-{last}/{size}"
    else:
        response = _body(download, 0, size)
    if span is not False:
        response["Content-Type"] = file.content_type
    response["Accept-Ranges"] = "bytes"
    response["Content-Disposition"] = (
        content_disposition_header(False, file.original_name) or "inline"
    )
    response["X-Content-Type-Options"] = "nosniff"
    response["Content-Security-Policy"] = (
        _PDF_POLICY if file.content_type == "application/pdf" else _MEDIA_POLICY
    )
    # The preview is framed by the application itself and by nobody else.
    response["X-Frame-Options"] = "SAMEORIGIN"
    response["Cache-Control"] = "private, no-store"
    # Who opened it, for traceability of a leaked screenshot or recording (a header cannot carry
    # more than plain ASCII).
    response["X-OrgFlow-Viewer"] = (
        str(getattr(viewer, "email", "")).encode("ascii", "replace").decode()
    )
    return response


def is_first_request(request: HttpRequest) -> bool:
    """A browser fetches a video in many ranges; only the first one counts as an open."""
    asked = request.headers.get("Range", "")
    return not asked or asked.strip().startswith("bytes=0-")
