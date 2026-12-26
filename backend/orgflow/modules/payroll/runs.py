"""Payroll periods and runs: create, calculate, adjust, finalize, discard (PAY-06 to PAY-08).

A run is calculated from a snapshot of everything it uses (BR-54): the employees, their salary and
structure lines, the resolved inputs with their sources and overrides, the days of the month and
the adjustments. ``calc.compute`` reads only that snapshot. Finalizing locks the run (BR-55): the
services refuse changes and a database trigger refuses them too; a correction is an adjustment in
a later run.
"""

import datetime as dt
from collections.abc import Mapping
from decimal import Decimal
from typing import Any

from django.db import IntegrityError, transaction

from orgflow.common import clock
from orgflow.common.errors import Conflict, NotFound, StateInvalid
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.jobs.interface import enqueue, has_open_job
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.organization.interface import get_organization
from orgflow.modules.payroll import (
    attendance_pay,
    calc,
    inputs,
    overtime,
    providers,
    statutory,
    statutory_config,
)
from orgflow.modules.payroll.config import (
    bad,
    get_component,
    is_own,
    money,
    text,
    unknown_fields,
)
from orgflow.modules.payroll.errors import (
    RunBusy,
    RunFinalized,
    RunNotCalculated,
    RunStale,
    SamePerson,
    SelfPayroll,
)
from orgflow.modules.payroll.models import (
    EmployeeSalary,
    PayrollPeriod,
    PayrollRun,
    RunAdjustment,
    RunLine,
    RunLineItem,
    SalaryComponent,
    StructureLine,
)
from orgflow.modules.payroll.workdays import (
    calendar_for,
    employment_window,
    month_bounds,
    organization_today,
)

MODULE = "payroll"
RUNS = "payroll.runs"
PAYSLIPS = "payroll.payslips"
SYNC_LIMIT = 200  # runs of more employees are calculated by a background job
SNAPSHOT_VERSION = 1
_SENSITIVE_TOTALS = ("total_gross", "total_deductions", "total_net")


def get_run(run_id: Any) -> PayrollRun | None:
    try:
        return PayrollRun.objects.select_related("period").filter(pk=run_id).first()
    except Exception:  # not a UUID
        return None


def run_for(year: int, month: int) -> PayrollRun | None:
    return (
        PayrollRun.objects.select_related("period")
        .filter(period__year=year, period__month=month)
        .first()
    )


def _locked(run_id: Any) -> PayrollRun:
    found = get_run(run_id)
    if found is None:
        raise NotFound("Payroll run not found.")
    # One lock order everywhere: the month first, then its run (inputs and imports lock the month
    # and then mark the run stale), so two requests can never wait on each other.
    PayrollPeriod.objects.select_for_update().get(pk=found.period_id)
    return (
        PayrollRun.objects.select_for_update(of=("self",)).select_related("period").get(pk=found.pk)
    )


def calculation_lock(run_id: Any) -> str:
    return f"payroll-run-{run_id}"


def release_dead_calculation(run: PayrollRun) -> bool:
    """A run marked ``calculating`` whose job is no longer queued or running (it failed, was
    skipped because the feature was off, or was recovered after a crash) goes back to ``draft``
    so it can be calculated again or discarded. The run must be locked by the caller."""
    if run.status != PayrollRun.Status.CALCULATING or has_open_job(calculation_lock(run.pk)):
        return False
    run.status = PayrollRun.Status.DRAFT
    run.calculation_error = "The calculation did not finish. Calculate again."
    run.save(update_fields=["status", "calculation_error"])
    return True


def reconcile_calculating() -> int:
    """Return every run whose calculation job has ended to ``draft`` (the periodic safety net)."""
    released = 0
    ids = list(
        PayrollRun.objects.filter(status=PayrollRun.Status.CALCULATING).values_list("pk", flat=True)
    )
    for run_id in ids:
        with transaction.atomic():
            run = PayrollRun.objects.select_for_update().filter(pk=run_id).first()
            if run is not None and release_dead_calculation(run):
                released += 1
    return released


def _editable(run: PayrollRun) -> None:
    if run.status == PayrollRun.Status.FINALIZED:
        raise RunFinalized()
    release_dead_calculation(run)
    if run.status == PayrollRun.Status.CALCULATING:
        raise RunBusy()


def run_snapshot(run: PayrollRun) -> dict[str, Any]:
    return {
        "month": run.period.label,
        "status": run.status,
        "employee_count": run.employee_count,
        "total_gross": run.total_gross,
        "total_deductions": run.total_deductions,
        "total_net": run.total_net,
    }


# --- create and discard -------------------------------------------------------------------------


@requires_module(MODULE, RUNS)
@transaction.atomic
def create_run(
    year: Any, month: Any, *, user: Any = None, actor: Actor = SYSTEM_ACTOR
) -> PayrollRun:
    if (
        isinstance(year, bool)
        or isinstance(month, bool)
        or not isinstance(year, int)
        or not isinstance(month, int)
        or not 2000 <= year <= 2100
        or not 1 <= month <= 12
    ):
        raise bad("month", "INVALID", "Give a year from 2000 to 2100 and a month from 1 to 12.")
    period = inputs.get_or_create_period(year, month)
    if PayrollRun.objects.filter(period=period).exists():
        raise Conflict("A payroll run already exists for this month.")
    try:
        with transaction.atomic():
            run = PayrollRun.objects.create(
                period=period, created_by=user if getattr(user, "pk", None) else None
            )
    except IntegrityError:  # two requests started the same month at once
        raise Conflict("A payroll run already exists for this month.") from None
    record(
        module=MODULE,
        action="payroll_run.create",
        entity_type="payroll_run",
        entity_id=run.pk,
        actor=actor,
        after={"month": period.label, "status": run.status},
    )
    return run


@requires_module(MODULE, RUNS)
@transaction.atomic
def discard_run(run_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    """Remove a run that is not finalized (its lines and adjustments go with it). The month's
    inputs stay."""
    run = _locked(run_id)
    _editable(run)
    before = run_snapshot(run)
    period = run.period
    run.delete()
    period.status = PayrollPeriod.Status.OPEN
    period.save(update_fields=["status"])
    record(
        module=MODULE,
        action="payroll_run.discard",
        entity_type="payroll_run",
        entity_id=run_id,
        actor=actor,
        before=before,
        sensitive_fields=_SENSITIVE_TOTALS,
    )


# --- snapshot and calculation -------------------------------------------------------------------


def _pick_salary(history: list[EmployeeSalary], day: dt.date) -> EmployeeSalary | None:
    for salary in history:  # newest first
        if salary.effective_from <= day and (
            salary.effective_to is None or salary.effective_to >= day
        ):
            return salary
    return None


def _value(
    amount: Decimal | None, pct: Decimal | None, component: SalaryComponent
) -> tuple[Any, Any]:
    if amount is None and pct is None:
        return component.default_amount, component.default_percent
    return amount, pct


def _statutory_terms(
    policy: statutory_config.RunPolicy, employee: Any, year: int, month: int
) -> dict[str, Any]:
    """The statutory keys of one employee's snapshot: only the ones that are switched on, so a
    run made while they are off stores (and computes) exactly what it always did."""
    terms: dict[str, Any] = {}
    tax = statutory_config.employee_tax(policy, employee, year, month)
    if tax is not None:
        terms["tax"] = tax
    if policy.pf is not None:
        terms["pf"] = policy.pf
    if policy.bonuses:
        terms["bonuses"] = policy.bonuses
    return terms


def build_snapshot(run: PayrollRun) -> dict[str, Any]:
    """Everything the calculation reads, for every employee of the month."""
    period = run.period
    cal = calendar_for(period.year, period.month)
    working_month = cal.working_days(cal.start, cal.end)
    people = list(inputs.period_employees(cal.start, cal.end).order_by("employee_code"))
    ids = [e.pk for e in people]
    modules_used = inputs.refresh_system_inputs(period, ids)
    stored = inputs.stored_by_employee(period)
    histories: dict[Any, list[EmployeeSalary]] = {}
    for salary in (
        EmployeeSalary.objects.filter(employee_id__in=ids, effective_from__lte=cal.end)
        .select_related("structure")
        .prefetch_related("overrides__component")
        .order_by("-effective_from")
    ):
        histories.setdefault(salary.employee_id, []).append(salary)
    lines_by_structure: dict[Any, list[StructureLine]] = {}
    structure_ids = {s.structure_id for h in histories.values() for s in h}
    for line in StructureLine.objects.filter(structure_id__in=structure_ids).select_related(
        "component"
    ):
        lines_by_structure.setdefault(line.structure_id, []).append(line)
    adjustments: dict[Any, list[RunAdjustment]] = {}
    for adjustment in RunAdjustment.objects.filter(run=run).select_related("component"):
        adjustments.setdefault(adjustment.employee_id, []).append(adjustment)
    policy = overtime.load_policy()
    stat_policy = statutory_config.load_run_policy(
        period.year, period.month, ids, run.bonus_type_ids or []
    )
    att_rules = attendance_pay.policy(overtime.get_settings())
    carry = (
        attendance_pay.carried_in(att_rules, period.year, period.month, ids) if att_rules else {}
    )
    leave_days: dict[Any, Any] = {}
    if att_rules:
        att_rules, leave_days = attendance_pay.with_leave(att_rules, period.year, ids)
    snapshot_employees: dict[str, Any] = {}
    skipped: list[dict[str, Any]] = []
    for employee in people:
        window = employment_window(employee.joined_on, employee.left_on, cal.start, cal.end)
        if window is None:
            continue
        picked = _pick_salary(histories.get(employee.pk, []), window[1])
        if picked is None:
            skipped.append(
                {
                    "employee_id": str(employee.pk),
                    "code": employee.employee_code,
                    "reason": "no_salary",
                }
            )
            continue
        salary = picked
        resolved: dict[Any, dict[str, Any]] = {}
        # Overtime is not a structure amount any more: the company method, a position rule or a
        # personal rate decide it (overtime.py). An active "per overtime hour" component only
        # carries the code, name and place of the pay item, and a personal rate on it wins.
        carrier: SalaryComponent | None = None
        personal_rate: Decimal | None = None

        def put(
            component: SalaryComponent,
            amount: Decimal | None,
            pct: Decimal | None,
            origin: str,
            resolved: dict[Any, dict[str, Any]] = resolved,
        ) -> None:
            nonlocal carrier, personal_rate
            if not component.is_active:
                return
            if component.calculation == SalaryComponent.Calculation.PER_OVERTIME_HOUR:
                if carrier is None or (component.order, component.code) < (
                    carrier.order,
                    carrier.code,
                ):
                    carrier = component
                if origin == "override" and amount is not None:
                    personal_rate = amount
                return
            amount, pct = _value(amount, pct, component)
            resolved[component.pk] = {
                "component_id": str(component.pk),
                "code": component.code,
                "name": component.name,
                "kind": component.kind,
                "calculation": component.calculation,
                "amount": None if amount is None else str(amount),
                "percent": None if pct is None else str(pct),
                "order": component.order,
                "taxable": component.taxable,
                "from": origin,
            }

        for line in lines_by_structure.get(salary.structure_id, []):
            put(line.component, line.amount, line.percent, "structure")
        for override in salary.overrides.all():
            put(override.component, override.amount, override.percent, "override")
        terms = overtime.resolve(
            policy,
            employee.job_title,
            personal_rate=personal_rate,
            **({"code": carrier.code, "name": carrier.name} if carrier else {}),
        )
        if carrier is not None:
            resolved[carrier.pk] = {
                "component_id": str(carrier.pk),
                "code": carrier.code,
                "name": carrier.name,
                "kind": carrier.kind,
                "calculation": carrier.calculation,
                "amount": None,
                "percent": None,
                "order": carrier.order,
                "from": "overtime",
            }
        values, sources, overrides = inputs.resolve_fields(stored.get(employee.pk, {}))
        snapshot_employees[str(employee.pk)] = {
            "employee_id": str(employee.pk),
            "code": employee.employee_code,
            "name": employee.full_name,
            "job_title": employee.job_title,
            "department": employee.department.name if employee.department else "",
            "department_id": str(employee.department_id) if employee.department_id else None,
            "branch": employee.branch.name if employee.branch else "",
            "branch_id": str(employee.branch_id) if employee.branch_id else None,
            "salary_id": str(salary.pk),
            "structure": salary.structure.name,
            "basic": str(salary.basic),
            "effective_from": salary.effective_from.isoformat(),
            "days": {
                "calendar": cal.calendar_days,
                "employed": (window[1] - window[0]).days + 1,
                "working_month": working_month,
                "working_employed": cal.working_days(window[0], window[1]),
                "from": window[0].isoformat(),
                "to": window[1].isoformat(),
            },
            "components": sorted(resolved.values(), key=lambda c: (c["order"], c["code"])),
            "overtime": terms,
            "service": statutory.service_of(
                employee.joined_on, employee.left_on, cal.start, cal.end
            ),
            **_statutory_terms(stat_policy, employee, period.year, period.month),
            **(
                {
                    "attendance": {
                        **att_rules,
                        "carry_in": carry.get(employee.pk, 0),
                        **(
                            {
                                "leave": {
                                    "type_id": att_rules["late"]["leave_type_id"],
                                    "type": att_rules["late"]["leave_type"],
                                    "available": str(leave_days.get(employee.pk, 0)),
                                }
                            }
                            if (att_rules.get("late") or {}).get("method") == "leave_first"
                            else {}
                        ),
                    }
                }
                if att_rules
                else {}
            ),
            "inputs": {name: str(value) for name, value in values.items()},
            "sources": sources,
            "overrides": overrides,
            "adjustments": [
                {
                    "id": str(a.pk),
                    "kind": a.kind,
                    "code": a.component.code if a.component else "ADJUSTMENT",
                    "label": a.label,
                    "amount": str(a.amount),
                    "note": a.note,
                    "taxable": a.component.taxable if a.component else True,
                }
                for a in adjustments.get(employee.pk, [])
            ],
        }
    return {
        "version": SNAPSHOT_VERSION,
        "month": period.label,
        "currency": get_organization().base_currency,
        "calendar": {
            "calendar_days": cal.calendar_days,
            "working_days": working_month,
            "weekly_off": sorted(cal.off),
            "holidays": sorted(d.isoformat() for d in cal.holidays),
        },
        "modules_used": sorted(set(modules_used)),
        "warnings": ["month_not_finished"] if cal.end >= organization_today() else [],
        "employees": snapshot_employees,
        "skipped": skipped,
    }


def lines_from_snapshot(snapshot: Mapping[str, Any]) -> dict[str, calc.Result]:
    """Recompute every employee's pay from a stored snapshot alone (BR-54)."""
    return {key: calc.compute(emp) for key, emp in snapshot["employees"].items()}


def _store(run: PayrollRun, snapshot: dict[str, Any]) -> None:
    results = lines_from_snapshot(snapshot)
    RunLine.objects.filter(run=run).delete()
    lines: list[RunLine] = []
    items: list[RunLineItem] = []
    totals = [Decimal(0), Decimal(0), Decimal(0)]
    for key, result in results.items():
        emp = snapshot["employees"][key]
        days = emp["days"]
        line = RunLine(
            run=run,
            employee_id=emp["employee_id"],
            salary_id=emp["salary_id"],
            employee_code=emp["code"],
            employee_name=emp["name"],
            job_title=emp["job_title"],
            department_id=emp["department_id"],
            department_name=emp["department"],
            branch_id=emp["branch_id"],
            branch_name=emp["branch"],
            gross=result.gross,
            deductions=result.deductions,
            net=result.net,
            calendar_days=days["calendar"],
            employed_days=days["employed"],
            working_days=result.working_days,
            days_payable=result.days_payable,
            unpaid_days=result.unpaid_days,
            absent_days=result.absent_days,
            overtime_hours=result.overtime_hours,
            inputs={
                "values": emp["inputs"],
                "sources": emp["sources"],
                "overrides": emp["overrides"],
            },
            warnings=result.warnings,
            statutory=result.statutory,
        )
        lines.append(line)
        items.extend(
            RunLineItem(
                line=line,
                code=item.code,
                name=item.name,
                kind=item.kind,
                amount=item.amount,
                basis=item.basis[:300],
                position=position,
            )
            for position, item in enumerate(result.items)
        )
        totals[0] += result.gross
        totals[1] += result.deductions
        totals[2] += result.net
    RunLine.objects.bulk_create(lines, batch_size=500)
    RunLineItem.objects.bulk_create(items, batch_size=1000)
    run.employee_count = len(lines)
    run.total_gross, run.total_deductions, run.total_net = totals


def eligible_count(run: PayrollRun) -> int:
    start, end = month_bounds(run.period.year, run.period.month)
    return int(inputs.period_employees(start, end).count())


@requires_module(MODULE, RUNS)
def request_calculation(
    run_id: Any,
    *,
    user: Any = None,
    actor: Actor = SYSTEM_ACTOR,
    bonus_type_ids: Any = None,
) -> PayrollRun:
    """Calculate now for a small run; queue a background job for a large one (more than
    ``SYNC_LIMIT`` employees). Calling it again recalculates. ``bonus_type_ids`` (when given)
    replaces the bonus types this run pays; it is kept for the next calculation."""
    with transaction.atomic():
        run = _locked(run_id)
        _editable(run)
        if bonus_type_ids is not None:
            chosen = statutory_config.parse_run_bonus_ids(bonus_type_ids)
            if chosen != list(run.bonus_type_ids or []):
                run.bonus_type_ids = chosen
                run.save(update_fields=["bonus_type_ids"])
                record(
                    module=MODULE,
                    action="payroll_run.bonuses",
                    entity_type="payroll_run",
                    entity_id=run.pk,
                    actor=actor,
                    context={"month": run.period.label, "bonus_types": len(chosen)},
                    security=True,
                )
        if not get_organization().base_currency:
            raise bad(
                None, "NO_CURRENCY", "Set the organization's currency before running payroll."
            )
        if eligible_count(run) > SYNC_LIMIT:
            run.status = PayrollRun.Status.CALCULATING
            run.calculation_error = ""
            run.save(update_fields=["status", "calculation_error"])
            enqueue(
                "payroll.calculate_run",
                {
                    "run_id": str(run.pk),
                    "user_id": str(user.pk) if getattr(user, "pk", None) else "",
                },
                module=MODULE,
                lock=calculation_lock(run.pk),
            )
            return run
    return calculate_now(run_id, user=user, actor=actor)


@transaction.atomic
def calculate_now(run_id: Any, *, user: Any = None, actor: Actor = SYSTEM_ACTOR) -> PayrollRun:
    """Calculate the run (synchronously). Used by the request path and by the background job."""
    run = _locked(run_id)
    if run.status == PayrollRun.Status.FINALIZED:
        raise RunFinalized()
    currency = get_organization().base_currency
    if not currency:
        raise bad(None, "NO_CURRENCY", "Set the organization's currency before running payroll.")
    before = run_snapshot(run)
    snapshot = build_snapshot(run)
    _store(run, snapshot)
    run.snapshot = snapshot
    run.currency = currency
    run.status = PayrollRun.Status.CALCULATED
    run.stale = False
    run.calculation_error = ""
    run.calculated_at = clock.now()
    run.calculated_by = user if getattr(user, "pk", None) else None
    run.save()
    run.period.status = PayrollPeriod.Status.CALCULATED
    run.period.save(update_fields=["status"])
    record(
        module=MODULE,
        action="payroll_run.calculate",
        entity_type="payroll_run",
        entity_id=run.pk,
        actor=actor,
        before=before,
        after=run_snapshot(run),
        sensitive_fields=_SENSITIVE_TOTALS,
        context={"skipped": len(snapshot["skipped"])},
    )
    return run


def fail_calculation(run_id: Any, message: str) -> None:
    """A background calculation failed: the run returns to a state that can be calculated again."""
    PayrollRun.objects.filter(pk=run_id, status=PayrollRun.Status.CALCULATING).update(
        status=PayrollRun.Status.DRAFT, calculation_error=message[:300], updated_at=clock.now()
    )


# --- adjustments --------------------------------------------------------------------------------


def adjustment_snapshot(a: RunAdjustment) -> dict[str, Any]:
    return {
        "employee": str(a.employee_id),
        "kind": a.kind,
        "label": a.label,
        "amount": a.amount,
        "note": a.note,
    }


def parse_adjustment(data: Mapping[str, Any]) -> dict[str, Any]:
    unknown_fields(
        data, {"employee_id", "component_id", "kind", "label", "amount", "note", "corrects_run_id"}
    )
    component = None
    if data.get("component_id") not in (None, ""):
        component = get_component(data["component_id"])
        if component is None or not component.is_active:
            raise bad("component_id", "INVALID", "Choose an active component.")
    kind = component.kind if component else data.get("kind")
    if kind not in ("earning", "deduction"):
        raise bad("kind", "INVALID", "Choose earning or deduction.")
    if component is not None and data.get("kind") not in (None, component.kind):
        raise bad("kind", "INVALID", "The kind follows the component.")
    label = text(data.get("label") or (component.name if component else ""), "label", maximum=100)
    amount = money(data.get("amount"), "amount", required=True)
    if amount is None or amount <= 0:
        raise bad("amount", "INVALID", "The amount must be more than zero.")
    return {
        "component": component,
        "kind": kind,
        "label": label,
        "amount": amount,
        "note": text(data.get("note"), "note", maximum=300, required=False),
    }


@requires_module(MODULE, RUNS)
@transaction.atomic
def add_adjustment(
    run_id: Any, data: Mapping[str, Any], *, user: Any = None, actor: Actor = SYSTEM_ACTOR
) -> RunAdjustment:
    run = _locked(run_id)
    _editable(run)
    values = parse_adjustment(data)
    cal_start, cal_end = month_bounds(run.period.year, run.period.month)
    eligible = {str(e.pk): e for e in inputs.period_employees(cal_start, cal_end)}
    employee = eligible.get(str(data.get("employee_id")))
    if employee is None:
        raise NotFound("Employee not found.")
    corrects = None
    if data.get("corrects_run_id") not in (None, ""):
        corrects = get_run(data["corrects_run_id"])
        if (
            corrects is None
            or corrects.status != PayrollRun.Status.FINALIZED
            or corrects.pk == run.pk
        ):
            raise bad("corrects_run_id", "INVALID", "Choose an earlier finalized run.")
    adjustment = RunAdjustment.objects.create(
        run=run,
        employee=employee,
        corrects_run=corrects,
        created_by=user if getattr(user, "pk", None) else None,
        **values,
    )
    _after_change(run)
    record(
        module=MODULE,
        action="payroll_adjustment.add",
        entity_type="payroll_adjustment",
        entity_id=adjustment.pk,
        actor=actor,
        after=adjustment_snapshot(adjustment),
        sensitive_fields=("amount", "note", "label"),
        context={
            "run": str(run.pk),
            "month": run.period.label,
            **({"own_record": True} if is_own(user, employee.pk) else {}),
        },
        security=is_own(user, employee.pk),
    )
    return adjustment


@requires_module(MODULE, RUNS)
@transaction.atomic
def remove_adjustment(run_id: Any, adjustment_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    run = _locked(run_id)
    _editable(run)
    try:
        adjustment = RunAdjustment.objects.filter(run=run, pk=adjustment_id).first()
    except Exception:
        adjustment = None
    if adjustment is None:
        raise NotFound("Adjustment not found.")
    before = adjustment_snapshot(adjustment)
    adjustment.delete()
    _after_change(run)
    record(
        module=MODULE,
        action="payroll_adjustment.remove",
        entity_type="payroll_adjustment",
        entity_id=adjustment_id,
        actor=actor,
        before=before,
        sensitive_fields=("amount", "note", "label"),
        context={"run": str(run.pk), "month": run.period.label},
    )


def _after_change(run: PayrollRun) -> None:
    if run.status == PayrollRun.Status.CALCULATED and not run.stale:
        run.stale = True
        run.save(update_fields=["stale"])


# --- finalize and publish -----------------------------------------------------------------------


def _take_leave_for_lates(run: PayrollRun) -> None:
    """Hand the leave days of "from leave first" lines to Leave, in the finalize transaction. When
    Leave is off now, or a balance no longer covers the days, the run must be calculated again
    (nothing is recorded: the transaction ends with the error)."""
    deductions = attendance_pay.deductions_of(run)
    if not deductions:
        return
    short = providers.record_leave_deductions(deductions)
    if short is None or short:
        raise RunStale(
            "Leave balances changed since the last calculation, or Leave is off. Recalculate first."
        )


@requires_module(MODULE, RUNS)
@transaction.atomic
def finalize_run(
    run_id: Any,
    *,
    user: Any = None,
    confirm_own_line: bool = False,
    actor: Actor = SYSTEM_ACTOR,
) -> PayrollRun:
    """Lock a calculated run. The person who calculated it cannot finalize it (``SAME_PERSON``;
    access step 1): a second holder of the finalize right does. A run that contains the
    finalizer's own salary line is refused (``SELF_PAYROLL``): another person finalizes it. There
    is no confirmation that lets a person finalize their own pay (permission audit F5);
    ``confirm_own_line`` is still accepted so that older clients keep working; it does nothing."""
    run = _locked(run_id)
    if run.status == PayrollRun.Status.FINALIZED:
        raise RunFinalized("This payroll run is already finalized.")
    release_dead_calculation(run)
    if run.status == PayrollRun.Status.CALCULATING:
        raise RunBusy()
    if run.status != PayrollRun.Status.CALCULATED:
        raise RunNotCalculated()
    if run.stale:
        raise RunStale()
    if getattr(user, "pk", None) and run.calculated_by_id == user.pk:
        raise SamePerson("You calculated this run. A second person must finalize it.")
    own = bool(
        getattr(user, "employee_id", None)
        and RunLine.objects.filter(run=run, employee_id=user.employee_id).exists()
    )
    if own:
        raise SelfPayroll()
    _take_leave_for_lates(run)
    before = run_snapshot(run)
    run.status = PayrollRun.Status.FINALIZED
    run.finalized_at = clock.now()
    run.finalized_by = user if getattr(user, "pk", None) else None
    run.save()
    run.period.status = PayrollPeriod.Status.FINALIZED
    run.period.save(update_fields=["status"])
    record(
        module=MODULE,
        action="payroll_run.finalize",
        entity_type="payroll_run",
        entity_id=run.pk,
        actor=actor,
        before=before,
        after=run_snapshot(run),
        sensitive_fields=_SENSITIVE_TOTALS,
        context={
            "self_calculated": run.calculated_by_id == getattr(user, "pk", None),
        },
        security=True,
    )
    return run


@requires_module(MODULE, PAYSLIPS)
@transaction.atomic
def request_publish(run_id: Any, *, user: Any, actor: Actor = SYSTEM_ACTOR) -> PayrollRun:
    """Queue the generation of the payslips of a finalized run. Safe to repeat: a payslip that was
    already published is left alone."""
    run = _locked(run_id)
    if run.status != PayrollRun.Status.FINALIZED:
        raise StateInvalid("Finalize the payroll run before publishing payslips.")
    run.publish_requested_at = clock.now()
    run.published_by = user
    run.save(update_fields=["publish_requested_at", "published_by"])
    enqueue(
        "payroll.publish_payslips",
        {"run_id": str(run.pk), "user_id": str(user.pk)},
        module=MODULE,
        lock=f"payroll-publish-{run.pk}",
    )
    record(
        module=MODULE,
        action="payroll_run.publish",
        entity_type="payroll_run",
        entity_id=run.pk,
        actor=actor,
        context={"month": run.period.label},
    )
    return run


# --- selectors ----------------------------------------------------------------------------------


def lines_of(run: PayrollRun) -> Any:
    return RunLine.objects.filter(run=run).select_related("employee")
