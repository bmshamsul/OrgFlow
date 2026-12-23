"""How overtime is paid (PO decision 2026-12-22 23:28, see the decision register).

The company chooses one method in the payroll settings:

* ``none``: overtime is not paid to anyone. Position rules and personal rates are ignored (the
  screens show them greyed), because the company decided not to count overtime.
* ``basic_ratio``: hourly rate = basic / ``overtime_hours_per_month`` x ``overtime_multiplier``,
  rounded half up to 2 decimals.
* ``fixed``: ``overtime_rate`` per hour for everybody.

Two things can replace the company's rate for one person, strongest first:

1. a personal rate: an amount set on the employee's salary for a "per overtime hour" component;
2. a position rule: a rate per hour, or a multiplier of the basic-salary hourly rate, for a job
   title (matched without regard to case).

The amount is ``hours x hourly rate``, rounded half up to 2 decimals once, at the end (the rate
itself is already a 2-decimal amount, so the line always reads as hours x the rate shown).
``resolve`` runs when a run's snapshot is built and its answer is stored with the employee, so a
calculated run never changes when the settings do (BR-54); ``calc.compute`` only does arithmetic.
"""

from collections.abc import Mapping
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common.errors import Conflict, NotFound
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.payroll.config import bad, mark_stale, money, text, unknown_fields
from orgflow.modules.payroll.models import OvertimePositionRule, PayrollSettings

MODULE = "payroll"
STRUCTURES = "payroll.structures"
METHODS = tuple(m for m, _ in PayrollSettings.OvertimeMethod.choices)
MIN_HOURS, MAX_HOURS = 100, 300
MIN_MULTIPLIER, MAX_MULTIPLIER = Decimal("1.00"), Decimal("5.00")
DEFAULT_CODE, DEFAULT_NAME = "OVERTIME", "Overtime"
# Amounts and ratios are not recorded in the audit log (BR-56, BR-97): only that they changed.
_SETTINGS_MASKED = ("overtime_rate", "overtime_multiplier")
_RULE_MASKED = ("rate", "multiplier")
_SETTINGS_FIELDS = {
    "overtime_method",
    "overtime_hours_per_month",
    "overtime_multiplier",
    "overtime_rate",
}
_RULE_FIELDS = {"job_title", "rate", "multiplier", "is_active"}


# --- settings -----------------------------------------------------------------------------------


def get_settings() -> PayrollSettings:
    found, _ = PayrollSettings.objects.get_or_create(key="main")
    return found


def settings_snapshot(s: PayrollSettings) -> dict[str, Any]:
    return {
        "overtime_method": s.overtime_method,
        "overtime_hours_per_month": s.overtime_hours_per_month,
        "overtime_multiplier": str(s.overtime_multiplier),
        "overtime_rate": str(s.overtime_rate),
    }


def _multiplier(value: Any, name: str) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (int, str, float, Decimal)):
        raise bad(name, "INVALID", "Give a multiplier such as 1.50.")
    try:
        number = Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except InvalidOperation:
        raise bad(name, "INVALID", "Give a multiplier such as 1.50.") from None
    if not number.is_finite() or not MIN_MULTIPLIER <= number <= MAX_MULTIPLIER:
        raise bad(name, "OUT_OF_RANGE", "Give a multiplier from 1.00 to 5.00.")
    return number


def _hours(value: Any, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, str)):
        raise bad(name, "INVALID", "Give a whole number of hours.")
    try:
        number = Decimal(str(value))
    except InvalidOperation:
        raise bad(name, "INVALID", "Give a whole number of hours.") from None
    if not number.is_finite() or number != number.to_integral_value():
        raise bad(name, "INVALID", "Give a whole number of hours.")
    if not MIN_HOURS <= number <= MAX_HOURS:
        raise bad(name, "OUT_OF_RANGE", f"Give hours from {MIN_HOURS} to {MAX_HOURS}.")
    return int(number)


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def update_settings(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> PayrollSettings:
    unknown_fields(data, _SETTINGS_FIELDS)
    get_settings()
    current = PayrollSettings.objects.select_for_update().get(key="main")
    before = settings_snapshot(current)
    if "overtime_method" in data:
        method = data["overtime_method"]
        if method not in METHODS:
            raise bad("overtime_method", "INVALID", "Choose not paid, basic salary or fixed.")
        current.overtime_method = method
    if "overtime_hours_per_month" in data:
        current.overtime_hours_per_month = _hours(
            data["overtime_hours_per_month"], "overtime_hours_per_month"
        )
    if "overtime_multiplier" in data:
        current.overtime_multiplier = _multiplier(
            data["overtime_multiplier"], "overtime_multiplier"
        )
    if "overtime_rate" in data:
        rate = money(data["overtime_rate"], "overtime_rate", required=True)
        if rate is None:  # money() raises for an empty value when required; this keeps mypy exact
            raise bad("overtime_rate", "REQUIRED", "This field is required.")
        current.overtime_rate = rate
    after = settings_snapshot(current)
    if after != before:
        current.save()
        record(
            module=MODULE,
            action="payroll_settings.update",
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


# --- position rules -----------------------------------------------------------------------------


def rule_snapshot(r: OvertimePositionRule) -> dict[str, Any]:
    return {
        "job_title": r.job_title,
        "rate": None if r.rate is None else str(r.rate),
        "multiplier": None if r.multiplier is None else str(r.multiplier),
        "is_active": r.is_active,
    }


def rules() -> Any:
    return OvertimePositionRule.objects.all()


def get_rule(rule_id: Any) -> OvertimePositionRule | None:
    try:
        return OvertimePositionRule.objects.filter(pk=rule_id).first()
    except (ValueError, TypeError, DjangoValidationError):  # a malformed id is "not found"
        return None


def _rule_values(data: Mapping[str, Any], current: OvertimePositionRule | None) -> dict[str, Any]:
    values: dict[str, Any] = {}
    if "job_title" in data or current is None:
        values["job_title"] = text(data.get("job_title"), "job_title", maximum=100)
    if "is_active" in data:
        if not isinstance(data["is_active"], bool):
            raise bad("is_active", "INVALID", "Give true or false.")
        values["is_active"] = data["is_active"]
    rate = current.rate if current else None
    multiplier = current.multiplier if current else None
    if "rate" in data:
        rate = money(data["rate"], "rate")
    if "multiplier" in data:
        multiplier = (
            None
            if data["multiplier"] in (None, "")
            else _multiplier(data["multiplier"], "multiplier")
        )
    # Giving a value for one of the two on an existing rule switches the rule to that one.
    if current is not None and ("rate" in data) != ("multiplier" in data):
        if "rate" in data and rate is not None:
            multiplier = None
        if "multiplier" in data and multiplier is not None:
            rate = None
    if (rate is None) == (multiplier is None):
        raise bad(
            "rate",
            "ONE_OF",
            "Give either an amount per hour or a multiplier of the basic salary, not both.",
        )
    values["rate"], values["multiplier"] = rate, multiplier
    return values


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def create_rule(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> OvertimePositionRule:
    unknown_fields(data, _RULE_FIELDS)
    values = _rule_values(data, None)
    try:
        with transaction.atomic():
            created = OvertimePositionRule.objects.create(**values)
    except IntegrityError:
        raise Conflict("There is already an overtime rule for this job title.") from None
    record(
        module=MODULE,
        action="overtime_rule.create",
        entity_type="overtime_rule",
        entity_id=created.pk,
        actor=actor,
        after=rule_snapshot(created),
        sensitive_fields=_RULE_MASKED,
        security=True,
    )
    mark_stale()
    return created


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def update_rule(
    rule_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> OvertimePositionRule:
    unknown_fields(data, _RULE_FIELDS)
    found = get_rule(rule_id)
    if found is None:
        raise NotFound("Overtime rule not found.")
    current = OvertimePositionRule.objects.select_for_update().get(pk=found.pk)
    before = rule_snapshot(current)
    for name, value in _rule_values(data, current).items():
        setattr(current, name, value)
    try:
        with transaction.atomic():
            current.save()
    except IntegrityError:
        raise Conflict("There is already an overtime rule for this job title.") from None
    after = rule_snapshot(current)
    if after != before:
        record(
            module=MODULE,
            action="overtime_rule.update",
            entity_type="overtime_rule",
            entity_id=current.pk,
            actor=actor,
            before=before,
            after=after,
            sensitive_fields=_RULE_MASKED,
            security=True,
        )
        mark_stale()
    return current


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def delete_rule(rule_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    found = get_rule(rule_id)
    if found is None:
        raise NotFound("Overtime rule not found.")
    current = OvertimePositionRule.objects.select_for_update().get(pk=found.pk)
    before = rule_snapshot(current)
    current.delete()
    record(
        module=MODULE,
        action="overtime_rule.delete",
        entity_type="overtime_rule",
        entity_id=found.pk,
        actor=actor,
        before=before,
        sensitive_fields=_RULE_MASKED,
        security=True,
    )
    mark_stale()


# --- resolution for a run -----------------------------------------------------------------------


@dataclass(frozen=True)
class Policy:
    """The company settings and the active position rules, read once per run."""

    method: str
    hours_per_month: int
    multiplier: Decimal
    rate: Decimal
    rules: Mapping[str, OvertimePositionRule] = field(default_factory=dict)


def load_policy() -> Policy:
    s = get_settings()
    return Policy(
        method=s.overtime_method,
        hours_per_month=s.overtime_hours_per_month,
        multiplier=s.overtime_multiplier,
        rate=s.overtime_rate,
        rules={
            r.job_title.strip().casefold(): r
            for r in OvertimePositionRule.objects.filter(is_active=True)
        },
    )


def resolve(
    policy: Policy,
    job_title: str,
    *,
    code: str = DEFAULT_CODE,
    name: str = DEFAULT_NAME,
    personal_rate: Decimal | None = None,
) -> dict[str, Any]:
    """The overtime terms of one employee, stored in the run's snapshot.

    ``kind`` is ``none`` (not paid), ``fixed`` (``rate`` per hour) or ``ratio`` (``multiplier`` x
    basic / ``divisor`` hours); ``source`` says which of company, position or person decided."""
    terms: dict[str, Any] = {
        "method": policy.method,
        "code": code,
        "name": name,
        "kind": "none",
        "source": "company",
    }
    if policy.method == "none":
        return terms
    divisor = policy.hours_per_month
    if personal_rate is not None:
        return {**terms, "kind": "fixed", "source": "person", "rate": str(personal_rate)}
    rule = policy.rules.get((job_title or "").strip().casefold())
    if rule is not None:
        position = {**terms, "source": "position", "position": rule.job_title}
        if rule.rate is not None:
            return {**position, "kind": "fixed", "rate": str(rule.rate)}
        return {**position, "kind": "ratio", "multiplier": str(rule.multiplier), "divisor": divisor}
    if policy.method == "fixed":
        return {**terms, "kind": "fixed", "rate": str(policy.rate)}
    return {**terms, "kind": "ratio", "multiplier": str(policy.multiplier), "divisor": divisor}
