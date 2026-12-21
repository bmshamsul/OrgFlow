"""Reading tables for imports and writing safe CSV (INT-03). No business logic lives here.

``read_table`` turns an uploaded CSV or XLSX file into rows of text. Row ``i`` of the result is row
``i + 1`` of the file, so an error can say which row of the user's own file is wrong. A column
mapping then picks the columns a caller needs by header name or by position.
"""

import csv
import io
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from orgflow.common import xlsx
from orgflow.common.xlsx import MAX_CELL_CHARS, MAX_COLUMNS, MAX_ROWS, MAX_TOTAL_CHARS, XlsxError

__all__ = [
    "MAX_COLUMNS",
    "MAX_ROWS",
    "Table",
    "TableError",
    "csv_cell",
    "detect_kind",
    "parse_decimal",
    "read_table",
    "resolve_columns",
    "serial_to_date",
]


class TableError(ValueError):
    """The file cannot be read as a table; the message is safe to show to the user."""


@dataclass(frozen=True)
class Table:
    kind: str  # "csv" or "xlsx"
    rows: list[list[str]]
    sheets: list[str]

    def headers(self) -> list[str]:
        return list(self.rows[0]) if self.rows else []


def detect_kind(content: bytes) -> str:
    """``xlsx`` for a zip container, else ``csv`` (the content decides, never the file name)."""
    return "xlsx" if content[:4] == b"PK\x03\x04" else "csv"


def read_table(content: bytes, *, kind: str | None = None, sheet: str | None = None) -> Table:
    kind = kind or detect_kind(content)
    if kind == "xlsx":
        try:
            rows = xlsx.read_xlsx(content, sheet)
            names = xlsx.sheet_names(content)
        except XlsxError as exc:
            raise TableError(str(exc)) from None
        return Table("xlsx", rows, names)
    if kind != "csv":
        raise TableError("Only CSV and Excel (.xlsx) files can be imported.")
    return Table("csv", _read_csv(content), [])


def _decode(content: bytes) -> str:
    if b"\x00" in content:
        raise TableError("This does not look like a CSV text file.")
    try:
        return content.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            return content.decode("cp1252")  # a CSV saved by Excel on Windows
        except UnicodeDecodeError:
            raise TableError("The file text could not be read; save it as UTF-8 CSV.") from None


def _read_csv(content: bytes) -> list[list[str]]:
    text = _decode(content)
    sample = text[:4096]
    try:
        dialect: Any = csv.Sniffer().sniff(sample, delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel
    rows: list[list[str]] = []
    total = 0
    try:
        for row in csv.reader(io.StringIO(text, newline=""), dialect):
            if len(rows) >= MAX_ROWS:
                raise TableError(f"This file has more than {MAX_ROWS} rows; split it.")
            if len(row) > MAX_COLUMNS:
                raise TableError(f"This file has more than {MAX_COLUMNS} columns; remove some.")
            cells = [cell.strip() for cell in row]
            total += sum(len(cell) for cell in cells)
            if any(len(cell) > MAX_CELL_CHARS for cell in cells):
                raise TableError(f"A cell holds more than {MAX_CELL_CHARS} characters; shorten it.")
            if total > MAX_TOTAL_CHARS:
                raise TableError("This file holds too much text to read.")
            rows.append(cells)
    except csv.Error:
        raise TableError("This does not look like a CSV text file.") from None
    while rows and not any(rows[-1]):
        rows.pop()
    return rows


def resolve_columns(
    headers: Sequence[str], mapping: Mapping[str, Any], *, has_header: bool
) -> tuple[dict[str, int], list[dict[str, str]]]:
    """``{field: column index}`` for the mapping ``{field: header name or 1-based column number}``,
    and the problems found (a field mapped to a column that does not exist)."""
    columns: dict[str, int] = {}
    problems: list[dict[str, str]] = []
    folded = {h.strip().casefold(): i for i, h in enumerate(headers) if h.strip()}
    for field, ref in mapping.items():
        if ref in (None, ""):
            continue
        index: int | None = None
        if isinstance(ref, int) and not isinstance(ref, bool):
            index = ref - 1
        elif isinstance(ref, str):
            if has_header and ref.strip().casefold() in folded:
                index = folded[ref.strip().casefold()]
            elif ref.strip().isdigit():
                index = int(ref.strip()) - 1
        if index is None or not 0 <= index < len(headers):
            problems.append(
                {
                    "field": field,
                    "code": "COLUMN_NOT_FOUND",
                    "message": f"Column {ref!r} was not found.",
                }
            )
            continue
        columns[field] = index
    return columns, problems


_GROUPED = re.compile(r"^\d{1,3}(,\d{3})+(\.\d+)?$")


def parse_decimal(
    text: str,
    *,
    places: int = 2,
    minimum: Decimal | None = None,
    maximum: Decimal | None = None,
) -> Decimal:
    """A decimal from user text, rounded half up to ``places``.

    A comma is accepted only as thousands grouping ("5,000"); "1,5" is refused because it could be a
    decimal comma (10 times too large if read as grouping).

    Raises ``ValueError`` with a message that is safe to show."""
    cleaned = text.strip().replace(" ", "")
    if not cleaned:
        raise ValueError("A number is needed.")
    if "," in cleaned:
        if not _GROUPED.match(cleaned.lstrip("+-")):
            raise ValueError(f"{text.strip()!r} is not a number. Use a point for decimals.")
        cleaned = cleaned.replace(",", "")
    try:
        value = Decimal(cleaned)
    except InvalidOperation:
        raise ValueError(f"{text.strip()!r} is not a number.") from None
    if not value.is_finite():
        raise ValueError(f"{text.strip()!r} is not a number.")
    try:
        value = value.quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP)
    except InvalidOperation:
        raise ValueError(f"{text.strip()!r} is too large.") from None
    if minimum is not None and value < minimum:
        raise ValueError(f"The number must be at least {minimum}.")
    if maximum is not None and value > maximum:
        raise ValueError(f"The number must be at most {maximum}.")
    return value


def serial_to_date(serial: str) -> Any:
    """The date of a spreadsheet date serial (1900 date system), for files that store dates so."""
    import datetime as dt

    try:
        days = int(Decimal(serial))
    except (InvalidOperation, ValueError):
        raise ValueError(f"{serial!r} is not a date serial.") from None
    if not 1 <= days <= 2958465:
        raise ValueError(f"{serial!r} is not a date serial.")
    return dt.date(1899, 12, 30) + dt.timedelta(days=days)


_DANGEROUS_START = ("=", "+", "-", "@", "\t", "\r")


def csv_cell(value: Any) -> str:
    """Text for a CSV cell that a spreadsheet program cannot run as a formula."""
    text = "" if value is None else str(value)
    return "'" + text if text.startswith(_DANGEROUS_START) else text
