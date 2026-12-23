"""The shared table reader (INT-03): CSV, XLSX, limits, hostile files, numbers, safe CSV cells."""

import io
import zipfile
from decimal import Decimal
from typing import Any

import pytest

from orgflow.common import tabular, xlsx
from orgflow.common.tabular import (
    TableError,
    csv_cell,
    parse_decimal,
    read_table,
    resolve_columns,
    serial_to_date,
)
from tests.xlsx_fixture import MAIN, make_xlsx

# --- CSV ----------------------------------------------------------------------------------------


def test_csv_rows_keep_their_file_row_numbers_and_trim_cells() -> None:
    table = read_table(b"Code, Days\nE1 , 5\n\nE2,6\n")
    assert table.kind == "csv"
    assert table.rows == [["Code", "Days"], ["E1", "5"], [], ["E2", "6"]]
    assert table.headers() == ["Code", "Days"]


@pytest.mark.parametrize("delimiter", [",", ";", "\t"])
def test_csv_delimiter_is_detected(delimiter: str) -> None:
    text = f"code{delimiter}days\nE1{delimiter}5\nE2{delimiter}6\n".encode()
    assert read_table(text).rows[1] == ["E1", "5"]


def test_csv_accepts_a_byte_order_mark_and_windows_text() -> None:
    assert read_table("\ufeffcode,name\nE1,Zoë\n".encode()).rows[0][0] == "code"
    assert read_table("code,name\nE1,Zoë\n".encode("cp1252")).rows[1][1] == "Zoë"


def test_csv_with_binary_content_is_refused() -> None:
    with pytest.raises(TableError):
        read_table(b"a,b\n\x00\x01,2\n")


def test_csv_limits_rows_and_columns() -> None:
    too_many_rows = b"a\n" + b"1\n" * tabular.MAX_ROWS
    with pytest.raises(TableError, match="more than 5000 rows"):
        read_table(too_many_rows)
    assert len(read_table(b"a\n" + b"1\n" * (tabular.MAX_ROWS - 1)).rows) == tabular.MAX_ROWS
    wide = ",".join(str(i) for i in range(tabular.MAX_COLUMNS + 1)).encode()
    with pytest.raises(TableError, match="more than 50 columns"):
        read_table(wide)
    assert len(read_table(",".join("x" * tabular.MAX_COLUMNS).encode()).rows[0]) == 50


def test_an_unknown_kind_is_refused() -> None:
    with pytest.raises(TableError):
        read_table(b"a,b", kind="pdf")


# --- XLSX ---------------------------------------------------------------------------------------


def test_xlsx_reads_shared_and_inline_strings_and_numbers() -> None:
    rows: list[list[Any]] = [["Code", "Days", "Note"], ["E1", 5, "ok"], ["E2", 2.5, None]]
    for inline in (False, True):
        table = read_table(make_xlsx(rows, inline=inline))
        assert table.kind == "xlsx"
        assert table.rows == [["Code", "Days", "Note"], ["E1", "5", "ok"], ["E2", "2.5"]]
        assert table.sheets == ["Sheet1"]


def test_xlsx_reads_the_first_sheet_or_the_named_one() -> None:
    content = make_xlsx([["a"], ["1"]], second=("Payroll", [["b"], ["2"]]))
    assert read_table(content).rows[0] == ["a"]
    assert read_table(content, sheet="payroll").rows[0] == ["b"]
    assert read_table(content).sheets == ["Sheet1", "Payroll"]
    with pytest.raises(TableError, match="was not found"):
        read_table(content, sheet="Missing")


def test_xlsx_keeps_row_numbers_of_empty_rows_and_never_evaluates_formulas() -> None:
    content = make_xlsx([["a", "b"], [], ["x", "y"]])
    assert read_table(content).rows == [["a", "b"], [], ["x", "y"]]
    # A formula cell yields the value stored with it, never a computed one.
    sheet = (
        '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/'
        '2006/main"><sheetData><row r="1"><c r="A1"><f>1+1</f><v>7</v></c></row></sheetData>'
        "</worksheet>"
    )
    patched = make_xlsx([["z"]])
    buffer = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(patched)) as src, zipfile.ZipFile(buffer, "w") as out:
        for item in src.infolist():
            out.writestr(item, sheet if item.filename.endswith("sheet1.xml") else src.read(item))
    assert read_table(buffer.getvalue()).rows == [["7"]]


def test_xlsx_limits_rows_and_columns() -> None:
    with pytest.raises(TableError, match="more than 5000 rows"):
        read_table(make_xlsx([["a"]] * (xlsx.MAX_ROWS + 1)))
    assert len(read_table(make_xlsx([["a"]] * xlsx.MAX_ROWS)).rows) == xlsx.MAX_ROWS
    with pytest.raises(TableError, match="more than 50 columns"):
        read_table(make_xlsx([list(range(xlsx.MAX_COLUMNS + 1))]))
    assert len(read_table(make_xlsx([list(range(1, xlsx.MAX_COLUMNS + 1))])).rows[0]) == 50


def test_xlsx_refuses_a_row_far_below_the_limit() -> None:
    sheet = (
        '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/'
        '2006/main"><sheetData><row r="1048576"><c r="A1048576"><v>1</v></c></row></sheetData>'
        "</worksheet>"
    )
    content = _replace_sheet(make_xlsx([["z"]]), sheet)
    with pytest.raises(TableError, match="more than 5000 rows"):
        read_table(content)


def _replace_sheet(content: bytes, sheet: str | bytes) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(content)) as src, zipfile.ZipFile(buffer, "w") as out:
        for item in src.infolist():
            out.writestr(item, sheet if item.filename.endswith("sheet1.xml") else src.read(item))
    return buffer.getvalue()


@pytest.mark.parametrize(
    "declaration",
    [
        '<!DOCTYPE lolz [<!ENTITY lol "lol">]>',
        "<!doctype x>",
        '<!ENTITY a SYSTEM "file:///etc/passwd">',
        "<!  DOCTYPE x>",
    ],
)
def test_xlsx_with_a_doctype_or_entity_is_refused(declaration: str) -> None:
    sheet = (
        f'<?xml version="1.0"?>{declaration}<worksheet xmlns="http://schemas.openxmlformats.org/'
        'spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData>'
        "</worksheet>"
    )
    with pytest.raises(TableError, match="unsafe XML"):
        read_table(_replace_sheet(make_xlsx([["z"]]), sheet))
    with pytest.raises(TableError, match="unsafe XML"):
        read_table(make_xlsx([["z"]], workbook_extra=declaration))


def test_xlsx_in_utf16_cannot_hide_a_doctype() -> None:
    hostile = ("<!DOCTYPE x><worksheet/>").encode("utf-16")
    with pytest.raises(TableError, match="unsupported text encoding"):
        read_table(_replace_sheet(make_xlsx([["z"]]), hostile))


_ENTITY_SHEET = (
    '<?xml version="1.0" encoding="{enc}"?><!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]>'
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
    '<row r="1"><c r="A1" t="inlineStr"><is><t>&a;</t></is></c></row></sheetData></worksheet>'
)


@pytest.mark.parametrize("codec", ["utf-16", "utf-16-le", "utf-16-be", "utf-32"])
def test_xlsx_sheet_in_utf16_or_utf32_with_an_entity_is_refused(codec: str) -> None:
    hostile = _ENTITY_SHEET.format(enc=codec).encode(codec)
    with pytest.raises(TableError, match="unsupported text encoding"):
        read_table(_replace_sheet(make_xlsx([["z"]]), hostile))


@pytest.mark.parametrize("encoding", ["cp037", "ISO-8859-1", "windows-1252", "utf-16", "x"])
def test_xlsx_part_with_another_declared_encoding_is_refused(encoding: str) -> None:
    sheet = _ENTITY_SHEET.format(enc=encoding).replace(
        '<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]>', ""
    )
    with pytest.raises(TableError, match="unsupported text encoding"):
        read_table(_replace_sheet(make_xlsx([["z"]]), sheet))
    workbook = f'<?xml version="1.0" encoding="{encoding}"?><workbook/>'.encode()
    buffer = io.BytesIO()
    with (
        zipfile.ZipFile(io.BytesIO(make_xlsx([["z"]]))) as src,
        zipfile.ZipFile(buffer, "w") as out,
    ):
        for item in src.infolist():
            out.writestr(item, workbook if item.filename == "xl/workbook.xml" else src.read(item))
    with pytest.raises(TableError, match="unsupported text encoding"):
        read_table(buffer.getvalue())


@pytest.mark.parametrize("encoding", ["UTF-8", "utf-8", "US-ASCII"])
def test_xlsx_declared_utf8_or_ascii_still_parses(encoding: str) -> None:
    plain = (
        f'<?xml version="1.0" encoding="{encoding}"?><worksheet xmlns="http://schemas.openxmlformats.org/'
        'spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>7</v></c></row></sheetData>'
        "</worksheet>"
    )
    assert read_table(_replace_sheet(make_xlsx([["z"]]), plain)).rows == [["7"]]
    assert read_table(make_xlsx([["a", "b"], ["c", "d"]])).rows == [["a", "b"], ["c", "d"]]


def test_xlsx_zip_bomb_is_refused_by_real_size(monkeypatch: pytest.MonkeyPatch) -> None:
    # 12 MB of zeros compresses to a few KB; the reader caps what it actually inflates.
    bomb = b'<?xml version="1.0"?><worksheet>' + b" " * (12 * 1024 * 1024) + b"</worksheet>"
    content = _replace_sheet(make_xlsx([["z"]]), bomb)
    assert len(content) < 100_000
    monkeypatch.setattr(xlsx, "MAX_SHEET_BYTES", 1024 * 1024)
    with pytest.raises(TableError, match="too large"):
        read_table(content)


def test_xlsx_with_too_many_parts_or_total_bytes_is_refused(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    many = make_xlsx(
        [["z"]], extra_parts={f"junk/{i}.xml": b"<a/>" for i in range(xlsx.MAX_MEMBERS)}
    )
    with pytest.raises(TableError, match="too many parts"):
        read_table(many)
    monkeypatch.setattr(xlsx, "MAX_TOTAL_BYTES", 100)
    with pytest.raises(TableError, match="too large"):
        read_table(make_xlsx([["a"] * 10] * 20))


def test_a_file_that_is_not_a_workbook_is_refused() -> None:
    with pytest.raises(TableError, match="not a valid Excel"):
        read_table(b"PK\x03\x04 not really", kind="xlsx")
    plain_zip = io.BytesIO()
    with zipfile.ZipFile(plain_zip, "w") as archive:
        archive.writestr("hello.txt", "hi")
    with pytest.raises(TableError, match="not a valid Excel"):
        read_table(plain_zip.getvalue())
    with pytest.raises(TableError):
        read_table(_replace_sheet(make_xlsx([["z"]]), "<not-xml"))


def test_a_shared_string_that_is_not_there_is_refused() -> None:
    sheet = (
        '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/'
        '2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>99</v></c></row></sheetData>'
        "</worksheet>"
    )
    with pytest.raises(TableError, match="text that is not there"):
        read_table(_replace_sheet(make_xlsx([["z"]]), sheet))


# --- columns and numbers ------------------------------------------------------------------------


def test_columns_are_found_by_header_or_position() -> None:
    headers = ["Employee Code", "Days Present", "Notes"]
    columns, problems = resolve_columns(
        headers,
        {"employee_code": "employee code", "present_days": "2", "late_count": "Missing", "x": ""},
        has_header=True,
    )
    assert columns == {"employee_code": 0, "present_days": 1}
    assert [p["field"] for p in problems] == ["late_count"]
    # Without a header row only positions work.
    _, problems = resolve_columns(
        ["Column 1", "Column 2"], {"a": "Column 1", "b": 2}, has_header=False
    )
    assert [p["field"] for p in problems] == ["a"]
    assert resolve_columns(headers, {"a": 4}, has_header=True)[1][0]["code"] == "COLUMN_NOT_FOUND"


def test_parse_decimal_rounds_half_up_and_checks_ranges() -> None:
    assert parse_decimal("1,234.565") == Decimal("1234.57")
    assert parse_decimal("0.005") == Decimal("0.01")  # not banker's rounding
    assert parse_decimal("2.5", places=0) == Decimal("3")
    for bad in ("", "abc", "NaN", "Infinity", "1e999999"):
        with pytest.raises(ValueError):
            parse_decimal(bad)
    with pytest.raises(ValueError, match="at least"):
        parse_decimal("-1", minimum=Decimal(0))
    with pytest.raises(ValueError, match="at most"):
        parse_decimal("32", maximum=Decimal(31))


def test_parse_decimal_accepts_commas_only_as_thousands_grouping() -> None:
    assert parse_decimal("5,000") == Decimal("5000.00")
    assert parse_decimal("-1,234,567.5") == Decimal("-1234567.50")
    for bad in ("1,5", "12,5", "1.234,50", "1,23", "5,0000", ",5", "1,,000"):
        with pytest.raises(ValueError, match="Use a point for decimals"):
            parse_decimal(bad)


def test_xlsx_one_big_shared_string_used_by_every_cell_is_refused() -> None:
    big = "x" * (xlsx.MAX_CELL_CHARS + 1)
    sheet = (
        f'<?xml version="1.0"?><worksheet xmlns="{MAIN}"><sheetData>'
        + "".join(
            f'<row r="{r}">' + "".join('<c t="s"><v>0</v></c>' for _ in range(50)) + "</row>"
            for r in range(1, 20)
        )
        + "</sheetData></worksheet>"
    )
    content = _replace_sheet(make_xlsx([["z"]]), sheet)
    content = _replace_part(content, "xl/sharedStrings.xml", _shared_xml([" " + big]))
    with pytest.raises(TableError, match="more than 1000 characters"):
        read_table(content)


def test_xlsx_total_text_is_capped(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(xlsx, "MAX_TOTAL_CHARS", 100)
    with pytest.raises(TableError, match="too much text"):
        read_table(make_xlsx([["a" * 30] * 5]))
    assert read_table(make_xlsx([["a" * 10] * 5])).rows[0] == ["a" * 10] * 5


def test_csv_cell_and_total_text_are_capped(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(TableError, match="more than 1000 characters"):
        read_table(("a," + "b" * 1001).encode())
    monkeypatch.setattr(tabular, "MAX_TOTAL_CHARS", 50)
    with pytest.raises(TableError, match="too much text"):
        read_table(b"\n".join([b"a" * 20] * 4))


def _shared_xml(items: list[str]) -> str:
    body = "".join(f'<si><t xml:space="preserve">{item}</t></si>' for item in items)
    return f'<?xml version="1.0"?><sst xmlns="{MAIN}">{body}</sst>'


def _replace_part(content: bytes, name: str, data: str) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(content)) as src, zipfile.ZipFile(buffer, "w") as out:
        for item in src.infolist():
            out.writestr(item, data if item.filename == name else src.read(item))
    return buffer.getvalue()


def test_excel_date_serials() -> None:
    assert str(serial_to_date("44927")) == "2023-01-01"
    with pytest.raises(ValueError):
        serial_to_date("abc")
    with pytest.raises(ValueError):
        serial_to_date("0")


@pytest.mark.parametrize("text", ["=1+1", "+1", "-1", "@SUM(A1)", "\tx", "\rx"])
def test_csv_cells_that_could_run_as_formulas_are_neutralized(text: str) -> None:
    assert csv_cell(text) == "'" + text
    assert csv_cell("plain") == "plain" and csv_cell(None) == "" and csv_cell(5) == "5"
