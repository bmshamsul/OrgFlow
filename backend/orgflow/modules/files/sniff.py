"""Content type detection from the first bytes (BR-92). The client's content type and file name
are never trusted: a file is accepted only when its content matches an allowed type."""

import codecs
import io
import zipfile
from dataclasses import dataclass
from typing import BinaryIO


@dataclass(frozen=True)
class FileKind:
    key: str
    content_type: str
    extensions: tuple[str, ...]
    # Pictures that move and sound: accepted by general attachments and Documents, but not by a
    # purpose that is deliberately narrow (``FileAccessPolicy.allow_media = False``).
    media: bool = False


PDF = FileKind("pdf", "application/pdf", ("pdf",))
PNG = FileKind("png", "image/png", ("png",))
JPEG = FileKind("jpeg", "image/jpeg", ("jpg", "jpeg"))
WEBP = FileKind("webp", "image/webp", ("webp",))
DOCX = FileKind(
    "docx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ("docx",),
)
XLSX = FileKind(
    "xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ("xlsx",)
)
TXT = FileKind("txt", "text/plain", ("txt",))
GIF = FileKind("gif", "image/gif", ("gif",), media=True)
MP4 = FileKind("mp4", "video/mp4", ("mp4",), media=True)
WEBM = FileKind("webm", "video/webm", ("webm",), media=True)
MP3 = FileKind("mp3", "audio/mpeg", ("mp3",), media=True)
M4A = FileKind("m4a", "audio/mp4", ("m4a",), media=True)
OGG = FileKind("ogg", "audio/ogg", ("ogg", "oga"), media=True)
WAV = FileKind("wav", "audio/wav", ("wav",), media=True)
ALL_KINDS: tuple[FileKind, ...] = (
    PDF,
    PNG,
    JPEG,
    WEBP,
    GIF,
    DOCX,
    XLSX,
    TXT,
    MP4,
    WEBM,
    MP3,
    M4A,
    OGG,
    WAV,
)

# ISO base media brands that mean audio only; every other ``ftyp`` brand is taken as video.
_AUDIO_BRANDS = (b"M4A ", b"M4B ", b"M4P ")


def _media_kind(content: bytes) -> FileKind | None:
    if content[:6] in (b"GIF87a", b"GIF89a"):
        return GIF
    if content[4:8] == b"ftyp" and len(content) >= 12:
        return M4A if content[8:12] in _AUDIO_BRANDS else MP4
    if content.startswith(b"\x1a\x45\xdf\xa3"):
        # The EBML header names its document type: "webm", not Matroska.
        return WEBM if b"webm" in content[:64] else None
    if content.startswith(b"OggS"):
        return OGG
    if content[:4] == b"RIFF" and content[8:12] == b"WAVE":
        return WAV
    if content.startswith(b"ID3"):
        return MP3
    if len(content) >= 4 and content[0] == 0xFF and content[1] & 0xE0 == 0xE0:
        version, layer = (content[1] >> 3) & 3, (content[1] >> 1) & 3
        bitrate, rate = content[2] >> 4, (content[2] >> 2) & 3
        if version != 1 and layer != 0 and bitrate not in (0, 15) and rate != 3:
            return MP3
    return None


def _office_kind(content: bytes | BinaryIO) -> FileKind | None:
    try:
        source = io.BytesIO(content) if isinstance(content, bytes) else content
        with zipfile.ZipFile(source) as archive:
            names = set(archive.namelist())
    except (zipfile.BadZipFile, ValueError, NotImplementedError):
        return None
    if "[Content_Types].xml" in names and "word/document.xml" in names:
        return DOCX
    if "[Content_Types].xml" in names and "xl/workbook.xml" in names:
        return XLSX
    return None


def sniff(content: bytes) -> FileKind | None:
    """The detected kind, or ``None`` when the content is not one of the allowed types."""
    if content.startswith(b"%PDF-"):
        return PDF
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return PNG
    if content.startswith(b"\xff\xd8\xff"):
        return JPEG
    if content[:4] == b"RIFF" and content[8:12] == b"WEBP":
        return WEBP
    media = _media_kind(content)
    if media is not None:
        return media
    if content.startswith(b"PK\x03\x04"):
        return _office_kind(content)
    if content and b"\x00" not in content:
        try:
            content.decode("utf-8")
        except UnicodeDecodeError:
            return None
        return TXT
    return None


HEAD_BYTES = 64 * 1024
_TEXT_CHUNK = 1024 * 1024


def _is_text(handle: BinaryIO) -> bool:
    """The whole stream is non-empty UTF-8 without NUL bytes, checked chunk by chunk."""
    decoder = codecs.getincrementaldecoder("utf-8")()
    handle.seek(0)
    seen = False
    while chunk := handle.read(_TEXT_CHUNK):
        seen = True
        if b"\x00" in chunk:
            return False
        try:
            decoder.decode(chunk)
        except UnicodeDecodeError:
            return False
    try:
        decoder.decode(b"", final=True)
    except UnicodeDecodeError:
        return False
    return seen


def sniff_stream(handle: BinaryIO) -> FileKind | None:
    """``sniff`` for a seekable stream: signatures come from the first bytes, an Office file is
    read through its zip directory and text is checked in chunks. Nothing is held whole."""
    handle.seek(0)
    head = handle.read(HEAD_BYTES)
    if head.startswith(b"PK\x03\x04"):
        return _office_kind(handle)
    kind = _signature(head)
    if kind is not None:
        return kind
    if not head or b"\x00" in head:
        return None
    return TXT if _is_text(handle) else None


def _signature(head: bytes) -> FileKind | None:
    """The kind named by a signature in ``head`` alone (never text)."""
    kind = sniff(head)
    return None if kind is TXT else kind
