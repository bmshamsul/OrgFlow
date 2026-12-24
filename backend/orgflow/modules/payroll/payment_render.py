"""Salary payment files: layout validation and rendering (delivery B, PO decision 2026-12-24).

Nothing about any bank is built in. A layout is data: file type, separator, quoting, header and
trailer lines, line ending, encoding, date and amount formats, an ordered list of columns and a
filter. ``normalize_spec`` validates a layout; ``render`` is a pure function of a layout, the rows
and the run context, so the same inputs always give the same bytes.

Free text (names, bank and branch names, references, constants) is made safe for spreadsheet
programs in CSV files with ``csv_cell``; numbers that the input rules already restrict to digits
and letters (account, routing and wallet numbers, codes) are written as they are, because a
leading apostrophe would break the upload at the bank. A value that does not fit a fixed-width
column, or that the chosen encoding cannot hold, is never cut or replaced: it is reported and the
file is not made.
"""

import datetime as dt
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from orgflow.common.tabular import csv_cell
from orgflow.modules.payroll.config import bad

FILE_TYPES = ("csv", "fixed_width", "text_delimited")
QUOTES = ("minimal", "all", "none")
LINE_ENDINGS = {"crlf": "\r\n", "lf": "\n"}
ENCODINGS = ("utf-8", "ascii")
SEPARATORS = {",": ",", ";": ";", "|": "|", "\t": "\t", "tab": "\t"}
APPLIES_TO = ("bank", "mobile_wallet", "any")
METHOD_KINDS = ("bank", "mobile_wallet")
DATE_FORMATS = {
    "YYYY-MM-DD": "%Y-%m-%d",
    "DD/MM/YYYY": "%d/%m/%Y",
    "DD-MM-YYYY": "%d-%m-%Y",
    "YYYYMMDD": "%Y%m%d",
    "DDMMYYYY": "%d%m%Y",
}
MAX_COLUMNS = 30
MAX_PROBLEMS = 50

# field code -> (label, which payment methods fill it, free text that needs the formula guard)
FIELDS: dict[str, tuple[str, str, bool]] = {
    "employee_code": ("Employee code", "both", False),
    "employee_name": ("Employee name", "both", True),
    "serial": ("Row number", "both", False),
    "account_name": ("Account holder name", "both", True),
    "account_number": ("Account number", "bank", False),
    "routing_number": ("Routing number", "bank", False),
    "bank_name": ("Bank name", "bank", True),
    "branch_name": ("Branch name", "bank", True),
    "wallet_number": ("Wallet number (01XXXXXXXXX)", "wallet", False),
    "wallet_number_intl": ("Wallet number (+8801XXXXXXXXX)", "wallet", False),
    "wallet_provider": ("Wallet provider", "wallet", True),
    "amount": ("Amount", "both", False),
    "currency": ("Currency", "both", False),
    "reference": ("Reference text", "both", True),
    "constant": ("Fixed text", "both", True),
}
_TEXT_FIELDS = ("reference", "constant")
_PLACEHOLDER = re.compile(r"\{(\w*)\}")
_FILE_PLACEHOLDERS = frozenset(
    {"company", "run_period", "date", "count", "total", "debit_account", "currency"}
)
_REFERENCE_PLACEHOLDERS = frozenset(
    {"company", "run_period", "date", "employee_code", "employee_name", "currency"}
)


@dataclass(frozen=True)
class Problem:
    code: str
    name: str
    column: str
    message: str


@dataclass
class Rendered:
    content: bytes = b""
    problems: list[Problem] = field(default_factory=list)


def _check_placeholders(value: str, allowed: frozenset[str], path: str) -> None:
    for name in _PLACEHOLDER.findall(value):
        if name not in allowed:
            known = ", ".join("{" + n + "}" for n in sorted(allowed))
            raise bad(path, "UNKNOWN_PLACEHOLDER", f"{{{name}}} is not known here. Use {known}.")


def _text(raw: Any, path: str, *, maximum: int, required: bool = False) -> str:
    if raw is None or raw == "":
        if required:
            raise bad(path, "REQUIRED", "This field is required.")
        return ""
    if not isinstance(raw, str):
        raise bad(path, "INVALID", "Give text.")
    if len(raw) > maximum:
        raise bad(path, "TOO_LONG", f"Use at most {maximum} characters.")
    return raw


def _int(raw: Any, path: str, low: int, high: int, default: int | None = None) -> int:
    if raw in (None, ""):
        if default is None:
            raise bad(path, "REQUIRED", "This field is required.")
        return default
    if isinstance(raw, bool) or not isinstance(raw, (int, str)):
        raise bad(path, "INVALID", "Give a whole number.")
    try:
        number = int(raw)
    except ValueError:
        raise bad(path, "INVALID", "Give a whole number.") from None
    if not low <= number <= high:
        raise bad(path, "INVALID", f"Give a number from {low} to {high}.")
    return number


def _choice(raw: Any, path: str, allowed: Sequence[str], default: str) -> str:
    if raw in (None, ""):
        return default
    if not isinstance(raw, str) or raw not in allowed:
        raise bad(path, "INVALID", "Choose one of: " + ", ".join(allowed) + ".")
    return raw


def _flag(raw: Any, path: str, default: bool) -> bool:
    if raw is None:
        return default
    if not isinstance(raw, bool):
        raise bad(path, "INVALID", "Use true or false.")
    return raw


def _column(raw: Any, index: int, file_type: str) -> dict[str, Any]:
    path = f"spec.columns[{index}]"
    if not isinstance(raw, Mapping):
        raise bad(path, "INVALID", "Give the column as an object.")
    unknown = sorted(set(raw) - {"field", "label", "width", "align", "pad", "text"})
    if unknown:
        raise bad(f"{path}.{unknown[0]}", "UNKNOWN", "This field does not exist.")
    code = raw.get("field")
    if not isinstance(code, str) or code not in FIELDS:
        raise bad(f"{path}.field", "INVALID", "Choose a field from the list.")
    label = _text(raw.get("label"), f"{path}.label", maximum=60) or FIELDS[code][0]
    text = _text(raw.get("text"), f"{path}.text", maximum=200)
    if code in _TEXT_FIELDS:
        if code == "constant" and not text:
            raise bad(f"{path}.text", "REQUIRED", "Give the fixed text for this column.")
        if code == "reference" and not text:
            raise bad(f"{path}.text", "REQUIRED", "Give the reference text, for example Salary.")
        _check_placeholders(text, _REFERENCE_PLACEHOLDERS, f"{path}.text")
    else:
        text = ""
    width = None
    if raw.get("width") not in (None, ""):
        width = _int(raw.get("width"), f"{path}.width", 1, 200)
    if file_type == "fixed_width" and width is None:
        raise bad(f"{path}.width", "REQUIRED", "Give the width of this column.")
    align = _choice(raw.get("align"), f"{path}.align", ("left", "right"), "")
    align = align or ("right" if code in ("amount", "serial") else "left")
    pad = raw.get("pad")
    if pad in (None, ""):
        pad = "0" if code == "amount" and align == "right" and file_type == "fixed_width" else " "
    if not isinstance(pad, str) or len(pad) != 1 or pad not in " 0":
        raise bad(f"{path}.pad", "INVALID", "Pad with a space or a zero.")
    return {
        "field": code,
        "label": label,
        "width": width if file_type == "fixed_width" else None,
        "align": align,
        "pad": pad,
        "text": text,
    }


def normalize_spec(raw: Any, applies_to: str) -> dict[str, Any]:
    """The validated, complete form of a layout's ``spec`` (errors are 400 validation details)."""
    if not isinstance(raw, Mapping):
        raise bad("spec", "INVALID", "Give the layout settings as an object.")
    known = {
        "file_type",
        "separator",
        "quote",
        "header_row",
        "header_text",
        "trailer_text",
        "line_ending",
        "encoding",
        "date_format",
        "amount",
        "debit_account",
        "filter",
        "columns",
        "file_extension",
    }
    unknown = sorted(set(raw) - known)
    if unknown:
        raise bad(f"spec.{unknown[0]}", "UNKNOWN", "This field does not exist.")
    file_type = _choice(raw.get("file_type"), "spec.file_type", FILE_TYPES, "csv")
    separator_raw = raw.get("separator", ",")
    if separator_raw in (None, ""):
        separator_raw = ","
    if not isinstance(separator_raw, str) or separator_raw not in SEPARATORS:
        raise bad("spec.separator", "INVALID", "Use a comma, semicolon, bar or tab.")
    quote = "none" if file_type == "text_delimited" else None
    quote = quote or _choice(raw.get("quote"), "spec.quote", QUOTES, "minimal")
    header_text = _text(raw.get("header_text"), "spec.header_text", maximum=1000)
    trailer_text = _text(raw.get("trailer_text"), "spec.trailer_text", maximum=1000)
    _check_placeholders(header_text, _FILE_PLACEHOLDERS, "spec.header_text")
    _check_placeholders(trailer_text, _FILE_PLACEHOLDERS, "spec.trailer_text")
    date_format = _choice(raw.get("date_format"), "spec.date_format", tuple(DATE_FORMATS), "")
    amount_raw = raw.get("amount") or {}
    if not isinstance(amount_raw, Mapping):
        raise bad("spec.amount", "INVALID", "Give the amount format as an object.")
    decimals = _int(amount_raw.get("decimals"), "spec.amount.decimals", 0, 4, 2)
    thousands = amount_raw.get("thousands", "")
    mark = amount_raw.get("decimal_mark", ".")
    thousands = "" if thousands is None else thousands
    mark = "." if mark in (None, "") else mark
    if thousands not in ("", ",", ".", " ") or mark not in (".", ","):
        raise bad("spec.amount", "INVALID", "Use , or . for the marks; thousands may be empty.")
    if thousands and thousands == mark:
        raise bad("spec.amount", "INVALID", "The thousands mark and the decimal mark differ.")
    filter_raw = raw.get("filter") or {}
    if not isinstance(filter_raw, Mapping) or set(filter_raw) - {"kinds", "institution_ids"}:
        raise bad("spec.filter", "INVALID", "Use kinds and institution_ids.")
    kinds = filter_raw.get("kinds")
    if kinds in (None, []):
        kinds = list(METHOD_KINDS) if applies_to == "any" else [applies_to]
    if (
        not isinstance(kinds, list)
        or not kinds
        or any(k not in METHOD_KINDS for k in kinds)
        or (applies_to != "any" and set(kinds) != {applies_to})
    ):
        raise bad("spec.filter.kinds", "INVALID", "Choose payment kinds that fit this layout.")
    institutions = filter_raw.get("institution_ids") or []
    if not isinstance(institutions, list) or any(not isinstance(i, str) for i in institutions):
        raise bad("spec.filter.institution_ids", "INVALID", "Give a list of ids.")
    columns_raw = raw.get("columns")
    if not isinstance(columns_raw, list) or not columns_raw:
        raise bad("spec.columns", "REQUIRED", "Add at least one column.")
    if len(columns_raw) > MAX_COLUMNS:
        raise bad("spec.columns", "TOO_MANY", f"Use at most {MAX_COLUMNS} columns.")
    columns = [_column(c, i, file_type) for i, c in enumerate(columns_raw)]
    for index, column in enumerate(columns):
        kind = FIELDS[column["field"]][1]
        if (applies_to == "bank" and kind == "wallet") or (
            applies_to == "mobile_wallet" and kind == "bank"
        ):
            raise bad(
                f"spec.columns[{index}].field",
                "NOT_FOR_THIS_LAYOUT",
                "This field does not exist for the payment kind this layout is for.",
            )
    extension = _choice(raw.get("file_extension"), "spec.file_extension", ("csv", "txt"), "")
    return {
        "file_type": file_type,
        "separator": SEPARATORS[separator_raw],
        "quote": quote,
        "header_row": _flag(raw.get("header_row"), "spec.header_row", file_type != "fixed_width"),
        "header_text": header_text,
        "trailer_text": trailer_text,
        "line_ending": _choice(
            raw.get("line_ending"), "spec.line_ending", tuple(LINE_ENDINGS), "crlf"
        ),
        "encoding": _choice(raw.get("encoding"), "spec.encoding", ENCODINGS, "utf-8"),
        "date_format": date_format or "YYYY-MM-DD",
        "amount": {"decimals": decimals, "thousands": thousands, "decimal_mark": mark},
        "debit_account": _text(raw.get("debit_account"), "spec.debit_account", maximum=40),
        "filter": {"kinds": kinds, "institution_ids": institutions},
        "columns": columns,
        "file_extension": extension or ("csv" if file_type == "csv" else "txt"),
    }


def format_amount(value: Decimal, amount: Mapping[str, Any]) -> str:
    decimals = int(amount["decimals"])
    quantum = Decimal(1).scaleb(-decimals)
    rounded = value.quantize(quantum, rounding=ROUND_HALF_UP)
    whole, _, fraction = format(abs(rounded), "f").partition(".")
    thousands = amount["thousands"]
    if thousands:
        groups: list[str] = []
        while len(whole) > 3:
            groups.insert(0, whole[-3:])
            whole = whole[:-3]
        groups.insert(0, whole)
        whole = thousands.join(groups)
    text = whole + (amount["decimal_mark"] + fraction if decimals else "")
    return "-" + text if rounded < 0 else text


def format_date(value: dt.date, name: str) -> str:
    return value.strftime(DATE_FORMATS[name])


def _fill(template: str, values: Mapping[str, str]) -> str:
    return _PLACEHOLDER.sub(lambda m: values.get(m.group(1), m.group(0)), template)


def _local_wallet(number: str) -> str:
    return "0" + number[4:] if number.startswith("+880") else number


def cell_value(
    code: str, column: Mapping[str, Any], row: Mapping[str, Any], ctx: Mapping[str, Any]
) -> str:
    """The text of one cell before padding and quoting."""
    spec = ctx["spec"]
    if code == "amount":
        return format_amount(row["amount"], spec["amount"])
    if code == "serial":
        return str(row["serial"])
    if code == "currency":
        return str(ctx["currency"])
    if code == "wallet_number":
        return _local_wallet(str(row.get("wallet_number", "")))
    if code in ("reference", "constant"):
        values = {
            "company": ctx["company"],
            "run_period": ctx["run_period"],
            "date": ctx["date_text"],
            "currency": ctx["currency"],
            "employee_code": row["employee_code"],
            "employee_name": row["employee_name"],
        }
        return _fill(column["text"], values)
    if code == "wallet_number_intl":
        return str(row.get("wallet_number", ""))
    return str(row.get(code, "") or "")


def _single_line(value: str) -> str:
    return re.sub(r"[\r\n\t]+", " ", value) if value else value


def _quote(value: str, separator: str, mode: str) -> str | None:
    """The cell as written, or ``None`` when it cannot be written without quotes."""
    needs = separator in value or '"' in value or "\r" in value or "\n" in value
    if mode == "all" or (mode == "minimal" and needs):
        return '"' + value.replace('"', '""') + '"'
    return None if needs else value


def render(
    spec: Mapping[str, Any], rows: Sequence[Mapping[str, Any]], run: Mapping[str, Any]
) -> Rendered:
    """The file for ``rows`` (each with the fields of ``FIELDS`` and a Decimal ``amount``).

    ``run`` carries ``company``, ``run_period``, ``currency`` and ``date`` (a date). Problems are
    collected for every row (at most ``MAX_PROBLEMS`` are kept); the content is empty when there
    is one.
    """
    fixed = spec["file_type"] == "fixed_width"
    ending = LINE_ENDINGS[spec["line_ending"]]
    ascii_only = spec["encoding"] == "ascii"
    total = sum((r["amount"] for r in rows), Decimal(0))
    ctx: dict[str, Any] = {
        "spec": spec,
        "company": run["company"],
        "run_period": run["run_period"],
        "currency": run["currency"],
        "date_text": format_date(run["date"], spec["date_format"]),
    }
    file_values = {
        "company": ctx["company"],
        "run_period": ctx["run_period"],
        "date": ctx["date_text"],
        "count": str(len(rows)),
        "total": format_amount(total, spec["amount"]),
        "debit_account": spec["debit_account"],
        "currency": ctx["currency"],
    }
    problems: list[Problem] = []

    def report(row: Mapping[str, Any] | None, column: str, code: str, message: str) -> None:
        if len(problems) < MAX_PROBLEMS:
            who = ("", "") if row is None else (row["employee_code"], row["employee_name"])
            problems.append(
                Problem(
                    code=code, name=f"{who[0]} {who[1]}".strip(), column=column, message=message
                )
            )

    def fixed_cell(value: str, column: Mapping[str, Any]) -> str:
        width = int(column["width"])
        pad = column["pad"]
        return value.rjust(width, pad) if column["align"] == "right" else value.ljust(width, pad)

    def text_lines(block: str) -> list[str]:
        out = []
        for line in block.splitlines():
            filled = _fill(line, file_values)
            if ascii_only and not filled.isascii():
                report(
                    None,
                    "header or trailer",
                    "NOT_ASCII",
                    "A header or trailer line has characters ASCII cannot hold.",
                )
            out.append(filled)
        return out

    lines = text_lines(spec["header_text"])
    separator = spec["separator"]
    columns = spec["columns"]
    if spec["header_row"]:
        labels = [c["label"] for c in columns]
        if fixed:
            lines.append(
                "".join(
                    fixed_cell(label[: int(c["width"])], c)
                    for label, c in zip(labels, columns, strict=True)
                )
            )
        else:
            for label in labels:
                if _quote(label, separator, spec["quote"]) is None:
                    report(None, label, "BAD_VALUE", "A column title contains the separator.")
            lines.append(
                separator.join(_quote(label, separator, spec["quote"]) or label for label in labels)
            )
    for row in rows:
        cells: list[str] = []
        for column in columns:
            code = column["field"]
            value = _single_line(cell_value(code, column, row, ctx))
            if ascii_only and not value.isascii():
                report(
                    row,
                    column["label"],
                    "NOT_ASCII",
                    "Has characters the ASCII encoding cannot hold.",
                )
            if fixed:
                if len(value) > int(column["width"]):
                    report(
                        row,
                        column["label"],
                        "TOO_LONG",
                        f"Is {len(value)} characters; the column holds {column['width']}.",
                    )
                cells.append(fixed_cell(value, column))
                continue
            if spec["file_type"] == "csv" and FIELDS[code][2]:
                value = csv_cell(value)
            written = _quote(value, separator, spec["quote"])
            if written is None:
                report(
                    row,
                    column["label"],
                    "BAD_VALUE",
                    "Has the separator, a quote or a line break, which this layout does not quote.",
                )
                written = value
            cells.append(written)
        lines.append(("" if fixed else separator).join(cells))
    lines.extend(text_lines(spec["trailer_text"]))
    if problems:
        return Rendered(problems=problems)
    text = ending.join(lines) + ending
    return Rendered(content=text.encode("ascii" if ascii_only else "utf-8"))
