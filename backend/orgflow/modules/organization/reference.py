"""Fixed reference lists the organization settings choose from (PO rule: fixed data is chosen,
never typed). Generated from the ICU data shipped with Node.js by
``scripts/gen_reference_data.mjs``; IANA time zones are checked against Python's zoneinfo."""

import json
from functools import cache
from pathlib import Path
from typing import Any, TypedDict

LANGUAGES = ({"code": "en", "name": "English"},)  # DR-12: English first


class Reference(TypedDict):
    countries: list[dict[str, str]]
    currencies: list[dict[str, str]]
    timezones: list[str]
    languages: list[dict[str, str]]


@cache
def reference() -> Reference:
    raw: dict[str, Any] = json.loads(
        (Path(__file__).with_name("reference_data.json")).read_text(encoding="utf-8")
    )
    return {
        "countries": raw["countries"],
        "currencies": raw["currencies"],
        "timezones": raw["timezones"],
        "languages": list(LANGUAGES),
    }


@cache
def country_codes() -> frozenset[str]:
    return frozenset(c["code"] for c in reference()["countries"])


@cache
def currency_codes() -> frozenset[str]:
    return frozenset(c["code"] for c in reference()["currencies"])
