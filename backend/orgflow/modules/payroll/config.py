"""Salary components, structures and employee salary history (PAY-01 to PAY-05).

Every write is audited. Salary amounts are sensitive (BR-56, BR-97): the audit entry says that a
value changed but never records it. A change here marks calculated, unfinalized runs stale, so
nobody finalizes a run that no longer matches its inputs.
"""

import datetime as dt
import re
from collections.abc import Mapping
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common import clock
from orgflow.common.errors import Conflict, DependencyViolation, NotFound, ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.payroll.models import (
    EmployeeSalary,
    PayrollRun,
    RunAdjustment,
    SalaryComponent,
    SalaryOverride,
    SalaryStructure,
    StructureLine,
)
from orgflow.modules.people.interface import employee as find_employee

MODULE = "payroll"
STRUCTURES = "payroll.structures"
RESERVED_CODES = frozenset(
    {"BASIC", "UNPAID_LEAVE", "ADJUSTMENT", "INCOME_TAX", "PF_EMP", "PF_CO", "BONUS"}
)
MAX_MONEY = Decimal("9999999999.99")
MAX_PERCENT = Decimal("1000")
_CODE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$")
AMOUNT_CALCS = frozenset(
    {"fixed", "per_day", "per_unpaid_day", "per_absent_day", "per_overtime_hour"}
)
KINDS = tuple(k for k, _ in SalaryComponent.Kind.choices)
CALCULATIONS = tuple(c for c, _ in SalaryComponent.Calculation.choices)


def bad(field: str | None, code: str, message: str) -> ValidationFailed:
    return ValidationFailed(details=[{"field": field, "code": code, "message": message}])


def money(value: Any, field: str, *, required: bool = False) -> Decimal | None:
    if value in (None, ""):
        if required:
            raise bad(field, "REQUIRED", "This field is required.")
        return None
    if isinstance(value, bool) or not isinstance(value, (int, str, float, Decimal)):
        raise bad(field, "INVALID", "Give an amount.")
    try:
        number = Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except InvalidOperation:
        raise bad(field, "INVALID", "Give an amount.") from None
    if not number.is_finite() or number < 0 or number > MAX_MONEY:
        raise bad(field, "INVALID", "Give an amount from 0 to 9,999,999,999.99.")
    return number


def percent(value: Any, field: str) -> Decimal | None:
    if value in (None, ""):
        return None
    if isinstance(value, bool) or not isinstance(value, (int, str, float, Decimal)):
        raise bad(field, "INVALID", "Give a percentage.")
    try:
        number = Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except InvalidOperation:
        raise bad(field, "INVALID", "Give a percentage.") from None
    if not number.is_finite() or number < 0 or number > MAX_PERCENT:
        raise bad(field, "INVALID", "Give a percentage from 0 to 1000.")
    return number


def text(value: Any, field: str, *, maximum: int, required: bool = True) -> str:
    if value is None or (isinstance(value, str) and not value.strip()):
        if required:
            raise bad(field, "REQUIRED", "This field is required.")
        return ""
    if not isinstance(value, str):
        raise bad(field, "INVALID", "Give text.")
    cleaned = value.strip()
    if len(cleaned) > maximum:
        raise bad(field, "TOO_LONG", f"Use at most {maximum} characters.")
    return cleaned


def parse_date(value: Any, field: str) -> dt.date:
    if not isinstance(value, str):
        raise bad(field, "REQUIRED", "Give a date (YYYY-MM-DD).")
    try:
        return dt.date.fromisoformat(value.strip())
    except ValueError:
        raise bad(field, "INVALID", "Use the form YYYY-MM-DD.") from None


def unknown_fields(data: Mapping[str, Any], known: set[str]) -> None:
    extra = sorted(set(data) - known)
    if extra:
        raise bad(extra[0], "UNKNOWN", "This field does not exist.")


def is_own(user: Any, employee_id: Any) -> bool:
    """Whether ``employee_id`` is the person ``user`` is. Salary changes for yourself are refused
    (``salary_changes``); inputs and adjustments are still recorded as security entries."""
    own = getattr(user, "employee_id", None)
    return bool(own) and str(own) == str(employee_id)


def mark_stale() -> None:
    """Runs that were calculated and are not final no longer match their inputs.

    First every run that is not final is locked (in primary-key order, so two callers cannot
    deadlock). A calculation holds its run's row lock until it commits, so this waits for any
    calculation in progress, including the first calculation of a draft run. The update then
    reads the committed status, so the finished run is marked stale even when the calculation
    cleared the mark and read the old values. Calculations never lock salaries, structures or
    components, so the wait cannot be circular."""
    open_ids = list(
        PayrollRun.objects.select_for_update()
        .exclude(status=PayrollRun.Status.FINALIZED)
        .order_by("pk")
        .values_list("pk", flat=True)
    )
    PayrollRun.objects.filter(
        pk__in=open_ids,
        status__in=[PayrollRun.Status.CALCULATED, PayrollRun.Status.CALCULATING],
    ).update(stale=True, updated_at=clock.now())


# --- components ---------------------------------------------------------------------------------


def component_snapshot(c: SalaryComponent) -> dict[str, Any]:
    return {
        "code": c.code,
        "name": c.name,
        "kind": c.kind,
        "calculation": c.calculation,
        "default_amount": c.default_amount,
        "default_percent": c.default_percent,
        "is_active": c.is_active,
        "order": c.order,
    }


def get_component(component_id: Any) -> SalaryComponent | None:
    try:
        return SalaryComponent.objects.filter(pk=component_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _check_values(
    calculation: str, amount: Decimal | None, pct: Decimal | None, prefix: str
) -> None:
    if calculation == "percent_of_basic":
        if amount is not None:
            raise bad(f"{prefix}amount", "INVALID", "A percentage component takes a percentage.")
    else:
        if pct is not None:
            raise bad(
                f"{prefix}percent", "INVALID", "Only a percent-of-basic component has a percentage."
            )


_DEDUCTION_ONLY = ("per_unpaid_day", "per_absent_day")


def _check_kind(calculation: str, kind: str) -> None:
    if calculation in _DEDUCTION_ONLY and kind != "deduction":
        raise bad("kind", "INVALID", "A per-unpaid-day or per-absent-day component is a deduction.")


def _in_use(component: SalaryComponent) -> bool:
    """Used by a structure or a person's override (their values depend on the calculation)."""
    return (
        StructureLine.objects.filter(component=component).exists()
        or SalaryOverride.objects.filter(component=component).exists()
    )


_COMPONENT_FIELDS = {
    "code",
    "name",
    "kind",
    "calculation",
    "default_amount",
    "default_percent",
    "taxable",
    "is_active",
    "order",
}


def _component_values(data: Mapping[str, Any], current: SalaryComponent | None) -> dict[str, Any]:
    values: dict[str, Any] = {}
    creating = current is None
    if creating or "code" in data:
        code = text(data.get("code"), "code", maximum=20)
        if not _CODE.match(code) or code.upper() in RESERVED_CODES:
            raise bad("code", "INVALID", "Use letters, digits, - or _ (not a reserved code).")
        values["code"] = code.upper()
    if creating or "name" in data:
        values["name"] = text(data.get("name"), "name", maximum=100)
    if creating or "kind" in data:
        if data.get("kind") not in KINDS:
            raise bad("kind", "INVALID", "Choose earning or deduction.")
        values["kind"] = data["kind"]
    if creating or "calculation" in data:
        if data.get("calculation") not in CALCULATIONS:
            raise bad("calculation", "INVALID", "Choose how the amount is calculated.")
        values["calculation"] = data["calculation"]
    if "default_amount" in data:
        values["default_amount"] = money(data["default_amount"], "default_amount")
    if "default_percent" in data:
        values["default_percent"] = percent(data["default_percent"], "default_percent")
    for name in ("taxable", "is_active"):
        if name in data:
            if not isinstance(data[name], bool):
                raise bad(name, "INVALID", "Use true or false.")
            values[name] = data[name]
    if "order" in data:
        order = data["order"]
        if isinstance(order, bool) or not isinstance(order, int) or not 0 <= order <= 65535:
            raise bad("order", "INVALID", "Use a whole number from 0 to 65535.")
        values["order"] = order
    return values


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def create_component(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> SalaryComponent:
    unknown_fields(data, _COMPONENT_FIELDS)
    values = _component_values(data, None)
    _check_values(
        values["calculation"],
        values.get("default_amount"),
        values.get("default_percent"),
        "default_",
    )
    _check_kind(values["calculation"], values["kind"])
    try:
        with transaction.atomic():
            component = SalaryComponent.objects.create(**values)
    except IntegrityError:
        raise Conflict("A component with this code or name already exists.") from None
    record(
        module=MODULE,
        action="payroll_component.create",
        entity_type="payroll_component",
        entity_id=component.pk,
        actor=actor,
        after=component_snapshot(component),
    )
    return component


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def update_component(
    component_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> SalaryComponent:
    unknown_fields(data, _COMPONENT_FIELDS)
    found = get_component(component_id)
    if found is None:
        raise NotFound("Component not found.")
    component = SalaryComponent.objects.select_for_update().get(pk=found.pk)
    before = component_snapshot(component)
    values = _component_values(data, component)
    if values.get("calculation", component.calculation) != component.calculation and _in_use(
        component
    ):
        raise DependencyViolation(
            "This component is used by a salary structure or an employee. Create a new component "
            "for the other way of calculating instead of changing this one."
        )
    for name, value in values.items():
        setattr(component, name, value)
    _check_values(
        component.calculation, component.default_amount, component.default_percent, "default_"
    )
    _check_kind(component.calculation, component.kind)
    try:
        with transaction.atomic():
            component.save()
    except IntegrityError:
        raise Conflict("A component with this code or name already exists.") from None
    after = component_snapshot(component)
    if after != before:
        record(
            module=MODULE,
            action="payroll_component.update",
            entity_type="payroll_component",
            entity_id=component.pk,
            actor=actor,
            before=before,
            after=after,
        )
        mark_stale()
    return component


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def delete_component(component_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    found = get_component(component_id)
    if found is None:
        raise NotFound("Component not found.")
    component = SalaryComponent.objects.select_for_update().get(pk=found.pk)
    if (
        StructureLine.objects.filter(component=component).exists()
        or SalaryOverride.objects.filter(component=component).exists()
        or RunAdjustment.objects.filter(component=component).exists()
    ):
        raise DependencyViolation("This component is in use. Deactivate it instead of deleting it.")
    before = component_snapshot(component)
    component.delete()
    record(
        module=MODULE,
        action="payroll_component.delete",
        entity_type="payroll_component",
        entity_id=found.pk,
        actor=actor,
        before=before,
    )


def components(*, include_inactive: bool = True) -> Any:
    queryset = SalaryComponent.objects.all()
    return queryset if include_inactive else queryset.filter(is_active=True)


# --- structures ---------------------------------------------------------------------------------


def _line_values(
    raw: Any, index: int, seen: set[Any]
) -> tuple[SalaryComponent, Decimal | None, Decimal | None]:
    prefix = f"lines.{index}."
    if not isinstance(raw, Mapping):
        raise bad(f"lines.{index}", "INVALID", "Each line is {component_id, amount, percent}.")
    unknown_fields(raw, {"component_id", "amount", "percent"})
    component = get_component(raw.get("component_id"))
    if component is None:
        raise bad(f"{prefix}component_id", "NOT_FOUND", "The component was not found.")
    if component.pk in seen:
        raise bad(f"{prefix}component_id", "DUPLICATE", "A component can be listed once.")
    seen.add(component.pk)
    amount = money(raw.get("amount"), f"{prefix}amount")
    pct = percent(raw.get("percent"), f"{prefix}percent")
    _check_values(component.calculation, amount, pct, prefix)
    return component, amount, pct


def structure_snapshot(s: SalaryStructure) -> dict[str, Any]:
    lines = sorted(
        f"{line.component.code}={line.amount if line.amount is not None else ''}"
        f"/{line.percent if line.percent is not None else ''}"
        for line in s.lines.select_related("component")
    )
    return {
        "name": s.name,
        "description": s.description,
        "is_active": s.is_active,
        "lines": lines,
    }


def get_structure(structure_id: Any) -> SalaryStructure | None:
    try:
        return SalaryStructure.objects.filter(pk=structure_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _replace_lines(structure: SalaryStructure, raw_lines: Any) -> None:
    if not isinstance(raw_lines, list) or len(raw_lines) > 100:
        raise bad("lines", "INVALID", "Give a list of up to 100 lines.")
    seen: set[Any] = set()
    parsed = [_line_values(raw, i, seen) for i, raw in enumerate(raw_lines)]
    structure.lines.all().delete()
    StructureLine.objects.bulk_create(
        [
            StructureLine(structure=structure, component=component, amount=amount, percent=pct)
            for component, amount, pct in parsed
        ]
    )


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def create_structure(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> SalaryStructure:
    unknown_fields(data, {"name", "description", "is_active", "lines"})
    try:
        with transaction.atomic():
            structure = SalaryStructure.objects.create(
                name=text(data.get("name"), "name", maximum=100),
                description=text(
                    data.get("description"), "description", maximum=300, required=False
                ),
                is_active=bool(data.get("is_active", True)),
            )
            _replace_lines(structure, data.get("lines", []))
    except IntegrityError:
        raise Conflict("A structure with this name already exists.") from None
    record(
        module=MODULE,
        action="payroll_structure.create",
        entity_type="payroll_structure",
        entity_id=structure.pk,
        actor=actor,
        after=structure_snapshot(structure),
    )
    return structure


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def update_structure(
    structure_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> SalaryStructure:
    unknown_fields(data, {"name", "description", "is_active", "lines"})
    found = get_structure(structure_id)
    if found is None:
        raise NotFound("Structure not found.")
    structure = SalaryStructure.objects.select_for_update().get(pk=found.pk)
    before = structure_snapshot(structure)
    if "name" in data:
        structure.name = text(data["name"], "name", maximum=100)
    if "description" in data:
        structure.description = text(
            data["description"], "description", maximum=300, required=False
        )
    if "is_active" in data:
        if not isinstance(data["is_active"], bool):
            raise bad("is_active", "INVALID", "Use true or false.")
        structure.is_active = data["is_active"]
    try:
        with transaction.atomic():
            structure.save()
            if "lines" in data:
                _replace_lines(structure, data["lines"])
    except IntegrityError:
        raise Conflict("A structure with this name already exists.") from None
    after = structure_snapshot(structure)
    if after != before:
        record(
            module=MODULE,
            action="payroll_structure.update",
            entity_type="payroll_structure",
            entity_id=structure.pk,
            actor=actor,
            before=before,
            after=after,
        )
        mark_stale()
    return structure


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def delete_structure(structure_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    found = get_structure(structure_id)
    if found is None:
        raise NotFound("Structure not found.")
    structure = SalaryStructure.objects.select_for_update().get(pk=found.pk)
    if EmployeeSalary.objects.filter(structure=structure).exists():
        raise DependencyViolation(
            "Employees have salaries on this structure. Deactivate it instead."
        )
    before = structure_snapshot(structure)
    structure.delete()
    record(
        module=MODULE,
        action="payroll_structure.delete",
        entity_type="payroll_structure",
        entity_id=found.pk,
        actor=actor,
        before=before,
    )


def structures(*, include_inactive: bool = True) -> Any:
    queryset = SalaryStructure.objects.prefetch_related("lines__component")
    return queryset if include_inactive else queryset.filter(is_active=True)


# --- employee salary ----------------------------------------------------------------------------


def salary_snapshot(s: EmployeeSalary) -> dict[str, Any]:
    return {
        "structure": s.structure.name,
        "basic": s.basic,
        "effective_from": s.effective_from,
        "effective_to": s.effective_to,
        "overrides": sorted(
            f"{o.component.code}={o.amount if o.amount is not None else ''}"
            f"/{o.percent if o.percent is not None else ''}"
            for o in s.overrides.select_related("component")
        ),
    }


_SENSITIVE = ("basic", "overrides")


def parse_salary(data: Mapping[str, Any]) -> dict[str, Any]:
    """Validate the body of a salary (structure, basic, start date, overrides) and return it
    normalized: ``structure``, ``basic``, ``start`` and ``overrides`` as ``(component, amount,
    percent)`` rows. Nothing is written."""
    structure = get_structure(data.get("structure_id"))
    if structure is None or not structure.is_active:
        raise bad("structure_id", "INVALID", "Choose an active salary structure.")
    basic = money(data.get("basic"), "basic", required=True)
    if basic is None or basic <= 0:
        raise bad("basic", "INVALID", "The basic salary must be more than zero.")
    start = parse_date(data.get("effective_from"), "effective_from")
    raw_overrides = data.get("overrides", [])
    if not isinstance(raw_overrides, list) or len(raw_overrides) > 100:
        raise bad("overrides", "INVALID", "Give a list of up to 100 overrides.")
    seen: set[Any] = set()
    parsed = []
    for index, raw in enumerate(raw_overrides):
        component, amount, pct = _line_values(raw, index, seen)
        if amount is None and pct is None:
            raise bad(f"lines.{index}.amount", "REQUIRED", "Give an amount or a percentage.")
        parsed.append((component, amount, pct))
    return {"structure": structure, "basic": basic, "start": start, "overrides": parsed}


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def assign_salary(
    employee_id: Any, data: Mapping[str, Any], *, user: Any = None, actor: Actor = SYSTEM_ACTOR
) -> EmployeeSalary:
    """Give an employee a salary from ``effective_from``. The open record ends the day before.

    This is the write itself. People's requests go through ``salary_changes`` (a second person
    approves them); seeds and the approval call this directly."""
    unknown_fields(data, {"structure_id", "basic", "effective_from", "overrides"})
    employee = find_employee(employee_id)
    if employee is None:
        raise NotFound("Employee not found.")
    values = parse_salary(data)
    structure, basic, start, parsed = (
        values["structure"],
        values["basic"],
        values["start"],
        values["overrides"],
    )
    history = list(EmployeeSalary.objects.select_for_update().filter(employee_id=employee.pk))
    latest = max(history, key=lambda s: s.effective_from, default=None)
    if latest is not None and start <= latest.effective_from:
        raise bad(
            "effective_from",
            "DATE_ORDER",
            "Add salary changes in date order: the new salary must start after "
            f"{latest.effective_from.isoformat()}.",
        )
    closed = None
    if latest is not None and latest.effective_to is None:
        before_close = salary_snapshot(latest)
        latest.effective_to = start - dt.timedelta(days=1)
        latest.save(update_fields=["effective_to"])
        closed = (latest, before_close)
    salary = EmployeeSalary.objects.create(
        employee=employee,
        structure=structure,
        basic=basic,
        effective_from=start,
        created_by=user if getattr(user, "pk", None) else None,
    )
    SalaryOverride.objects.bulk_create(
        [SalaryOverride(salary=salary, component=c, amount=a, percent=p) for c, a, p in parsed]
    )
    record(
        module=MODULE,
        action="employee_salary.assign",
        entity_type="employee_salary",
        entity_id=salary.pk,
        actor=actor,
        after={"employee": str(employee.pk), **salary_snapshot(salary)},
        sensitive_fields=_SENSITIVE,
    )
    if closed is not None:
        record(
            module=MODULE,
            action="employee_salary.close",
            entity_type="employee_salary",
            entity_id=closed[0].pk,
            actor=actor,
            before=closed[1],
            after=salary_snapshot(closed[0]),
            sensitive_fields=_SENSITIVE,
        )
    mark_stale()
    return salary


def salary_history(employee_id: Any) -> Any:
    return (
        EmployeeSalary.objects.filter(employee_id=employee_id)
        .select_related("structure")
        .prefetch_related("overrides__component")
        .order_by("-effective_from")
    )
