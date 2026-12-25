"""Make a salary payment file from a finalized payroll run (delivery B).

Only a finalized run can be exported. The file is built from each line's net pay and the payment
method in force on the **last day of the run's month** (``payment_methods.methods_as_of``): a
method that starts after that day does not change a past month, and a run exported again later
gives the same file. People who cannot be paid by this layout are not left out silently: they are
listed with the reason in the summary. Account numbers appear only in the file; the audit entry
and the summary hold counts, the total and who was excluded.
"""

from decimal import Decimal
from types import SimpleNamespace
from typing import Any

from django.db import transaction
from django.utils.text import slugify

from orgflow.common.errors import NotFound, ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.files import interface as files
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.organization.interface import get_organization, organization_today
from orgflow.modules.payroll import payment_methods, payment_render, runs
from orgflow.modules.payroll.errors import RunNotFinalized
from orgflow.modules.payroll.models import (
    FinalSettlement,
    PaymentFileExport,
    PaymentFileLayout,
    PayrollRun,
    RunLine,
)
from orgflow.modules.payroll.workdays import month_bounds

MODULE = "payroll"
RUNS = "payroll.runs"
PURPOSE = "payroll.payment_file"
OWNER_TYPE = "payroll.payment_file"

REASONS = {
    "no_method": "No payment method recorded.",
    "cash_or_cheque": "Paid by cash or cheque.",
    "other_method": "Paid by a different kind of method than this layout.",
    "other_institution": "Paid through a bank or provider this layout does not include.",
    "no_pay": "Nothing to pay this month.",
}


def _row(line: RunLine, method: Any, serial: int) -> dict[str, Any]:
    institution = method.institution
    return {
        "serial": serial,
        "employee_code": line.employee_code,
        "employee_name": line.employee_name,
        "account_name": method.account_name or line.employee_name,
        "account_number": method.account_number,
        "routing_number": method.routing_number
        or (institution.routing_number if institution else ""),
        "bank_name": institution.name if institution and institution.kind == "bank" else "",
        "branch_name": method.branch_name,
        "wallet_number": method.wallet_number,
        "wallet_provider": institution.name if institution and institution.kind == "wallet" else "",
        "amount": line.net,
    }


def plan(
    run: PayrollRun, layout: PaymentFileLayout
) -> tuple[list[dict[str, Any]], list[dict[str, str]]]:
    """The rows to pay with this layout and the people left out (with the reason)."""
    spec = layout.spec
    kinds = set(spec["filter"]["kinds"])
    only = set(spec["filter"]["institution_ids"])
    _, end = month_bounds(run.period.year, run.period.month)
    lines = list(RunLine.objects.filter(run=run).order_by("employee_code", "employee_name", "id"))
    found = payment_methods.methods_as_of([line.employee_id for line in lines], end)
    rows: list[dict[str, Any]] = []
    excluded: list[dict[str, str]] = []
    for line in lines:
        method = found.get(line.employee_id)
        reason = ""
        if line.net <= Decimal(0):
            reason = "no_pay"
        elif method is None:
            reason = "no_method"
        elif method.kind in ("cash", "cheque"):
            reason = "cash_or_cheque"
        elif method.kind not in kinds:
            reason = "other_method"
        elif only and str(method.institution_id) not in only:
            reason = "other_institution"
        if reason:
            excluded.append(
                {
                    "employee_code": line.employee_code,
                    "employee_name": line.employee_name,
                    "reason": reason,
                }
            )
            continue
        rows.append(_row(line, method, len(rows) + 1))
    return rows, excluded


def _context(run: PayrollRun) -> dict[str, Any]:
    return {
        "company": get_organization().name,
        "run_period": run.period.label,
        "currency": run.currency,
        "date": organization_today(),
    }


def plan_settlement(
    found: FinalSettlement, layout: PaymentFileLayout
) -> tuple[list[dict[str, Any]], list[dict[str, str]]]:
    """The one row a final settlement makes with this layout, or why it cannot (the payment
    method in force on the last working day decides)."""
    spec = layout.spec
    kinds = set(spec["filter"]["kinds"])
    only = set(spec["filter"]["institution_ids"])
    method = payment_methods.methods_as_of([found.employee_id], found.last_working_day).get(
        found.employee_id
    )
    line = SimpleNamespace(
        employee_id=found.employee_id,
        employee_code=found.employee.employee_code,
        employee_name=found.employee.full_name,
        net=found.net,
    )
    reason = ""
    if found.net <= Decimal(0):
        reason = "no_pay"
    elif method is None:
        reason = "no_method"
    elif method.kind in ("cash", "cheque"):
        reason = "cash_or_cheque"
    elif method.kind not in kinds:
        reason = "other_method"
    elif only and str(method.institution_id) not in only:
        reason = "other_institution"
    if reason:
        return [], [
            {
                "employee_code": line.employee_code,
                "employee_name": line.employee_name,
                "reason": reason,
            }
        ]
    return [_row(line, method, 1)], []  # type: ignore[arg-type]


@requires_module(MODULE, "payroll.settlements")
@transaction.atomic
def export_settlement(
    settlement_id: Any, layout_id: Any, *, user: Any, actor: Actor = SYSTEM_ACTOR
) -> PaymentFileExport:
    """Make a payment file of an approved (or paid) final settlement with an existing layout."""
    from orgflow.modules.payroll import payment_setup, settlements

    found = settlements.get_settlement(settlement_id)
    if found is None:
        raise NotFound("Final settlement not found.")
    if found.status not in ("approved", "paid"):
        raise ValidationFailed(
            details=[
                {
                    "field": None,
                    "code": "NOT_APPROVED",
                    "message": "Approve the settlement before making a payment file.",
                }
            ]
        )
    layout = payment_setup.get_layout(layout_id)
    if layout is None or not layout.is_active:
        raise NotFound("Layout not found.")
    rows, excluded = plan_settlement(found, layout)
    if not rows:
        raise ValidationFailed(
            details=[
                {
                    "field": "layout_id",
                    "code": "NOTHING_TO_EXPORT",
                    "message": "This settlement cannot be paid with this layout: "
                    + payment_export_reason(excluded),
                }
            ]
        )
    context = {
        "company": get_organization().name,
        "run_period": f"{found.last_working_day:%Y-%m}",
        "currency": found.currency,
        "date": organization_today(),
    }
    rendered = payment_render.render(layout.spec, rows, context)
    if rendered.problems:
        raise ValidationFailed(details=_problem_details(rendered.problems))
    total = sum((r["amount"] for r in rows), Decimal(0))
    slug = slugify(layout.name)[:40] or "layout"
    extension = layout.spec.get("file_extension", "txt")
    stem = f"settlement-{found.employee.employee_code}-{found.last_working_day:%Y%m%d}-{slug}"
    stored = files.upload(
        user=user, purpose=PURPOSE, filename=f"{stem}.txt", content=rendered.content
    )
    made = PaymentFileExport.objects.create(
        run=None,
        settlement=found,
        layout=layout,
        layout_name=layout.name,
        file_id=stored.pk,
        filename=f"{stem}.{extension}",
        included_count=len(rows),
        total=total,
        currency=found.currency,
        excluded=excluded,
        created_by=user,
    )
    files.link(
        stored.pk,
        user=user,
        owner_module=MODULE,
        owner_type=OWNER_TYPE,
        owner_id=made.pk,
        purpose=PURPOSE,
    )
    record(
        module=MODULE,
        action="payment_file.export_settlement",
        entity_type="payment_file",
        entity_id=made.pk,
        actor=actor,
        after={"settlement": str(found.pk), "layout": layout.name, "count": len(rows)},
        security=True,
    )
    return made


def payment_export_reason(excluded: list[dict[str, str]]) -> str:
    return REASONS.get(excluded[0]["reason"], excluded[0]["reason"]) if excluded else ""


def settlement_exports(found: FinalSettlement) -> Any:
    return PaymentFileExport.objects.filter(settlement=found).select_related("created_by")


def get_settlement_export(settlement_id: Any, export_id: Any) -> PaymentFileExport | None:
    try:
        return PaymentFileExport.objects.filter(pk=export_id, settlement_id=settlement_id).first()
    except Exception:  # not a UUID
        return None


def _problem_details(problems: list[payment_render.Problem]) -> list[dict[str, str]]:
    return [
        {
            "field": f"{p.name} / {p.column}".strip(" /"),
            "code": p.code,
            "message": p.message,
        }
        for p in problems
    ]


def sample_rows() -> list[dict[str, Any]]:
    """Fictional people for the layout preview (never real data)."""
    base = {
        "bank_name": "Sample Bank",
        "branch_name": "Main branch",
        "routing_number": "123456789",
        "wallet_provider": "Sample Wallet",
    }
    people = (
        ("E0001", "Rahim Uddin", "0000-DEMO-0001", "01700000001", Decimal("45250.50")),
        ("E0002", "Karima Begum", "0000-DEMO-0002", "01700000002", Decimal("1234567.00")),
        ("E0003", "Sample Person", "0000-DEMO-0003", "01700000003", Decimal("9999.99")),
    )
    return [
        {
            **base,
            "serial": n,
            "employee_code": code,
            "employee_name": name,
            "account_name": name,
            "account_number": account,
            "wallet_number": "+88" + wallet,
            "amount": amount,
        }
        for n, (code, name, account, wallet, amount) in enumerate(people, start=1)
    ]


def preview(spec_input: Any, applies_to: str, *, lines: int = 3) -> dict[str, Any]:
    """The first lines of the file a layout would make from fictional data."""
    spec = payment_render.normalize_spec(spec_input, applies_to)
    context = {
        "company": get_organization().name,
        "run_period": "2031-02",
        "currency": get_organization().base_currency or "BDT",
        "date": organization_today(),
    }
    rendered = payment_render.render(spec, sample_rows(), context)
    if rendered.problems:
        return {"lines": [], "problems": _problem_details(rendered.problems)}
    text = rendered.content.decode(spec["encoding"])
    return {"lines": text.splitlines()[: max(lines, 1) + 3], "problems": []}


@requires_module(MODULE, RUNS)
@transaction.atomic
def export(
    run_id: Any, layout_id: Any, *, user: Any, actor: Actor = SYSTEM_ACTOR
) -> PaymentFileExport:
    from orgflow.modules.payroll import payment_setup

    run = runs.get_run(run_id)
    if run is None:
        raise NotFound("Payroll run not found.")
    if run.status != PayrollRun.Status.FINALIZED:
        raise RunNotFinalized()
    layout = payment_setup.get_layout(layout_id)
    if layout is None or not layout.is_active:
        raise NotFound("Layout not found.")
    rows, excluded = plan(run, layout)
    if not rows:
        raise ValidationFailed(
            details=[
                {
                    "field": "layout_id",
                    "code": "NOTHING_TO_EXPORT",
                    "message": "Nobody in this run can be paid with this layout.",
                }
            ]
        )
    rendered = payment_render.render(layout.spec, rows, _context(run))
    if rendered.problems:
        raise ValidationFailed(details=_problem_details(rendered.problems))
    total = sum((r["amount"] for r in rows), Decimal(0))
    slug = slugify(layout.name)[:40] or "layout"
    extension = layout.spec.get("file_extension", "txt")
    filename = f"payment-{run.period.label}-{slug}.{extension}"
    stored = files.upload(
        user=user,
        purpose=PURPOSE,
        filename=f"payment-{run.period.label}-{slug}.txt",
        content=rendered.content,
    )
    made = PaymentFileExport.objects.create(
        run=run,
        layout=layout,
        layout_name=layout.name,
        file_id=stored.pk,
        filename=filename,
        included_count=len(rows),
        total=total,
        currency=run.currency,
        excluded=excluded,
        created_by=user,
    )
    files.link(
        stored.pk,
        user=user,
        owner_module=MODULE,
        owner_type=OWNER_TYPE,
        owner_id=made.pk,
        purpose=PURPOSE,
    )
    record(
        module=MODULE,
        action="payment_file.export",
        entity_type="payment_file",
        entity_id=made.pk,
        actor=actor,
        after={
            "run": str(run.pk),
            "period": run.period.label,
            "layout": layout.name,
            "count": len(rows),
            "excluded": len(excluded),
            "total": format(total, "f"),
        },
        security=True,
    )
    return made


def exports_of(run: PayrollRun) -> Any:
    return PaymentFileExport.objects.filter(run=run).select_related("created_by")


def get_export(run_id: Any, export_id: Any) -> PaymentFileExport | None:
    try:
        return PaymentFileExport.objects.filter(pk=export_id, run_id=run_id).first()
    except Exception:  # not a UUID
        return None
