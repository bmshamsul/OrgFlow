"""Statutory payroll settings HR keeps (PO decision 2026-12-24): income tax years, the provident
fund, gratuity and bonus types, the tax declarations of employees, and the resolution of all of
it into a run's snapshot (``resolve_*``), so ``calc.compute`` only does arithmetic (BR-54).

Nothing statutory is hard-coded. ``defaults.py`` holds the common Bangladesh values a new
installation starts with; every one of them is "to confirm" with the company's accountant.
Every change is a security-level audit entry that never records an amount (BR-56, BR-97), and it
marks open runs stale.
"""

import datetime as dt
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common.errors import Conflict, DependencyViolation, NotFound
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.payroll import attendance_pay, overtime, statutory
from orgflow.modules.payroll.config import bad, mark_stale, money, parse_date, text, unknown_fields
from orgflow.modules.payroll.models import (
    BonusType,
    EmployeeSalary,
    PayrollRun,
    PayrollSettings,
    RunLine,
    SalaryComponent,
    TaxDeclaration,
    TaxYear,
)

MODULE = "payroll"
STRUCTURES = "payroll.structures"
MODES = tuple(m for m, _ in PayrollSettings.ContributionMode.choices)
BONUS_CALCULATIONS = tuple(c for c, _ in BonusType.Calculation.choices)
MAX_SLABS = 20
MAX_MONTHS = 600

# Everything numeric is masked in the audit log: only that it changed is recorded.
_SETTINGS_MASKED = (
    "pf_employee_value",
    "pf_company_value",
    "pf_vesting",
    "gratuity_months_per_year",
    "gratuity_min_years",
    "pf_eligible_months",
)
_YEAR_MASKED = (
    "slabs",
    "minimum_tax",
    "rebate_percent",
    "rebate_cap_percent",
    "rebate_cap_amount",
    "exemptions",
)
_BONUS_MASKED = ("value", "eligible_after_months")
_DECLARATION_MASKED = ("investment", "other_income", "tax_paid_elsewhere", "note")


# --- parsing helpers ----------------------------------------------------------------------------


def _decimal(
    value: Any, name: str, *, low: Decimal, high: Decimal, places: str = "0.01", message: str
) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (int, str, float, Decimal)):
        raise bad(name, "INVALID", message)
    try:
        number = Decimal(str(value)).quantize(Decimal(places), rounding=ROUND_HALF_UP)
    except InvalidOperation:
        raise bad(name, "INVALID", message) from None
    if not number.is_finite() or not low <= number <= high:
        raise bad(name, "OUT_OF_RANGE", message)
    return number


def _rate(value: Any, name: str) -> Decimal:
    return _decimal(
        value,
        name,
        low=Decimal(0),
        high=Decimal(100),
        message="Give a percentage from 0 to 100.",
    )


def _count(value: Any, name: str, *, high: int) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, str)):
        raise bad(name, "INVALID", "Give a whole number.")
    try:
        number = Decimal(str(value))
    except InvalidOperation:
        raise bad(name, "INVALID", "Give a whole number.") from None
    if not number.is_finite() or number != number.to_integral_value() or not 0 <= number <= high:
        raise bad(name, "OUT_OF_RANGE", f"Give a whole number from 0 to {high}.")
    return int(number)


def _flag(value: Any, name: str) -> bool:
    if not isinstance(value, bool):
        raise bad(name, "INVALID", "Give true or false.")
    return value


def _object(value: Any, name: str, known: set[str]) -> Mapping[str, Any]:
    if not isinstance(value, Mapping):
        raise bad(name, "INVALID", "Give an object.")
    unknown_fields(value, known)
    return value


# --- company settings (income tax switch, provident fund, gratuity) ------------------------------


def settings_snapshot(s: PayrollSettings) -> dict[str, Any]:
    return {
        "tax_enabled": s.tax_enabled,
        "pf_enabled": s.pf_enabled,
        "pf_employee_mode": s.pf_employee_mode,
        "pf_employee_value": str(s.pf_employee_value),
        "pf_company_mode": s.pf_company_mode,
        "pf_company_value": str(s.pf_company_value),
        "pf_eligible_months": s.pf_eligible_months,
        "pf_vesting": s.pf_vesting,
        "gratuity_enabled": s.gratuity_enabled,
        "gratuity_months_per_year": str(s.gratuity_months_per_year),
        "gratuity_min_years": s.gratuity_min_years,
    }


def parse_vesting(value: Any) -> list[dict[str, int | str]]:
    if not isinstance(value, list) or len(value) > MAX_SLABS:
        raise bad("vesting", "INVALID", "Give a list of service steps.")
    steps: list[dict[str, int | str]] = []
    seen: set[int] = set()
    for n, step in enumerate(value):
        body = _object(step, f"vesting.{n}", {"years", "percent"})
        years = _count(body.get("years"), f"vesting.{n}.years", high=60)
        if years in seen:
            raise bad(f"vesting.{n}.years", "DUPLICATE", "Each step needs different years.")
        seen.add(years)
        steps.append({"years": years, "percent": str(_rate(body.get("percent"), "percent"))})
    return sorted(steps, key=lambda s: int(s["years"]))


@requires_module(MODULE, STRUCTURES)
def update_statutory(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> PayrollSettings:
    """Change the income tax switch, the provident fund and gratuity settings (partial update)."""
    unknown_fields(data, {"tax_enabled", "pf", "gratuity"})
    overtime.get_settings()
    with transaction.atomic():
        current = PayrollSettings.objects.select_for_update().get(key="main")
        before = settings_snapshot(current)
        if "tax_enabled" in data:
            current.tax_enabled = _flag(data["tax_enabled"], "tax_enabled")
        if "pf" in data:
            pf = _object(
                data["pf"],
                "pf",
                {"enabled", "employee", "company", "eligible_months", "vesting"},
            )
            if "enabled" in pf:
                current.pf_enabled = _flag(pf["enabled"], "pf.enabled")
            for who in ("employee", "company"):
                if who not in pf:
                    continue
                part = _object(pf[who], f"pf.{who}", {"mode", "value"})
                mode = part.get("mode", getattr(current, f"pf_{who}_mode"))
                if mode not in MODES:
                    raise bad(f"pf.{who}.mode", "INVALID", "Choose percent of basic or fixed.")
                setattr(current, f"pf_{who}_mode", mode)
                if "value" in part:
                    setattr(
                        current,
                        f"pf_{who}_value",
                        _decimal(
                            part["value"],
                            f"pf.{who}.value",
                            low=Decimal(0),
                            high=Decimal(100) if mode == "percent" else Decimal("9999999999.99"),
                            message="Give a percentage up to 100 or an amount.",
                        ),
                    )
                elif mode == "percent" and getattr(current, f"pf_{who}_value") > 100:
                    raise bad(f"pf.{who}.value", "OUT_OF_RANGE", "Give a percentage up to 100.")
            if "eligible_months" in pf:
                current.pf_eligible_months = _count(
                    pf["eligible_months"], "pf.eligible_months", high=240
                )
            if "vesting" in pf:
                current.pf_vesting = parse_vesting(pf["vesting"])
        if "gratuity" in data:
            gr = _object(data["gratuity"], "gratuity", {"enabled", "months_per_year", "min_years"})
            if "enabled" in gr:
                current.gratuity_enabled = _flag(gr["enabled"], "gratuity.enabled")
            if "months_per_year" in gr:
                current.gratuity_months_per_year = _decimal(
                    gr["months_per_year"],
                    "gratuity.months_per_year",
                    low=Decimal(0),
                    high=Decimal(12),
                    message="Give months of basic from 0 to 12.",
                )
            if "min_years" in gr:
                current.gratuity_min_years = _count(gr["min_years"], "gratuity.min_years", high=60)
        after = settings_snapshot(current)
        if after != before:
            current.save()
            record(
                module=MODULE,
                action="payroll_statutory.update",
                entity_type="payroll_settings",
                entity_id=current.pk,
                actor=actor,
                before=before,
                after=after,
                sensitive_fields=_SETTINGS_MASKED,
                security=True,
            )
            mark_stale()
    return current


def settings_policy(s: PayrollSettings) -> dict[str, Any]:
    """The fund settings as stored in a run's snapshot."""
    return {
        "employee": {"mode": s.pf_employee_mode, "value": str(s.pf_employee_value)},
        "company": {"mode": s.pf_company_mode, "value": str(s.pf_company_value)},
        "eligible_months": s.pf_eligible_months,
        "vesting": list(s.pf_vesting or []),
    }


def gratuity_policy(s: PayrollSettings) -> dict[str, Any]:
    return {"months_per_year": str(s.gratuity_months_per_year), "min_years": s.gratuity_min_years}


# --- tax years ----------------------------------------------------------------------------------


def year_snapshot(y: TaxYear) -> dict[str, Any]:
    return {
        "label": y.label,
        "start_date": y.start_date.isoformat(),
        "end_date": y.end_date.isoformat(),
        "is_active": y.is_active,
        "slabs": y.slabs,
        "minimum_tax": str(y.minimum_tax),
        "rebate_percent": str(y.rebate_percent),
        "rebate_cap_percent": None if y.rebate_cap_percent is None else str(y.rebate_cap_percent),
        "rebate_cap_amount": None if y.rebate_cap_amount is None else str(y.rebate_cap_amount),
        "exemptions": y.exemptions,
    }


def tax_years(*, active_only: bool = False) -> Any:
    rows = TaxYear.objects.all()
    return rows.filter(is_active=True) if active_only else rows


def get_tax_year(year_id: Any) -> TaxYear | None:
    try:
        return TaxYear.objects.filter(pk=year_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def parse_slabs(value: Any) -> list[dict[str, str | None]]:
    if not isinstance(value, list) or not 1 <= len(value) <= MAX_SLABS:
        raise bad("slabs", "INVALID", f"Give 1 to {MAX_SLABS} tax bands.")
    out: list[dict[str, str | None]] = []
    previous = Decimal(0)
    for n, band in enumerate(value):
        body = _object(band, f"slabs.{n}", {"up_to", "rate"})
        last = n == len(value) - 1
        if body.get("up_to") in (None, ""):
            if not last:
                raise bad(f"slabs.{n}.up_to", "REQUIRED", "Only the last band can be open ended.")
            upper = None
        else:
            upper = money(body["up_to"], f"slabs.{n}.up_to")
            if upper is None or upper <= previous:
                raise bad(
                    f"slabs.{n}.up_to", "ORDER", "Each band must end above the one before it."
                )
            if last:
                raise bad(f"slabs.{n}.up_to", "INVALID", "Leave the last band open ended.")
            previous = upper
        out.append(
            {
                "up_to": None if upper is None else str(upper),
                "rate": str(_rate(body.get("rate"), f"slabs.{n}.rate")),
            }
        )
    return out


def parse_exemptions(value: Any) -> list[dict[str, str | None]]:
    if not isinstance(value, list) or len(value) > 100:
        raise bad("exemptions", "INVALID", "Give a list of exemptions.")
    out: list[dict[str, str | None]] = []
    seen: set[str] = set()
    for n, row in enumerate(value):
        body = _object(row, f"exemptions.{n}", {"component_id", "amount", "percent"})
        component = (
            SalaryComponent.objects.filter(pk=str(body.get("component_id"))).first()
            if (body.get("component_id"))
            else None
        )
        if component is None:
            raise bad(f"exemptions.{n}.component_id", "INVALID", "Choose a salary component.")
        if str(component.pk) in seen:
            raise bad(f"exemptions.{n}.component_id", "DUPLICATE", "List each component once.")
        seen.add(str(component.pk))
        amount = money(body.get("amount"), f"exemptions.{n}.amount")
        percent = (
            None
            if body.get("percent") in (None, "")
            else _rate(body["percent"], f"exemptions.{n}.percent")
        )
        if amount is None and percent is None:
            raise bad(
                f"exemptions.{n}.amount", "REQUIRED", "Give a yearly amount or a percent of basic."
            )
        out.append(
            {
                "component_id": str(component.pk),
                "amount": None if amount is None else str(amount),
                "percent": None if percent is None else str(percent),
            }
        )
    return out


_YEAR_FIELDS = {
    "label",
    "start_date",
    "end_date",
    "is_active",
    "slabs",
    "minimum_tax",
    "rebate_percent",
    "rebate_cap_percent",
    "rebate_cap_amount",
    "exemptions",
}


def _is_month_end(day: dt.date) -> bool:
    return (day + dt.timedelta(days=1)).day == 1


def _year_values(data: Mapping[str, Any], current: TaxYear | None) -> dict[str, Any]:
    values: dict[str, Any] = {}
    if "label" in data or current is None:
        label = text(data.get("label"), "label", maximum=30)
        if not re.fullmatch(r"[\w .\-/]+", label):
            raise bad("label", "INVALID", "Use letters, digits and - / . in the label.")
        values["label"] = label
    if "start_date" in data or current is None:
        values["start_date"] = parse_date(data.get("start_date"), "start_date")
    if "end_date" in data or current is None:
        values["end_date"] = parse_date(data.get("end_date"), "end_date")
    start = values.get("start_date", current.start_date if current else None)
    end = values.get("end_date", current.end_date if current else None)
    if start is not None and start.day != 1:
        raise bad("start_date", "INVALID", "A tax year starts on the first day of a month.")
    if end is not None and not _is_month_end(end):
        raise bad("end_date", "INVALID", "A tax year ends on the last day of a month.")
    if start is not None and end is not None:
        months = (end.year - start.year) * 12 + end.month - start.month + 1
        if months < 1 or months > 24:
            raise bad("end_date", "INVALID", "A tax year lasts 1 to 24 months.")
    if "is_active" in data:
        values["is_active"] = _flag(data["is_active"], "is_active")
    if "slabs" in data or current is None:
        values["slabs"] = parse_slabs(data.get("slabs"))
    if "minimum_tax" in data:
        values["minimum_tax"] = money(data["minimum_tax"], "minimum_tax") or Decimal("0.00")
    if "rebate_percent" in data:
        values["rebate_percent"] = (
            Decimal("0.00")
            if data["rebate_percent"] in (None, "")
            else _rate(data["rebate_percent"], "rebate_percent")
        )
    if "rebate_cap_percent" in data:
        values["rebate_cap_percent"] = (
            None
            if data["rebate_cap_percent"] in (None, "")
            else _rate(data["rebate_cap_percent"], "rebate_cap_percent")
        )
    if "rebate_cap_amount" in data:
        values["rebate_cap_amount"] = money(data["rebate_cap_amount"], "rebate_cap_amount")
    if "exemptions" in data:
        values["exemptions"] = parse_exemptions(data["exemptions"])
    return values


def _no_overlap(start: dt.date, end: dt.date, *, exclude: Any = None) -> None:
    clash = TaxYear.objects.filter(is_active=True, start_date__lte=end, end_date__gte=start)
    if exclude is not None:
        clash = clash.exclude(pk=exclude)
    other = clash.first()
    if other is not None:
        raise Conflict(
            f"The tax year {other.label} is active on some of these dates. "
            "Only one tax year can be active at a time."
        )


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def create_tax_year(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> TaxYear:
    unknown_fields(data, _YEAR_FIELDS)
    values = _year_values(data, None)
    values.setdefault("is_active", True)
    if values["is_active"]:
        _no_overlap(values["start_date"], values["end_date"])
    try:
        with transaction.atomic():
            created = TaxYear.objects.create(**values)
    except IntegrityError:
        raise Conflict("There is already a tax year with this label.") from None
    record(
        module=MODULE,
        action="tax_year.create",
        entity_type="tax_year",
        entity_id=created.pk,
        actor=actor,
        after=year_snapshot(created),
        sensitive_fields=_YEAR_MASKED,
        security=True,
    )
    mark_stale()
    return created


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def update_tax_year(
    year_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> TaxYear:
    unknown_fields(data, _YEAR_FIELDS)
    found = get_tax_year(year_id)
    if found is None:
        raise NotFound("Tax year not found.")
    current = TaxYear.objects.select_for_update().get(pk=found.pk)
    before = year_snapshot(current)
    for name, value in _year_values(data, current).items():
        setattr(current, name, value)
    if current.is_active:
        _no_overlap(current.start_date, current.end_date, exclude=current.pk)
    try:
        with transaction.atomic():
            current.save()
    except IntegrityError:
        raise Conflict("There is already a tax year with this label.") from None
    after = year_snapshot(current)
    if after != before:
        record(
            module=MODULE,
            action="tax_year.update",
            entity_type="tax_year",
            entity_id=current.pk,
            actor=actor,
            before=before,
            after=after,
            sensitive_fields=_YEAR_MASKED,
            security=True,
        )
        mark_stale()
    return current


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def delete_tax_year(year_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    found = get_tax_year(year_id)
    if found is None:
        raise NotFound("Tax year not found.")
    current = TaxYear.objects.select_for_update().get(pk=found.pk)
    if current.declarations.exists():
        raise DependencyViolation(
            "Employees have tax declarations for this tax year. Make it inactive instead."
        )
    before = year_snapshot(current)
    current.delete()
    record(
        module=MODULE,
        action="tax_year.delete",
        entity_type="tax_year",
        entity_id=found.pk,
        actor=actor,
        before=before,
        sensitive_fields=_YEAR_MASKED,
        security=True,
    )
    mark_stale()


# --- bonus types --------------------------------------------------------------------------------

_BONUS_FIELDS = {
    "name",
    "calculation",
    "value",
    "eligible_after_months",
    "pro_rata",
    "taxable",
    "is_active",
}


def bonus_snapshot(b: BonusType) -> dict[str, Any]:
    return {
        "name": b.name,
        "calculation": b.calculation,
        "value": str(b.value),
        "eligible_after_months": b.eligible_after_months,
        "pro_rata": b.pro_rata,
        "taxable": b.taxable,
        "is_active": b.is_active,
    }


def bonus_types(*, active_only: bool = False) -> Any:
    rows = BonusType.objects.all()
    return rows.filter(is_active=True) if active_only else rows


def get_bonus_type(bonus_id: Any) -> BonusType | None:
    try:
        return BonusType.objects.filter(pk=bonus_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _bonus_values(data: Mapping[str, Any], current: BonusType | None) -> dict[str, Any]:
    values: dict[str, Any] = {}
    if "name" in data or current is None:
        values["name"] = text(data.get("name"), "name", maximum=100)
    calculation = data.get("calculation", current.calculation if current else None)
    if "calculation" in data or current is None:
        if calculation not in BONUS_CALCULATIONS:
            raise bad("calculation", "INVALID", "Choose percent of basic, of gross or fixed.")
        values["calculation"] = calculation
    if "value" in data or current is None:
        if calculation == "fixed":
            amount = money(data.get("value"), "value", required=True)
            values["value"] = amount
        else:
            values["value"] = _decimal(
                data.get("value"),
                "value",
                low=Decimal(0),
                high=Decimal(1000),
                message="Give a percentage from 0 to 1000.",
            )
    if "eligible_after_months" in data:
        values["eligible_after_months"] = _count(
            data["eligible_after_months"], "eligible_after_months", high=MAX_MONTHS
        )
    for name in ("pro_rata", "taxable", "is_active"):
        if name in data:
            values[name] = _flag(data[name], name)
    return values


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def create_bonus_type(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> BonusType:
    unknown_fields(data, _BONUS_FIELDS)
    values = _bonus_values(data, None)
    try:
        with transaction.atomic():
            created = BonusType.objects.create(**values)
    except IntegrityError:
        raise Conflict("There is already a bonus type with this name.") from None
    record(
        module=MODULE,
        action="bonus_type.create",
        entity_type="bonus_type",
        entity_id=created.pk,
        actor=actor,
        after=bonus_snapshot(created),
        sensitive_fields=_BONUS_MASKED,
        security=True,
    )
    return created


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def update_bonus_type(
    bonus_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> BonusType:
    unknown_fields(data, _BONUS_FIELDS)
    found = get_bonus_type(bonus_id)
    if found is None:
        raise NotFound("Bonus type not found.")
    current = BonusType.objects.select_for_update().get(pk=found.pk)
    before = bonus_snapshot(current)
    for name, value in _bonus_values(data, current).items():
        setattr(current, name, value)
    try:
        with transaction.atomic():
            current.save()
    except IntegrityError:
        raise Conflict("There is already a bonus type with this name.") from None
    after = bonus_snapshot(current)
    if after != before:
        record(
            module=MODULE,
            action="bonus_type.update",
            entity_type="bonus_type",
            entity_id=current.pk,
            actor=actor,
            before=before,
            after=after,
            sensitive_fields=_BONUS_MASKED,
            security=True,
        )
        mark_stale()
    return current


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def delete_bonus_type(bonus_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    found = get_bonus_type(bonus_id)
    if found is None:
        raise NotFound("Bonus type not found.")
    current = BonusType.objects.select_for_update().get(pk=found.pk)
    if PayrollRun.objects.filter(bonus_type_ids__contains=[str(current.pk)]).exists():
        raise DependencyViolation("A payroll run uses this bonus type. Make it inactive instead.")
    before = bonus_snapshot(current)
    current.delete()
    record(
        module=MODULE,
        action="bonus_type.delete",
        entity_type="bonus_type",
        entity_id=found.pk,
        actor=actor,
        before=before,
        sensitive_fields=_BONUS_MASKED,
        security=True,
    )
    mark_stale()


def parse_run_bonus_ids(value: Any) -> list[str]:
    """The bonus types a run pays: active types only, each once (400 for anything else)."""
    if not isinstance(value, list) or len(value) > 50:
        raise bad("bonus_type_ids", "INVALID", "Give a list of bonus types.")
    wanted: list[str] = []
    for raw in value:
        found = get_bonus_type(raw) if isinstance(raw, str) else None
        if found is None or not found.is_active:
            raise bad("bonus_type_ids", "INVALID", "Choose active bonus types.")
        if str(found.pk) not in wanted:
            wanted.append(str(found.pk))
    return wanted


# --- tax declarations ---------------------------------------------------------------------------

_DECLARATION_FIELDS = {"investment", "other_income", "tax_paid_elsewhere", "note"}


def declaration_snapshot(d: TaxDeclaration) -> dict[str, Any]:
    return {
        "tax_year": d.tax_year.label,
        "investment": str(d.investment),
        "other_income": str(d.other_income),
        "tax_paid_elsewhere": str(d.tax_paid_elsewhere),
        "note": d.note,
    }


def declarations_of(employee_id: Any) -> Any:
    return TaxDeclaration.objects.filter(employee_id=employee_id).select_related("tax_year")


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def save_declaration(
    employee_id: Any,
    year_id: Any,
    data: Mapping[str, Any],
    *,
    user: Any = None,
    actor: Actor = SYSTEM_ACTOR,
) -> TaxDeclaration:
    """Create or replace the declaration of one employee for one tax year."""
    unknown_fields(data, _DECLARATION_FIELDS)
    year = get_tax_year(year_id)
    if year is None:
        raise NotFound("Tax year not found.")
    values = {
        name: money(data.get(name), name) or Decimal("0.00")
        for name in ("investment", "other_income", "tax_paid_elsewhere")
    }
    note = text(data.get("note"), "note", maximum=300, required=False)
    existing = (
        TaxDeclaration.objects.select_for_update()
        .select_related("tax_year")
        .filter(employee_id=employee_id, tax_year=year)
        .first()
    )
    before = declaration_snapshot(existing) if existing else None
    if existing is None:
        existing = TaxDeclaration(employee_id=employee_id, tax_year=year)
    for name, value in values.items():
        setattr(existing, name, value)
    existing.note = note
    existing.updated_by = user if getattr(user, "pk", None) else None
    existing.save()
    record(
        module=MODULE,
        action="tax_declaration.save",
        entity_type="tax_declaration",
        entity_id=existing.pk,
        actor=actor,
        before=before,
        after=declaration_snapshot(existing),
        sensitive_fields=_DECLARATION_MASKED,
        context={"employee": str(employee_id)},
        security=True,
    )
    mark_stale()
    return existing


# --- resolution for a run -----------------------------------------------------------------------


def _month_index(year: int, month: int) -> int:
    return year * 12 + month - 1


@dataclass
class RunPolicy:
    """What the statutory settings say for one payroll month, read once per run."""

    tax_on: bool = False
    year: TaxYear | None = None
    exemptions: dict[str, dict[str, Any]] = field(default_factory=dict)
    declarations: dict[Any, TaxDeclaration] = field(default_factory=dict)
    ytd: dict[Any, tuple[Decimal, Decimal]] = field(default_factory=dict)
    pf: dict[str, Any] | None = None
    bonuses: list[dict[str, Any]] = field(default_factory=list)
    year_snapshot: dict[str, Any] = field(default_factory=dict)


def load_run_policy(
    year: int, month: int, employee_ids: Iterable[Any], bonus_ids: Iterable[Any]
) -> RunPolicy:
    s = overtime.get_settings()
    policy = RunPolicy()
    if s.pf_enabled:
        policy.pf = settings_policy(s)
    wanted = [str(b) for b in bonus_ids]
    if wanted:
        policy.bonuses = [
            {
                "id": str(b.pk),
                "name": b.name,
                "calculation": b.calculation,
                "value": str(b.value),
                "eligible_after_months": b.eligible_after_months,
                "pro_rata": b.pro_rata,
                "taxable": b.taxable,
            }
            for b in BonusType.objects.filter(pk__in=wanted, is_active=True).order_by("name")
        ]
    if not s.tax_enabled:
        return policy
    policy.tax_on = True
    first = dt.date(year, month, 1)
    found = TaxYear.objects.filter(is_active=True, start_date__lte=first, end_date__gte=first)
    policy.year = found.first()
    if policy.year is None:
        return policy
    ids = list(employee_ids)
    codes = {
        str(c.pk): c.code
        for c in SalaryComponent.objects.filter(
            pk__in=[e["component_id"] for e in policy.year.exemptions]
        )
    }
    policy.exemptions = {
        codes[e["component_id"]]: {"amount": e["amount"], "percent": e["percent"]}
        for e in policy.year.exemptions
        if e["component_id"] in codes
    }
    policy.year_snapshot = {
        "label": policy.year.label,
        "start_date": policy.year.start_date.isoformat(),
        "end_date": policy.year.end_date.isoformat(),
        "slabs": policy.year.slabs,
        "minimum_tax": str(policy.year.minimum_tax),
        "rebate_percent": str(policy.year.rebate_percent),
        "rebate_cap_percent": (
            None if policy.year.rebate_cap_percent is None else str(policy.year.rebate_cap_percent)
        ),
        "rebate_cap_amount": (
            None if policy.year.rebate_cap_amount is None else str(policy.year.rebate_cap_amount)
        ),
    }
    policy.declarations = {
        d.employee_id: d
        for d in TaxDeclaration.objects.filter(tax_year=policy.year, employee_id__in=ids)
    }
    start_index = _month_index(policy.year.start_date.year, policy.year.start_date.month)
    current_index = _month_index(year, month)
    totals: dict[Any, list[Decimal]] = {}
    for employee_id, memory, run_year, run_month in RunLine.objects.filter(
        run__status=PayrollRun.Status.FINALIZED,
        run__period__year__in={policy.year.start_date.year, policy.year.end_date.year},
        employee_id__in=ids,
    ).values_list("employee_id", "statutory", "run__period__year", "run__period__month"):
        index = _month_index(run_year, run_month)
        tax = (memory or {}).get("tax")
        if tax and start_index <= index < current_index:
            row = totals.setdefault(employee_id, [Decimal(0), Decimal(0)])
            row[0] += Decimal(tax.get("taxable") or 0)
            row[1] += Decimal(tax.get("withheld") or 0)
    policy.ytd = {k: (v[0], v[1]) for k, v in totals.items()}
    return policy


def employee_tax(policy: RunPolicy, employee: Any, year: int, month: int) -> dict[str, Any] | None:
    """The tax terms stored with one employee in a run's snapshot (``None`` when income tax is
    off). With no active tax year the terms say so and the run warns."""
    if not policy.tax_on:
        return None
    if policy.year is None:
        return {"missing": "no_tax_year"}
    end_index = _month_index(policy.year.end_date.year, policy.year.end_date.month)
    if employee.left_on is not None:
        end_index = min(end_index, _month_index(employee.left_on.year, employee.left_on.month))
    remaining = max(end_index - _month_index(year, month) + 1, 1)
    declaration = policy.declarations.get(employee.pk)
    taxable, withheld = policy.ytd.get(employee.pk, (Decimal(0), Decimal(0)))
    return {
        "year": policy.year_snapshot,
        "exemptions": policy.exemptions,
        "investment": str(declaration.investment) if declaration else "0.00",
        "other_income": str(declaration.other_income) if declaration else "0.00",
        "paid_elsewhere": str(declaration.tax_paid_elsewhere) if declaration else "0.00",
        "ytd_taxable": str(taxable),
        "ytd_withheld": str(withheld),
        "remaining_months": remaining,
    }


# --- the provident fund ledger and the gratuity read --------------------------------------------


def pf_ledger(employee: Any, today: dt.date) -> dict[str, Any]:
    """Contributions from the finalized runs of one employee: what the person paid, what the
    company added and how much of that part belongs to the person at today's service."""
    s = overtime.get_settings()
    rows = (
        RunLine.objects.filter(run__status=PayrollRun.Status.FINALIZED, employee=employee)
        .select_related("run__period")
        .order_by("run__period__year", "run__period__month")
    )
    entries: list[dict[str, Any]] = []
    employee_total = company_total = Decimal(0)
    for line in rows:
        part = (line.statutory or {}).get("pf")
        if not part:
            continue
        mine, theirs = Decimal(part["employee"]), Decimal(part["company"])
        employee_total += mine
        company_total += theirs
        entries.append(
            {
                "month": line.run.period.label,
                "employee": mine,
                "company": theirs,
                "balance": employee_total + company_total,
            }
        )
    service = statutory.service_of(
        employee.joined_on, employee.left_on, today.replace(day=1), today
    )
    vested = statutory.vested_percent(list(s.pf_vesting or []), service["months_total"])
    vested_company = statutory.q2(company_total * vested / 100)
    return {
        "enabled": s.pf_enabled,
        "employee_total": employee_total,
        "company_total": company_total,
        "balance": employee_total + company_total,
        "vested_percent": vested,
        "vested_company": vested_company,
        "payable_now": employee_total + vested_company,
        "entries": entries,
    }


def gratuity_of(
    employee: Any, basic: Decimal | None, today: dt.date, *, absence_days: int = 0
) -> dict[str, Any]:
    """The gratuity accrued by one employee today (no payout is made). With the company option on,
    ``absence_days`` (unapproved absence in finalized runs) are taken off the service day by day."""
    s = overtime.get_settings()
    joined = employee.joined_on
    if s.att_gratuity_reduce:
        joined = attendance_pay.shifted_start(joined, absence_days)
    service = statutory.service_of(joined, employee.left_on, today.replace(day=1), today)
    result = statutory.gratuity(gratuity_policy(s), service["months_total"], basic)
    eligible_on: dt.date | None = None
    if joined is not None:
        years = max(s.gratuity_min_years, 1)
        try:
            eligible_on = joined.replace(year=joined.year + years)
        except ValueError:  # 29 February
            eligible_on = joined.replace(year=joined.year + years, day=28)
    return {
        **result,
        "enabled": s.gratuity_enabled,
        "basic": basic,
        "eligible_on": eligible_on,
        "absence_days": absence_days if s.att_gratuity_reduce else 0,
    }


def gratuity_absences(employee_ids: Iterable[Any]) -> dict[Any, int]:
    """Unapproved absence days per employee when the company option is on, else nothing."""
    if not overtime.get_settings().att_gratuity_reduce:
        return {}
    return attendance_pay.absence_days(employee_ids)


def current_basics(employee_ids: Iterable[Any], today: dt.date) -> dict[Any, Decimal]:
    """The basic salary in force today of each employee that has one."""
    found: dict[Any, Decimal] = {}
    for salary in EmployeeSalary.objects.filter(
        employee_id__in=list(employee_ids), effective_from__lte=today
    ).order_by("effective_from"):
        if salary.effective_to is None or salary.effective_to >= today:
            found[salary.employee_id] = salary.basic
    return found
