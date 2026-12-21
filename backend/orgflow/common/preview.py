"""Which stored file types open inside the application (PO decision 2026-12-20, item 1).

A type outside this list is only ever downloaded. SVG is deliberately absent: an SVG document can
carry script. The list is about what a browser or phone can show safely; what may be uploaded is
decided separately by the files module.
"""

PREVIEW_TYPES: frozenset[str] = frozenset(
    {
        "application/pdf",
        "image/png",
        "image/jpeg",
        "image/gif",
        "image/webp",
        "video/mp4",
        "video/webm",
        "audio/mpeg",
        "audio/mp4",
        "audio/ogg",
        "audio/wav",
    }
)


def is_previewable(content_type: str) -> bool:
    return (content_type or "").lower() in PREVIEW_TYPES
