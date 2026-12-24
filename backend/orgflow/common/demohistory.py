"""Small helpers shared by the ``seed_demo_history_*`` commands (development and test only).

No business logic lives here: only the environment guard, deterministic dice, and date helpers.
The numbers come from a hash of the parts given, so a run produces the same history every time.
"""

import datetime as dt
import hashlib
from collections.abc import Iterator
from typing import Any
from zoneinfo import ZoneInfo

from django.conf import settings
from django.core.management.base import CommandError, CommandParser

ZONE = ZoneInfo("Asia/Dhaka")
DEFAULT_FROM = dt.date(2024, 1, 1)
WEEKLY_OFF = (4, 5)  # Friday and Saturday (Python: Monday is 0)


def require_dev(name: str) -> None:
    if settings.ORGFLOW_ENV not in ("development", "test"):
        raise CommandError(f"{name} runs only when ORGFLOW_ENV is development or test.")


def add_range_arguments(parser: CommandParser) -> None:
    parser.add_argument("--from", dest="from_date", default=DEFAULT_FROM.isoformat())
    parser.add_argument("--to", dest="to_date", default="", help="Default: today.")


def parse_day(value: str, option: str) -> dt.date:
    try:
        return dt.date.fromisoformat(value)
    except ValueError:
        raise CommandError(f"{option} must be a date as YYYY-MM-DD.") from None


def roll(*parts: Any, modulo: int) -> int:
    """A stable number from 0 to ``modulo - 1`` for these parts."""
    digest = hashlib.sha256("|".join(str(p) for p in parts).encode()).digest()
    return int.from_bytes(digest[:4], "big") % modulo


def pick(options: tuple[Any, ...] | list[Any], *parts: Any) -> Any:
    return options[roll(*parts, modulo=len(options))]


def at(day: dt.date, hour: int = 10, minute: int = 0) -> dt.datetime:
    """The organization-zone time of ``day`` as an aware datetime."""
    return dt.datetime.combine(day, dt.time(hour, minute), tzinfo=ZONE)


def month_starts(start: dt.date, end: dt.date) -> Iterator[dt.date]:
    """The first day of every month that has a day between ``start`` and ``end``."""
    cursor = start.replace(day=1)
    while cursor <= end:
        yield cursor
        cursor = (cursor.replace(day=28) + dt.timedelta(days=4)).replace(day=1)


def month_end(first: dt.date) -> dt.date:
    return (first.replace(day=28) + dt.timedelta(days=4)).replace(day=1) - dt.timedelta(days=1)


def days_between(start: dt.date, end: dt.date) -> Iterator[dt.date]:
    day = start
    while day <= end:
        yield day
        day += dt.timedelta(days=1)


def is_working_day(day: dt.date) -> bool:
    return day.weekday() not in WEEKLY_OFF


def fake_pdf(title: str, lines: tuple[str, ...] = ()) -> bytes:
    """A tiny valid one-page PDF with a title and a few lines of text (fictional demo documents)."""

    def esc(text: str) -> str:
        return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    rows = ["BT /F1 16 Tf 56 780 Td (" + esc(title) + ") Tj ET"]
    for n, line in enumerate(lines[:30]):
        rows.append("BT /F1 10 Tf 56 " + str(750 - 16 * n) + " Td (" + esc(line) + ") Tj ET")
    content = "\n".join(rows).encode("latin-1", "replace")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R "
        b"/Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length " + str(len(content)).encode() + b" >>\nstream\n" + content + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = b"%PDF-1.4\n"
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += str(number).encode() + b" 0 obj\n" + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 " + str(len(objects) + 1).encode() + b"\n0000000000 65535 f \n"
    for offset in offsets:
        out += f"{offset:010d} 00000 n \n".encode()
    out += (
        b"trailer\n<< /Size "
        + str(len(objects) + 1).encode()
        + b" /Root 1 0 R >>\nstartxref\n"
        + str(xref).encode()
        + b"\n%%EOF\n"
    )
    return out
