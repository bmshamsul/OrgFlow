"""Phone numbers are stored in international (E.164) form: ``+`` country code and number, at most
15 digits, so every number carries its country code (PO rule, 2026-12-13). Spaces, dashes, dots
and brackets typed by people are removed."""

import re

_SEPARATORS = re.compile(r"[\s\-().]")
_E164 = re.compile(r"\+[1-9]\d{6,14}")


def normalize_phone(value: str) -> str | None:
    """The E.164 form of ``value``, ``""`` for an empty value, or ``None`` when it is not valid."""
    compact = _SEPARATORS.sub("", value)
    if not compact:
        return ""
    return compact if _E164.fullmatch(compact) else None


PHONE_MESSAGE = "Choose the country code and enter the number, for example +880 1712 345678."
