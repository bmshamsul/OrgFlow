"""Adds the international calling code to every country in
backend/orgflow/modules/organization/reference_data.json, from Google's libphonenumber metadata.
A generator only: `phonenumbers` is not a project dependency.

    uv run --with phonenumbers python scripts/gen_calling_codes.py
"""

import json
from pathlib import Path

import phonenumbers  # type: ignore[import-not-found]

ROOT = Path(__file__).resolve().parents[1]
PATH = ROOT / "backend/orgflow/modules/organization/reference_data.json"
data = json.loads(PATH.read_text(encoding="utf-8"))
missing = []
for country in data["countries"]:
    code = phonenumbers.country_code_for_region(country["code"])
    if code:
        country["calling_code"] = f"+{code}"
    else:
        country.pop("calling_code", None)
        missing.append(country["code"])
base = data["source"].split("; libphonenumber")[0]
data["source"] = f"{base}; libphonenumber {phonenumbers.__version__}"
PATH.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
print(f"calling codes for {len(data['countries']) - len(missing)} countries; none for {missing}")
