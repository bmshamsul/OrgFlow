"""The inline response of the preview endpoints: right type, hardened headers, byte ranges.

The bytes of a preview are never trusted to render safely on their own: the type is the sniffed
one stored with the file, ``nosniff`` stops a browser from guessing another, and the response
carries its own Content-Security-Policy (no script, no sub-resources beyond the file itself)."""

import re
from typing import Any

from django.http import HttpRequest, HttpResponse
from django.utils.http import content_disposition_header

from orgflow.modules.files.services import Download

_RANGE = re.compile(r"^bytes=(\d*)-(\d*)$")

# A PDF is shown by the browser's own viewer, which does not work inside a sandbox. Every other
# preview type is a plain image or media element, so the sandbox applies.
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


def view_response(request: HttpRequest, download: Download, viewer: Any) -> HttpResponse:
    content = download.content
    size = len(content)
    file = download.file
    asked = request.headers.get("Range", "")
    span = _span(asked, size) if asked else None
    if span is False:
        response = HttpResponse(status=416)
        response["Content-Range"] = f"bytes */{size}"
    elif isinstance(span, tuple):
        first, last = span
        response = HttpResponse(content[first : last + 1], status=206)
        response["Content-Range"] = f"bytes {first}-{last}/{size}"
    else:
        response = HttpResponse(content)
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
