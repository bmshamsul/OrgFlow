"""The company's final settlement rules (PO decision 2026-12-25 00:34, delivery B).

Everything is HR's to set and every shipped default is a suggestion marked "to confirm" in the
screen: leave encashment (types, cap, one day's basic or gross), gratuity (which exit types are
paid), the provident fund (paid with the settlement or shown only), the notice period (one number
or one per employment type, and which exit types it applies to), advances (deducted or shown) and
whether the attendance effects of the last month apply. Changing the rules never changes a
settlement that is approved: its inputs are frozen in the snapshot (BR-54).
"""

import uuid
from collections.abc import Mapping
from typing import Any

from django.db import transaction

from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.hr.interface import exit_types as hr_exit_types
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.payroll import providers
from orgflow.modules.payroll.config import bad, unknown_fields
from orgflow.modules.payroll.models import SettlementSettings

MODULE = "payroll"
SETTLEMENTS = "payroll.settlements"
PF_MODES = tuple(m for m, _ in SettlementSettings.PfMode.choices)
DEFAULT_GRATUITY_TYPES = ["resignation", "termination", "retirement", "death"]
DEFAULT_NOTICE_TYPES = ["resignation"]
_FIELDS = {
    "leave_type_ids",
    "encash_cap_days",
    "encash_basis",
    "encash_taxable",
    "gratuity_exit_types",
    "gratuity_taxable",
    "pf_mode",
    "notice_days",
    "notice_days_by_type",
    "notice_exit_types",
    "notice_deduct",
    "advances_deduct",
    "apply_attendance_effects",
}
# Which of the defaults are only suggestions: the screen marks them "to confirm".
TO_CONFIRM = sorted(_FIELDS)


def get_settings() -> SettlementSettings:
    found, _ = SettlementSettings.objects.get_or_create(
        key="main",
        defaults={
            "gratuity_exit_types": DEFAULT_GRATUITY_TYPES,
            "notice_exit_types": DEFAULT_NOTICE_TYPES,
        },
    )
    return found


def body(s: SettlementSettings) -> dict[str, Any]:
    return {
        "leave_type_ids": [str(i) for i in s.leave_type_ids or []],
        "encash_cap_days": s.encash_cap_days,
        "encash_basis": s.encash_basis,
        "encash_taxable": s.encash_taxable,
        "gratuity_exit_types": list(s.gratuity_exit_types or []),
        "gratuity_taxable": s.gratuity_taxable,
        "pf_mode": s.pf_mode,
        "notice_days": s.notice_days,
        "notice_days_by_type": dict(s.notice_days_by_type or {}),
        "notice_exit_types": list(s.notice_exit_types or []),
        "notice_deduct": s.notice_deduct,
        "advances_deduct": s.advances_deduct,
        "apply_attendance_effects": s.apply_attendance_effects,
        "to_confirm": TO_CONFIRM,
        "leave_types": providers.encashable_leave_types(),
        "leave_available": providers.leave_balance_available(),
        "advances_available": providers.advances_available(),
        "exit_types": hr_exit_types(),
    }


def _flag(value: Any, name: str) -> bool:
    if not isinstance(value, bool):
        raise bad(name, "INVALID", "Must be true or false.")
    return value


def _whole(value: Any, name: str, low: int, high: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise bad(name, "INVALID", f"Use a whole number from {low} to {high}.")
    return value


def _keys(value: Any, name: str) -> list[str]:
    if not isinstance(value, list) or len(value) > 50:
        raise bad(name, "INVALID", "Send a list.")
    known = {t["key"] for t in hr_exit_types()}
    cleaned: list[str] = []
    for item in value:
        if not isinstance(item, str) or (known and item not in known):
            raise bad(name, "INVALID", "Choose from the exit types.")
        if item not in cleaned:
            cleaned.append(item)
    return cleaned


def _ids(value: Any, name: str) -> list[str]:
    if not isinstance(value, list) or len(value) > 50:
        raise bad(name, "INVALID", "Send a list.")
    known = {str(t["id"]) for t in providers.encashable_leave_types()}
    cleaned: list[str] = []
    for item in value:
        try:
            text = str(uuid.UUID(str(item)))
        except ValueError:
            raise bad(name, "INVALID", "Choose from the leave types.") from None
        if known and text not in known:
            raise bad(name, "INVALID", "Choose from the leave types.")
        if text not in cleaned:
            cleaned.append(text)
    return cleaned


def _by_type(value: Any) -> dict[str, int]:
    if not isinstance(value, dict) or len(value) > 30:
        raise bad("notice_days_by_type", "INVALID", "Send one number of days per employment type.")
    cleaned: dict[str, int] = {}
    for name, days in value.items():
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 100:
            raise bad("notice_days_by_type", "INVALID", "Give each employment type a name.")
        cleaned[name.strip()] = _whole(days, "notice_days_by_type", 0, 365)
    return cleaned


@requires_module(MODULE, SETTLEMENTS)
@transaction.atomic
def update(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> SettlementSettings:
    unknown_fields(data, _FIELDS)
    s = SettlementSettings.objects.select_for_update().get(pk=get_settings().pk)
    changed: list[str] = []
    if "leave_type_ids" in data:
        s.leave_type_ids = _ids(data["leave_type_ids"], "leave_type_ids")
        changed.append("leave_type_ids")
    if "encash_cap_days" in data:
        s.encash_cap_days = _whole(data["encash_cap_days"], "encash_cap_days", 0, 365)
        changed.append("encash_cap_days")
    if "encash_basis" in data:
        if data["encash_basis"] not in ("basic", "gross"):
            raise bad("encash_basis", "INVALID", "Choose basic or gross.")
        s.encash_basis = data["encash_basis"]
        changed.append("encash_basis")
    for name in ("encash_taxable", "gratuity_taxable", "notice_deduct", "advances_deduct"):
        if name in data:
            setattr(s, name, _flag(data[name], name))
            changed.append(name)
    if "apply_attendance_effects" in data:
        s.apply_attendance_effects = _flag(
            data["apply_attendance_effects"], "apply_attendance_effects"
        )
        changed.append("apply_attendance_effects")
    for name in ("gratuity_exit_types", "notice_exit_types"):
        if name in data:
            setattr(s, name, _keys(data[name], name))
            changed.append(name)
    if "pf_mode" in data:
        if data["pf_mode"] not in PF_MODES:
            raise bad("pf_mode", "INVALID", "Choose how the provident fund is shown.")
        s.pf_mode = data["pf_mode"]
        changed.append("pf_mode")
    if "notice_days" in data:
        s.notice_days = _whole(data["notice_days"], "notice_days", 0, 365)
        changed.append("notice_days")
    if "notice_days_by_type" in data:
        s.notice_days_by_type = _by_type(data["notice_days_by_type"])
        changed.append("notice_days_by_type")
    s.save()
    record(
        module=MODULE,
        action="settlement_settings.update",
        entity_type="payroll.settlement_settings",
        entity_id=s.pk,
        actor=actor,
        context={"changed": changed},  # the rules hold no personal amounts; only what changed
        security=True,
    )
    return s
