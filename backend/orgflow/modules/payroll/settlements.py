"""Final settlement of a leaving employee (PO decision 2026-12-25 00:34, delivery B).

HR starts the exit (``hr.exits``); this module prepares what is paid or owed. A settlement goes
**draft -> submitted -> approved -> paid**:

* Anyone with ``payroll.settlement.manage`` prepares it for an employee who has an exit. Every
  change while it is a draft recalculates it from the current inputs (``build_snapshot`` gathers
  them, ``settlement_calc.compute`` is pure arithmetic and every line carries its basis).
* A *second* person with ``payroll.salary.approve`` approves it. Nobody prepares, submits, approves
  or pays their own settlement, and the person who prepared or submitted it cannot approve it.
  Approving freezes the inputs the approver saw in ``snapshot`` (BR-54).
* Paying records the method, date and reference. Only then are the encashed leave days taken out
  of the leave balance and the deducted advances booked as repaid, through providers (Payroll
  imports neither Leave nor Finance). A settlement can also go into a payment file made with an
  existing layout.

Salary amounts are sensitive (BR-56): audit entries say what happened, never the amounts.
"""

import datetime as dt
import uuid
from collections.abc import Mapping
from decimal import Decimal
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common import clock
from orgflow.common.errors import (
    Conflict,
    FeatureDisabled,
    ModuleDisabled,
    NotFound,
    PermissionDenied,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.accounts.interface import active_user_for_employee, responsible_holders
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.hr import interface as hr
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.notifications.interface import notify
from orgflow.modules.organization.interface import get_organization
from orgflow.modules.payroll import (
    attendance_pay,
    config,
    overtime,
    providers,
    runs,
    settlement_calc,
    settlement_config,
    statutory_config,
)
from orgflow.modules.payroll.errors import SamePerson
from orgflow.modules.payroll.models import (
    EmployeeSalary,
    FinalSettlement,
    PayrollRun,
    RunLine,
    SalaryComponent,
    StructureLine,
)
from orgflow.modules.payroll.workdays import calendar_for
from orgflow.modules.people.interface import Employee
from orgflow.modules.people.interface import employee as find_employee

MODULE = "payroll"
SETTLEMENTS = "payroll.settlements"
SALARY_APPROVE = "payroll.salary.approve"
LINK = "/payroll/settlements"
Status = FinalSettlement.Status
OPEN = (Status.DRAFT, Status.SUBMITTED, Status.APPROVED, Status.PAID)
METHODS = ("bank", "mobile", "cash", "cheque")
MAX_MANUAL = 20
MAX_AMOUNT = Decimal("9999999999.99")


class OwnSettlement(PermissionDenied):
    code = "OWN_SETTLEMENT"
    default_message = "Nobody prepares, approves or pays their own final settlement."


# --- reading ------------------------------------------------------------------------------------


def queryset() -> Any:
    return FinalSettlement.objects.select_related("employee", "employee__department")


def get_settlement(settlement_id: Any, *, lock: bool = False) -> FinalSettlement | None:
    try:
        base = FinalSettlement.objects.select_related("employee")
        return (
            (base.select_for_update(of=("self",)) if lock else base)
            .filter(pk=settlement_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


def of_employee(employee_id: Any) -> FinalSettlement | None:
    return (
        FinalSettlement.objects.select_related("employee")
        .filter(employee_id=employee_id)
        .exclude(status=Status.CANCELLED)
        .first()
    )


def status_of(employee_id: Any) -> str | None:
    """What HR asks (through its provider): the state of the live settlement, if any."""
    found = FinalSettlement.objects.filter(employee_id=employee_id).exclude(status=Status.CANCELLED)
    return found.values_list("status", flat=True).first()


def is_own(user: Any, employee_id: Any) -> bool:
    return config.is_own(user, employee_id)


def _locked(settlement_id: Any) -> FinalSettlement:
    found = get_settlement(settlement_id, lock=True)
    if found is None:
        raise NotFound("Final settlement not found.")
    return found


def _touch_hr(employee_id: Any) -> None:
    """Tell HR's offboarding checklist the settlement changed (it finishes the task itself)."""
    try:
        hr.settle_tasks(employee_id)
    except (ModuleDisabled, FeatureDisabled):
        pass


def _notify(recipients: Any, found: FinalSettlement, *, kind: str, title: str) -> None:
    try:
        notify(
            recipients,
            source_module=MODULE,
            kind=kind,
            title=title,
            link=f"{LINK}/{found.pk}",
            subject_type="payroll.final_settlement",
            subject_id=found.pk,
        )
    except (ModuleDisabled, FeatureDisabled):
        pass


# --- the snapshot -------------------------------------------------------------------------------


def _salary_for(employee_id: Any, day: dt.date) -> EmployeeSalary | None:
    history = list(
        EmployeeSalary.objects.filter(employee_id=employee_id, effective_from__lte=day)
        .select_related("structure")
        .prefetch_related("overrides__component")
        .order_by("-effective_from")
    )
    return runs._pick_salary(history, day)  # noqa: SLF001 - the same module


def _components(salary: EmployeeSalary) -> list[dict[str, Any]]:
    resolved: dict[Any, dict[str, Any]] = {}

    def put(
        component: SalaryComponent, amount: Decimal | None, pct: Decimal | None, origin: str
    ) -> None:
        if not component.is_active:
            return
        amount, pct = runs._value(amount, pct, component)  # noqa: SLF001
        resolved[component.pk] = {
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

    for line in StructureLine.objects.filter(structure=salary.structure).select_related(
        "component"
    ):
        put(line.component, line.amount, line.percent, "structure")
    for override in salary.overrides.all():
        put(override.component, override.amount, override.percent, "override")
    return sorted(resolved.values(), key=lambda c: (c["order"], c["code"]))


def _day_rule(rules: dict[str, Any] | None) -> dict[str, Any]:
    if rules:
        return dict(rules["day"])
    ps = overtime.get_settings()
    return {
        "basis": ps.att_day_basis,
        "divisor": ps.att_day_divisor,
        "fixed": ps.att_day_divisor_fixed,
    }


def build_snapshot(s: FinalSettlement) -> dict[str, Any]:
    """Everything the calculation reads, as plain JSON (so it can be frozen at approval)."""
    employee = Employee.objects.select_related("department", "branch").get(pk=s.employee_id)
    lwd = s.last_working_day
    cal = calendar_for(lwd.year, lwd.month)
    first = max(employee.joined_on, cal.start) if employee.joined_on else cal.start
    elapsed_calendar = max((lwd - first).days + 1, 0)
    elapsed_working = cal.working_days(first, lwd) if lwd >= first else 0
    settings = settlement_config.get_settings()
    ps = overtime.get_settings()
    shim = Employee.objects.get(pk=employee.pk)
    shim.left_on = lwd  # in memory only: the service ends on the last working day
    salary = _salary_for(employee.pk, lwd)
    basic = salary.basic if salary else None
    paid_line = (
        RunLine.objects.filter(
            employee_id=employee.pk,
            run__status=PayrollRun.Status.FINALIZED,
            run__period__year=lwd.year,
            run__period__month=lwd.month,
        )
        .select_related("run__period")
        .first()
    )
    rules = attendance_pay.policy(ps)
    values, _ = providers.attendance_values([employee.pk], first, lwd)
    unpaid, _ = providers.unpaid_leave_days([employee.pk], first, lwd)
    mine = values.get(employee.pk, {})
    # Leave balances
    balances = providers.leave_balances(employee.pk, lwd)
    gratuity_enabled = ps.gratuity_enabled
    gratuity: dict[str, Any] = {
        "enabled": gratuity_enabled,
        "payable_for_type": s.exit_type_key in (settings.gratuity_exit_types or []),
        "taxable": settings.gratuity_taxable,
        "result": {},
    }
    if gratuity_enabled:
        found = statutory_config.gratuity_of(
            shim,
            basic,
            lwd,
            absence_days=statutory_config.gratuity_absences([employee.pk]).get(employee.pk, 0),
        )
        gratuity["result"] = {
            "entitled": bool(found["entitled"]),
            "amount": str(found["amount"]),
            "service_years": found["service_years"],
            "service_months": found["service_months"],
            "months_per_year": str(found["months_per_year"]),
            "min_years": found["min_years"],
            "basic": None if basic is None else str(basic),
        }
    pf: dict[str, Any] = {"enabled": ps.pf_enabled, "mode": settings.pf_mode}
    if ps.pf_enabled:
        ledger = statutory_config.pf_ledger(shim, lwd)
        pf.update(
            {
                "employee": str(ledger["employee_total"]),
                "company": str(ledger["company_total"]),
                "vested_percent": str(ledger["vested_percent"]),
                "company_vested": str(ledger["vested_company"]),
            }
        )
    by_type = {k.lower(): v for k, v in (settings.notice_days_by_type or {}).items()}
    required = by_type.get(s.employment_type.lower(), settings.notice_days)
    given = (lwd - s.notice_given_on).days if s.notice_given_on else 0
    notice = {
        "applies": s.exit_type_key in (settings.notice_exit_types or []),
        "required": required,
        "given": max(given, 0),
        "shortfall": max(required - max(given, 0), 0),
        "deduct": settings.notice_deduct,
        "waived": s.notice_waived,
        "waive_reason": s.notice_waive_reason,
    }
    owed = providers.outstanding_advances(employee.pk)
    advances = {
        "available": owed is not None,
        "deduct": settings.advances_deduct,
        "items": [
            {
                "id": str(a.advance_id),
                "number": a.number,
                "purpose": a.purpose,
                "outstanding": str(a.outstanding),
            }
            for a in (owed or [])
        ],
    }
    tax: dict[str, Any] | None = None
    if ps.tax_enabled:
        policy = statutory_config.load_run_policy(lwd.year, lwd.month, [employee.pk], [])
        tax = statutory_config.employee_tax(policy, shim, lwd.year, lwd.month)
        if tax and "year" in tax and paid_line is not None:
            already = ((paid_line.statutory or {}).get("tax")) or {}
            tax = {
                **tax,
                "ytd_taxable": str(
                    Decimal(tax["ytd_taxable"]) + Decimal(already.get("taxable") or 0)
                ),
                "ytd_withheld": str(
                    Decimal(tax["ytd_withheld"]) + Decimal(already.get("withheld") or 0)
                ),
            }
    return {
        "version": 1,
        "currency": get_organization().base_currency or "",
        "employee": {
            "id": str(employee.pk),
            "code": employee.employee_code,
            "name": employee.full_name,
            "job_title": employee.job_title,
            "joined_on": employee.joined_on.isoformat() if employee.joined_on else None,
        },
        "exit": {
            "type_key": s.exit_type_key,
            "type_name": s.exit_type_name,
            "notice_given_on": s.notice_given_on.isoformat() if s.notice_given_on else None,
            "last_working_day": lwd.isoformat(),
            "employment_type": s.employment_type,
        },
        "salary": {
            "found": salary is not None,
            "basic": str(basic) if basic is not None else "0.00",
            "structure": salary.structure.name if salary else "",
            "components": _components(salary) if salary else [],
            "already_paid": (
                {"run": paid_line.run.period.label, "net": str(paid_line.net)}
                if paid_line is not None
                else None
            ),
        },
        "month": {
            "calendar_days": cal.calendar_days,
            "working_days": cal.working_days(cal.start, cal.end),
            "month_start": cal.start.isoformat(),
            "from": first.isoformat(),
            "to": lwd.isoformat(),
            "elapsed_calendar": elapsed_calendar,
            "elapsed_working": elapsed_working,
        },
        "day": _day_rule(rules),
        "attendance": {
            "rules": rules,
            "apply": settings.apply_attendance_effects,
            "inputs": {
                "late_count": str(mine.get("late_count") or 0),
                "half_days": str(mine.get("half_days") or 0),
                "absent_unapproved_days": str(mine.get("absent_unapproved_days") or 0),
            },
            "unpaid_leave_days": str(unpaid.get(employee.pk, 0)),
        },
        "leave": {
            "enabled": balances is not None,
            "chosen": [str(i) for i in settings.leave_type_ids or []],
            "balances": [
                {"id": str(b.leave_type_id), "name": b.name, "days": str(b.days)}
                for b in (balances or [])
            ],
            "cap": settings.encash_cap_days,
            "basis": settings.encash_basis,
            "taxable": settings.encash_taxable,
        },
        "gratuity": gratuity,
        "pf": pf,
        "notice": notice,
        "advances": advances,
        "tax": tax,
        "manual": list(s.manual or []),
    }


def _calculate(s: FinalSettlement, user: Any) -> FinalSettlement:
    snapshot = build_snapshot(s)
    result = settlement_calc.compute(snapshot)
    s.calculated = {"result": result, "inputs": snapshot}
    s.currency = snapshot["currency"]
    s.gross = Decimal(result["gross"])
    s.deductions = Decimal(result["deductions"])
    s.net = Decimal(result["net"])
    s.calculated_by = user if getattr(user, "pk", None) else s.calculated_by
    s.stale = False
    s.save()
    return s


def _editable(s: FinalSettlement) -> None:
    if s.status != Status.DRAFT:
        raise StateInvalid("Only a draft settlement can be changed.")


# --- preparing ----------------------------------------------------------------------------------


@requires_module(MODULE, SETTLEMENTS)
@transaction.atomic
def prepare(employee_id: Any, *, user: Any, actor: Actor = SYSTEM_ACTOR) -> FinalSettlement:
    target = find_employee(employee_id, include_inactive=True)
    if target is None:
        raise NotFound("Employee not found.")
    if is_own(user, target.pk):
        raise OwnSettlement()
    info = hr.exit_info(target.pk)
    if info is None:
        raise ValidationFailed(
            details=[
                {
                    "field": "employee_id",
                    "code": "NO_EXIT",
                    "message": "Start the exit in HR first: the settlement follows the last "
                    "working day and the exit type.",
                }
            ]
        )
    try:
        with transaction.atomic():
            created = FinalSettlement.objects.create(
                employee=target,
                exit_id=info.exit_id,
                exit_type_key=info.type_key,
                exit_type_name=info.type_name,
                notice_given_on=info.notice_given_on,
                last_working_day=info.last_working_day,
                employment_type=info.employment_type,
                prepared_by=user,
            )
    except IntegrityError:
        raise Conflict("A final settlement already exists for this employee.") from None
    _calculate(created, user)
    record(
        module=MODULE,
        action="final_settlement.prepare",
        entity_type="payroll.final_settlement",
        entity_id=created.pk,
        actor=actor,
        after={"employee": str(target.pk), "last_working_day": info.last_working_day},
        security=True,
    )
    _touch_hr(target.pk)
    return created


@requires_module(MODULE, SETTLEMENTS)
@transaction.atomic
def recalculate(settlement_id: Any, *, user: Any, actor: Actor = SYSTEM_ACTOR) -> FinalSettlement:
    """Refresh a draft from the exit and every input as they are now."""
    found = _locked(settlement_id)
    _editable(found)
    if is_own(user, found.employee_id):
        raise OwnSettlement()
    info = hr.exit_info(found.employee_id)
    if info is not None:
        found.exit_type_key, found.exit_type_name = info.type_key, info.type_name
        found.notice_given_on = info.notice_given_on
        found.last_working_day = info.last_working_day
        found.employment_type = info.employment_type
    _calculate(found, user)
    record(
        module=MODULE,
        action="final_settlement.calculate",
        entity_type="payroll.final_settlement",
        entity_id=found.pk,
        actor=actor,
        security=True,
    )
    return found


def _manual_line(data: Mapping[str, Any]) -> dict[str, Any]:
    config.unknown_fields(data, {"kind", "label", "amount", "reason", "taxable"})
    kind = data.get("kind")
    if kind not in ("earning", "deduction"):
        raise config.bad("kind", "INVALID", "Choose earning or deduction.")
    label = config.text(data.get("label"), "label", maximum=100)
    reason = config.text(data.get("reason"), "reason", maximum=300)
    amount = config.money(data.get("amount"), "amount", required=True)
    if amount is None or amount <= 0:
        raise config.bad("amount", "INVALID", "Give an amount above zero.")
    taxable = data.get("taxable", True)
    if not isinstance(taxable, bool):
        raise config.bad("taxable", "INVALID", "Must be true or false.")
    return {
        "id": str(uuid.uuid4()),
        "kind": kind,
        "label": label,
        "amount": str(amount),
        "reason": reason,
        "taxable": taxable if kind == "earning" else False,
    }


@requires_module(MODULE, SETTLEMENTS)
@transaction.atomic
def add_manual(
    settlement_id: Any, data: Mapping[str, Any], *, user: Any, actor: Actor = SYSTEM_ACTOR
) -> FinalSettlement:
    found = _locked(settlement_id)
    _editable(found)
    if is_own(user, found.employee_id):
        raise OwnSettlement()
    if len(found.manual or []) >= MAX_MANUAL:
        raise config.bad("label", "TOO_MANY", f"Add at most {MAX_MANUAL} manual lines.")
    line = _manual_line(data)
    found.manual = [*(found.manual or []), line]
    _calculate(found, user)
    record(
        module=MODULE,
        action="final_settlement.manual_add",
        entity_type="payroll.final_settlement",
        entity_id=found.pk,
        actor=actor,
        context={"kind": line["kind"], "label": line["label"], "reason": line["reason"]},
        security=True,
    )
    return found


@requires_module(MODULE, SETTLEMENTS)
@transaction.atomic
def remove_manual(
    settlement_id: Any, line_id: Any, *, user: Any, actor: Actor = SYSTEM_ACTOR
) -> FinalSettlement:
    found = _locked(settlement_id)
    _editable(found)
    if is_own(user, found.employee_id):
        raise OwnSettlement()
    kept = [m for m in (found.manual or []) if m["id"] != str(line_id)]
    if len(kept) == len(found.manual or []):
        raise NotFound("Line not found.")
    found.manual = kept
    _calculate(found, user)
    record(
        module=MODULE,
        action="final_settlement.manual_remove",
        entity_type="payroll.final_settlement",
        entity_id=found.pk,
        actor=actor,
        security=True,
    )
    return found


@requires_module(MODULE, SETTLEMENTS)
@transaction.atomic
def set_notice_waiver(
    settlement_id: Any, data: Mapping[str, Any], *, user: Any, actor: Actor = SYSTEM_ACTOR
) -> FinalSettlement:
    found = _locked(settlement_id)
    _editable(found)
    if is_own(user, found.employee_id):
        raise OwnSettlement()
    config.unknown_fields(data, {"waived", "reason"})
    waived = data.get("waived")
    if not isinstance(waived, bool):
        raise config.bad("waived", "INVALID", "Must be true or false.")
    reason = config.text(data.get("reason"), "reason", maximum=300, required=waived)
    found.notice_waived = waived
    found.notice_waive_reason = reason if waived else ""
    _calculate(found, user)
    record(
        module=MODULE,
        action="final_settlement.notice_waiver",
        entity_type="payroll.final_settlement",
        entity_id=found.pk,
        actor=actor,
        context={"waived": waived, "reason": found.notice_waive_reason},
        security=True,
    )
    return found


# --- the steps ----------------------------------------------------------------------------------


@requires_module(MODULE, SETTLEMENTS)
@transaction.atomic
def submit(settlement_id: Any, *, user: Any, actor: Actor = SYSTEM_ACTOR) -> FinalSettlement:
    found = _locked(settlement_id)
    if found.status != Status.DRAFT:
        raise StateInvalid("Only a draft settlement can be submitted.")
    if is_own(user, found.employee_id):
        raise OwnSettlement()
    _calculate(found, user)  # what is submitted is what is current
    warnings = (found.calculated.get("result") or {}).get("warnings") or []
    if "negative_net" in warnings:
        raise ValidationFailed(
            details=[
                {
                    "field": None,
                    "code": "NEGATIVE_NET",
                    "message": "The deductions are larger than the payments. Adjust the "
                    "settlement before submitting it.",
                }
            ]
        )
    found.status = Status.SUBMITTED
    found.submitted_by = user
    found.submitted_at = clock.now()
    found.decision_note = ""
    found.save()
    record(
        module=MODULE,
        action="final_settlement.submit",
        entity_type="payroll.final_settlement",
        entity_id=found.pk,
        actor=actor,
        security=True,
    )
    _notify(
        responsible_holders(SALARY_APPROVE, found.employee, exclude=[user.pk]),
        found,
        kind="payroll.settlement_submitted",
        title="A final settlement waits for your approval",
    )
    _touch_hr(found.employee_id)
    return found


@requires_module(MODULE, SETTLEMENTS)
@transaction.atomic
def approve(
    settlement_id: Any, *, user: Any, note: str = "", actor: Actor = SYSTEM_ACTOR
) -> FinalSettlement:
    found = _locked(settlement_id)
    if found.status != Status.SUBMITTED:
        raise StateInvalid("Only a submitted settlement can be approved.")
    if is_own(user, found.employee_id):
        raise OwnSettlement()
    if user.pk in (found.prepared_by_id, found.submitted_by_id, found.calculated_by_id):
        raise SamePerson(
            "You prepared or submitted this settlement; a second person must approve it."
        )
    found.status = Status.APPROVED
    found.decided_by = user
    found.decided_at = clock.now()
    found.decision_note = config.text(note, "note", maximum=500, required=False)
    found.snapshot = found.calculated.get("inputs") or {}  # the inputs the approver saw
    found.save()
    record(
        module=MODULE,
        action="final_settlement.approve",
        entity_type="payroll.final_settlement",
        entity_id=found.pk,
        actor=actor,
        context={"prepared_by": str(found.prepared_by_id)},
        security=True,
    )
    _notify(
        [found.prepared_by_id, found.submitted_by_id],
        found,
        kind="payroll.settlement_decided",
        title="The final settlement was approved",
    )
    # The employee may read their own statement from now on (while the account is still active).
    account = active_user_for_employee(found.employee_id)
    if account is not None:
        try:
            notify(
                [account.pk],
                source_module=MODULE,
                kind="payroll.settlement_statement",
                title="Your final settlement statement is ready",
                link="/payroll/my-settlement",
                subject_type="payroll.final_settlement",
                subject_id=found.pk,
            )
        except (ModuleDisabled, FeatureDisabled):
            pass
    _touch_hr(found.employee_id)
    return found


@requires_module(MODULE, SETTLEMENTS)
@transaction.atomic
def reject(
    settlement_id: Any, *, user: Any, note: str, actor: Actor = SYSTEM_ACTOR
) -> FinalSettlement:
    found = _locked(settlement_id)
    if found.status != Status.SUBMITTED:
        raise StateInvalid("Only a submitted settlement can be sent back.")
    if is_own(user, found.employee_id):
        raise OwnSettlement()
    if user.pk in (found.prepared_by_id, found.submitted_by_id, found.calculated_by_id):
        raise SamePerson("A second person must decide on this settlement.")
    found.status = Status.DRAFT
    found.decided_by = user
    found.decided_at = clock.now()
    found.decision_note = config.text(note, "note", maximum=500)
    found.save()
    record(
        module=MODULE,
        action="final_settlement.reject",
        entity_type="payroll.final_settlement",
        entity_id=found.pk,
        actor=actor,
        security=True,
    )
    _notify(
        [found.prepared_by_id, found.submitted_by_id],
        found,
        kind="payroll.settlement_decided",
        title="The final settlement was sent back",
    )
    _touch_hr(found.employee_id)
    return found


@requires_module(MODULE, SETTLEMENTS)
@transaction.atomic
def cancel(settlement_id: Any, *, user: Any, actor: Actor = SYSTEM_ACTOR) -> FinalSettlement:
    found = _locked(settlement_id)
    if found.status not in (Status.DRAFT, Status.SUBMITTED):
        raise StateInvalid("An approved or paid settlement cannot be cancelled.")
    if is_own(user, found.employee_id):
        raise OwnSettlement()
    found.status = Status.CANCELLED
    found.save()
    record(
        module=MODULE,
        action="final_settlement.cancel",
        entity_type="payroll.final_settlement",
        entity_id=found.pk,
        actor=actor,
        security=True,
    )
    _touch_hr(found.employee_id)
    return found


@requires_module(MODULE, SETTLEMENTS)
@transaction.atomic
def mark_paid(
    settlement_id: Any, data: Mapping[str, Any], *, user: Any, actor: Actor = SYSTEM_ACTOR
) -> FinalSettlement:
    found = _locked(settlement_id)
    if found.status != Status.APPROVED:
        raise StateInvalid("Only an approved settlement can be marked paid.")
    if is_own(user, found.employee_id):
        raise OwnSettlement()
    config.unknown_fields(data, {"method", "paid_on", "reference"})
    method = data.get("method")
    if method not in METHODS:
        raise config.bad("method", "INVALID", "Choose how it was paid.")
    paid_on = config.parse_date(data.get("paid_on"), "paid_on")
    reference = config.text(data.get("reference"), "reference", maximum=100, required=False)
    lines = (found.calculated.get("result") or {}).get("lines") or []
    ref = f"final-settlement:{found.pk}"
    encash = [
        providers.LeaveEncashment(
            employee_id=found.employee_id,
            leave_type_id=uuid.UUID(x["leave_type_id"]),
            days=Decimal(x["days"]),
            year=found.last_working_day.year,
            ref=f"{ref}:{x['leave_type_id']}",
            note=f"Encashed in the final settlement ({found.last_working_day})"[:300],
        )
        for x in lines
        if x["code"] == "LEAVE_ENCASH" and x["kind"] == "earning"
    ]
    recoveries = [
        providers.AdvanceRecovery(
            advance_id=uuid.UUID(x["advance_id"]),
            amount=Decimal(x["amount"]),
            ref=f"{ref}:{x['advance_id']}",
            date=paid_on,
            note="Deducted from the final settlement",
            by_user_id=user.pk,
        )
        for x in lines
        if x["code"] == "ADVANCE" and x["kind"] == "deduction"
    ]
    skipped: list[str] = []
    if encash and not providers.encash_leave(encash):
        skipped.append("leave_encashment")
    if recoveries and not providers.recover_advances(recoveries):
        skipped.append("advance_recovery")
    found.status = Status.PAID
    found.paid_on = paid_on
    found.paid_method = method
    found.paid_reference = reference
    found.paid_by = user
    found.save()
    record(
        module=MODULE,
        action="final_settlement.pay",
        entity_type="payroll.final_settlement",
        entity_id=found.pk,
        actor=actor,
        context={
            "method": method,
            "paid_on": paid_on.isoformat(),
            "leave_lines": len(encash),
            "advances": len(recoveries),
            "skipped": skipped,
        },
        security=True,
    )
    _touch_hr(found.employee_id)
    return found


# --- bodies -------------------------------------------------------------------------------------


def body(s: FinalSettlement, *, detail: bool = True) -> dict[str, Any]:
    result = (s.calculated or {}).get("result") or {}
    inputs = (
        s.snapshot
        if s.status in (Status.APPROVED, Status.PAID)
        else (s.calculated or {}).get("inputs") or {}
    )
    out: dict[str, Any] = {
        "id": s.pk,
        "employee": {
            "id": s.employee_id,
            "employee_code": s.employee.employee_code,
            "full_name": s.employee.full_name,
        },
        "status": s.status,
        "exit_type": {"key": s.exit_type_key, "name": s.exit_type_name},
        "notice_given_on": s.notice_given_on,
        "last_working_day": s.last_working_day,
        "employment_type": s.employment_type,
        "currency": s.currency,
        "gross": s.gross,
        "deductions": s.deductions,
        "net": s.net,
        "paid_on": s.paid_on,
        "paid_method": s.paid_method,
        "paid_reference": s.paid_reference,
        "submitted_at": s.submitted_at,
        "decided_at": s.decided_at,
        "decision_note": s.decision_note,
        "prepared_by_id": s.prepared_by_id,
        "submitted_by_id": s.submitted_by_id,
        "decided_by_id": s.decided_by_id,
        "created_at": s.created_at,
    }
    if detail:
        out.update(
            {
                "lines": result.get("lines", []),
                "warnings": result.get("warnings", []),
                "one_day": result.get("one_day"),
                "one_day_basis": result.get("one_day_basis"),
                "manual": s.manual or [],
                "notice_waived": s.notice_waived,
                "notice_waive_reason": s.notice_waive_reason,
                "frozen": s.status in (Status.APPROVED, Status.PAID),
                "inputs_month": (inputs.get("month") or {}),
            }
        )
    return out


def party_names(found: FinalSettlement) -> dict[str, str]:
    from orgflow.modules.accounts.interface import user_labels

    ids = {found.prepared_by_id, found.submitted_by_id, found.decided_by_id, found.paid_by_id}
    labels = user_labels({i for i in ids if i})

    def name(user_id: Any) -> str:
        return labels.get(user_id, "") if user_id else ""

    return {
        "prepared_by": name(found.prepared_by_id),
        "submitted_by": name(found.submitted_by_id),
        "approved_by": name(found.decided_by_id),
        "paid_by": name(found.paid_by_id),
    }


def own_statement(user: Any) -> FinalSettlement | None:
    """The employee sees their own statement once it is approved."""
    employee_id = getattr(user, "employee_id", None)
    if not employee_id:
        return None
    return (
        FinalSettlement.objects.select_related("employee")
        .filter(employee_id=employee_id, status__in=[Status.APPROVED, Status.PAID])
        .first()
    )
