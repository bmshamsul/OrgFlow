"""A small, defensive XLSX reader built on ``zipfile`` and ``xml.etree`` (no third-party package).

It returns cell text only. Formulas are never evaluated (a formula cell yields the value the
spreadsheet program stored with it) and numbers and dates come back as the stored serial text.

The file is untrusted, so the reader refuses what could exhaust memory or time:

* every zip member it reads is capped on its *real* uncompressed size (the size in the zip header
  is not trusted) and the total over all members is capped;
* an XML part that declares a ``DOCTYPE`` or ``ENTITY`` is refused before it is parsed, which
  closes the entity-expansion ("billion laughs") and external-entity routes; parts that are not
  UTF-8 compatible (for example UTF-16, which would hide such a declaration) are refused too;
* at most ``MAX_ROWS`` rows (by spreadsheet row number) and ``MAX_COLUMNS`` columns;
* a cell holds at most ``MAX_CELL_CHARS`` characters and the whole result at most
  ``MAX_TOTAL_CHARS``, so one big shared string used by every cell cannot multiply in memory;
* the sheet part is read as a stream and each row is released once it is copied.
"""

import io
import posixpath
import re
import zipfile

# DOCTYPE and ENTITY are refused and sizes are capped before anything is parsed (see parse_xml).
from xml.etree import ElementTree  # nosec B405

MAX_ROWS = 5000
MAX_COLUMNS = 50
MAX_MEMBERS = 200
MAX_SHEET_BYTES = 20 * 1024 * 1024
MAX_SMALL_BYTES = 5 * 1024 * 1024
MAX_TOTAL_BYTES = 30 * 1024 * 1024
MAX_CELL_CHARS = 1000
MAX_TOTAL_CHARS = 10_000_000

_MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
_PKG_REL = "{http://schemas.openxmlformats.org/package/2006/relationships}"
_DANGEROUS = re.compile(rb"<!\s*(DOCTYPE|ENTITY)", re.IGNORECASE)
_DECLARED_ENCODING = re.compile(
    rb"^[\s\xef\xbb\xbf]*<\?xml[^>]{0,300}?encoding\s*=\s*[\"']([^\"']*)[\"']", re.IGNORECASE
)
_ALLOWED_ENCODINGS = frozenset({b"utf-8", b"us-ascii", b"ascii"})
_CELL_REF = re.compile(r"^([A-Z]{1,3})([0-9]{1,7})$")


class XlsxError(ValueError):
    """The workbook cannot be read; the message is safe to show to the user."""


class _Reader:
    def __init__(self, content: bytes) -> None:
        try:
            self.archive = zipfile.ZipFile(io.BytesIO(content))
        except (zipfile.BadZipFile, ValueError, NotImplementedError):
            raise XlsxError("This is not a valid Excel (.xlsx) file.") from None
        if len(self.archive.infolist()) > MAX_MEMBERS:
            raise XlsxError("This Excel file has too many parts.")
        self.total = 0

    def read(self, name: str, limit: int) -> bytes | None:
        try:
            info = self.archive.getinfo(name)
        except KeyError:
            return None
        if info.file_size > limit:
            raise XlsxError("This Excel file is too large to read.")
        try:
            with self.archive.open(info) as handle:
                data = handle.read(limit + 1)
        except (zipfile.BadZipFile, NotImplementedError, RuntimeError, OSError):
            raise XlsxError("This is not a valid Excel (.xlsx) file.") from None
        if len(data) > limit:
            raise XlsxError("This Excel file is too large to read.")
        self.total += len(data)
        if self.total > MAX_TOTAL_BYTES:
            raise XlsxError("This Excel file is too large to read.")
        return data

    def xml(self, name: str, limit: int) -> ElementTree.Element | None:
        data = self.read(name, limit)
        if data is None:
            return None
        return parse_xml(data)


def _check_xml_bytes(data: bytes) -> None:
    # Only UTF-8 and ASCII are read: the DOCTYPE/ENTITY scan below looks at ASCII bytes, so a part
    # in another encoding (UTF-16/32, EBCDIC, ...) could hide a declaration from it.
    if (
        data[:2] in (b"\xff\xfe", b"\xfe\xff")
        or data[:4] == b"\x00\x00\xfe\xff"
        or b"\x00" in data[:200]
    ):
        raise XlsxError("This Excel file uses an unsupported text encoding.")
    declared = _DECLARED_ENCODING.match(data[:400])
    if declared is not None and declared.group(1).strip().lower() not in _ALLOWED_ENCODINGS:
        raise XlsxError("This Excel file uses an unsupported text encoding.")
    if _DANGEROUS.search(data):
        raise XlsxError("This Excel file contains unsafe XML and was not read.")


def parse_xml(data: bytes) -> ElementTree.Element:
    """Parse one XML part after refusing declarations that could expand or fetch content."""
    _check_xml_bytes(data)
    try:
        # Safe: a DOCTYPE or ENTITY declaration was refused above and the size is capped.
        return ElementTree.fromstring(data)  # noqa: S314  # nosec B314
    except ElementTree.ParseError:
        raise XlsxError("This is not a valid Excel (.xlsx) file.") from None


def _text(element: ElementTree.Element | None) -> str:
    """Visible text of an ``<si>`` or ``<is>`` element (rich runs joined, phonetics left out)."""
    if element is None:
        return ""
    parts: list[str] = []
    for child in element:
        if child.tag == f"{_MAIN}t":
            parts.append(child.text or "")
        elif child.tag == f"{_MAIN}r":
            parts.extend(t.text or "" for t in child.findall(f"{_MAIN}t"))
    return "".join(parts)


def _sheets(reader: _Reader) -> list[tuple[str, str]]:
    """``(name, path of the sheet part)`` in workbook order."""
    workbook = reader.xml("xl/workbook.xml", MAX_SMALL_BYTES)
    if workbook is None:
        raise XlsxError("This is not a valid Excel (.xlsx) file.")
    targets: dict[str, str] = {}
    rels = reader.xml("xl/_rels/workbook.xml.rels", MAX_SMALL_BYTES)
    if rels is not None:
        for rel in rels.findall(f"{_PKG_REL}Relationship"):
            target = rel.get("Target", "")
            path = target.lstrip("/") if target.startswith("/") else posixpath.join("xl", target)
            targets[rel.get("Id", "")] = posixpath.normpath(path)
    found: list[tuple[str, str]] = []
    container = workbook.find(f"{_MAIN}sheets")
    for index, sheet in enumerate(container if container is not None else []):
        target_path = targets.get(sheet.get(f"{_REL}id", ""))
        found.append((sheet.get("name", ""), target_path or f"xl/worksheets/sheet{index + 1}.xml"))
    if not found:
        raise XlsxError("This Excel file has no sheets.")
    return found


def sheet_names(content: bytes) -> list[str]:
    return [name for name, _ in _sheets(_Reader(content))]


def _shared_strings(reader: _Reader) -> list[str]:
    root = reader.xml("xl/sharedStrings.xml", MAX_SMALL_BYTES)
    if root is None:
        return []
    return [_text(item) for item in root.findall(f"{_MAIN}si")]


def _column_index(letters: str) -> int:
    number = 0
    for letter in letters:
        number = number * 26 + (ord(letter) - 64)
    return number - 1


def read_xlsx(content: bytes, sheet: str | None = None) -> list[list[str]]:
    """The rows of one sheet (the first, or the one called ``sheet``) as lists of text.

    Row ``i`` of the result is spreadsheet row ``i + 1`` (empty rows are kept as empty lists, so
    row numbers in error messages match what the user sees). Trailing empty rows are dropped."""
    reader = _Reader(content)
    sheets = _sheets(reader)
    if sheet:
        wanted = [path for name, path in sheets if name.casefold() == sheet.casefold()]
        if not wanted:
            raise XlsxError(f"The sheet {sheet!r} was not found in this file.")
        path = wanted[0]
    else:
        path = sheets[0][1]
    shared = _shared_strings(reader)
    raw = reader.read(path, MAX_SHEET_BYTES)
    if raw is None:
        raise XlsxError("This Excel file has an empty or missing sheet.")
    _check_xml_bytes(raw)
    rows: list[list[str]] = []
    budget = _Budget()
    position = 0
    try:
        # Safe: DOCTYPE and ENTITY were refused above and the size is capped.
        for _event, element in ElementTree.iterparse(io.BytesIO(raw), events=("end",)):  # noqa: S314  # nosec B314
            if element.tag != f"{_MAIN}row":
                continue
            position += 1
            _add_row(rows, element, position, shared, budget)
            element.clear()
    except ElementTree.ParseError:
        raise XlsxError("This is not a valid Excel (.xlsx) file.") from None
    while rows and not any(value.strip() for value in rows[-1]):
        rows.pop()
    return rows


class _Budget:
    """Characters handed out so far; the file is refused once it holds too much text."""

    def __init__(self) -> None:
        self.used = 0

    def take(self, text: str) -> str:
        self.used += len(text)
        if self.used > MAX_TOTAL_CHARS:
            raise XlsxError("This Excel file holds too much text to read.")
        return text


def _add_row(
    rows: list[list[str]],
    row: ElementTree.Element,
    position: int,
    shared: list[str],
    budget: _Budget,
) -> None:
    number = int(row.get("r") or position) if (row.get("r") or "").isdigit() else position
    if number > MAX_ROWS:
        raise XlsxError(f"This file has more than {MAX_ROWS} rows; split it.")
    cells: dict[int, str] = {}
    for offset, cell in enumerate(row.findall(f"{_MAIN}c")):
        ref = _CELL_REF.match(cell.get("r", ""))
        column = _column_index(ref.group(1)) if ref else offset
        if column >= MAX_COLUMNS:
            raise XlsxError(f"This file has more than {MAX_COLUMNS} columns; remove some.")
        cells[column] = budget.take(_cell_text(cell, shared))
    while len(rows) < number - 1:
        rows.append([])
    line = [""] * (max(cells) + 1) if cells else []
    for column, value in cells.items():
        line[column] = value
    if len(rows) >= number:
        raise XlsxError("This Excel file lists its rows out of order.")
    rows.append(line)


def _limited(text: str) -> str:
    if len(text) > MAX_CELL_CHARS:
        raise XlsxError(f"A cell holds more than {MAX_CELL_CHARS} characters; shorten it.")
    return text.strip()


def _cell_text(cell: ElementTree.Element, shared: list[str]) -> str:
    kind = cell.get("t", "n")
    if kind == "inlineStr":
        return _limited(_text(cell.find(f"{_MAIN}is")))
    value = cell.find(f"{_MAIN}v")
    raw = (value.text or "") if value is not None else ""
    if kind == "s":
        try:
            text = shared[int(raw)]
        except (ValueError, IndexError):
            raise XlsxError("This Excel file refers to text that is not there.") from None
        return _limited(text)
    if kind == "b":
        return "TRUE" if raw.strip() == "1" else "FALSE"
    return _limited(raw)
