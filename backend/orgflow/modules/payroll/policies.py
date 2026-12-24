"""Who may read or attach the files payroll keeps (BR-91): payslip PDFs and import files."""

from typing import Any

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.payroll.models import ImportBatch, PaymentFileExport, Payslip

PAYSLIP_VIEW = "payroll.payslip.view"
RUN_FINALIZE = "payroll.run.finalize"
IMPORT_MANAGE = "payroll.import.manage"
PAYMENT_FILE_EXPORT = "payroll.payment_file.export"


def _payslip(owner_id: str) -> Payslip | None:
    try:
        return Payslip.objects.select_related("run_line__employee").filter(pk=owner_id).first()
    except Exception:  # not a UUID
        return None


def may_view_payslip(user: Any, payslip: Payslip) -> bool:
    """The employee always sees their own published payslip; otherwise the viewer's payslip
    permission must reach the employee."""
    if payslip.published_at is None:
        return False
    employee = payslip.run_line.employee
    if getattr(user, "employee_id", None) == employee.pk:
        return True
    return resolve(user, PAYSLIP_VIEW).contains_employee(employee)


def can_read_payslip(user: Any, owner_type: str, owner_id: str) -> bool:
    payslip = _payslip(owner_id)
    return payslip is not None and may_view_payslip(user, payslip)


def can_attach_payslip(user: Any, owner_type: str, owner_id: str) -> bool:
    return _payslip(owner_id) is not None and resolve(user, RUN_FINALIZE).all


def _batch(owner_id: str) -> ImportBatch | None:
    try:
        return ImportBatch.objects.filter(pk=owner_id).first()
    except Exception:
        return None


def can_read_import(user: Any, owner_type: str, owner_id: str) -> bool:
    return _batch(owner_id) is not None and resolve(user, IMPORT_MANAGE).all


def can_attach_import(user: Any, owner_type: str, owner_id: str) -> bool:
    batch = _batch(owner_id)
    return batch is not None and batch.uploaded_by_id == user.pk


def _export(owner_id: str) -> PaymentFileExport | None:
    try:
        return PaymentFileExport.objects.filter(pk=owner_id).first()
    except Exception:
        return None


def can_read_payment_file(user: Any, owner_type: str, owner_id: str) -> bool:
    """A payment file holds account numbers: only the export right, organization wide."""
    return _export(owner_id) is not None and resolve(user, PAYMENT_FILE_EXPORT).all


def can_attach_payment_file(user: Any, owner_type: str, owner_id: str) -> bool:
    made = _export(owner_id)
    return made is not None and made.created_by_id == user.pk
