"""Who may see and change what in Sales, and how Sales plugs into the files service.

Quotations and invoices belong to their owner (the salesperson) and to the department and branch
the owner worked in when the document was made. A scope reaches a document through any of the
three: the owner is one of the people the scope names, or the department or branch is one of its
departments or branches. Customers, vendors and the catalogue are organization-wide records: their
permissions are organization-only (``ORGANIZATION_ONLY``), so a holder sees all of them.
"""

import uuid
from dataclasses import dataclass
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db.models import Q

from orgflow.modules.accounts.interface import ScopeSet, resolve
from orgflow.modules.sales import base
from orgflow.modules.sales.models import Invoice, Party, Quotation

PARTY_VIEW = "sales.party.view"
PARTY_MANAGE = "sales.party.manage"
ITEM_MANAGE = "sales.item.manage"
TAX_MANAGE = "sales.tax.manage"
QUOTATION_VIEW = "sales.quotation.view"
QUOTATION_MANAGE = "sales.quotation.manage"
INVOICE_VIEW = "sales.invoice.view"
INVOICE_MANAGE = "sales.invoice.manage"
INVOICE_ISSUE = "sales.invoice.issue"
INVOICE_VOID = "sales.invoice.void"
PAYMENT_RECORD = "sales.payment.record"
REPORT_VIEW = "sales.report.view"
SETTINGS_MANAGE = "sales.settings.manage"

PARTY_OWNER = "sales.party"
QUOTATION_OWNER = "sales.quotation"
INVOICE_OWNER = "sales.invoice"


def scope_reaches(scope: ScopeSet, doc: Any) -> bool:
    return (
        scope.all
        or doc.owner_id in scope.employee_ids
        or doc.department_id in scope.department_ids
        or doc.branch_id in scope.branch_ids
    )


def reaches(user: Any, codes: tuple[str, ...], doc: Any) -> bool:
    return any(scope_reaches(resolve(user, code), doc) for code in codes)


def scope_q(scope: ScopeSet, prefix: str = "") -> Q:
    """Predicate for quotations or invoices (or rows reaching them through ``prefix``)."""
    if scope.all:
        return Q()
    q = Q(pk__in=[])
    if scope.employee_ids:
        q |= Q(**{f"{prefix}owner_id__in": scope.employee_ids})
    if scope.department_ids:
        q |= Q(**{f"{prefix}department_id__in": scope.department_ids})
    if scope.branch_ids:
        q |= Q(**{f"{prefix}branch_id__in": scope.branch_ids})
    return q


def union_q(user: Any, codes: tuple[str, ...]) -> Q:
    """Documents reached by any of the permissions (``Q()``, everything, when one is organization
    wide)."""
    scopes = [resolve(user, code) for code in codes]
    if any(s.all for s in scopes):
        return Q()
    q = Q(pk__in=[])
    for s in scopes:
        q |= scope_q(s)
    return q


def holds(user: Any, code: str) -> bool:
    return not resolve(user, code).empty


QUOTATION_READ = (QUOTATION_VIEW, QUOTATION_MANAGE)
INVOICE_READ = (INVOICE_VIEW, INVOICE_MANAGE, INVOICE_ISSUE, PAYMENT_RECORD)


def may_view_quotation(user: Any, doc: Quotation) -> bool:
    return reaches(user, QUOTATION_READ, doc)


def may_manage_quotation(user: Any, doc: Quotation) -> bool:
    return reaches(user, (QUOTATION_MANAGE,), doc)


def may_view_invoice(user: Any, doc: Invoice) -> bool:
    return reaches(user, INVOICE_READ, doc)


def may_manage_invoice(user: Any, doc: Invoice) -> bool:
    return reaches(user, (INVOICE_MANAGE,), doc)


def may_view_party(user: Any) -> bool:
    return holds(user, PARTY_VIEW) or holds(user, PARTY_MANAGE)


# --- files ------------------------------------------------------------------------------------


@dataclass(frozen=True)
class FilePurpose:
    owner_type: str
    feature: str
    attach_permission: str


FILE_PURPOSES = {
    "sales.party_document": FilePurpose(PARTY_OWNER, base.PARTIES, PARTY_MANAGE),
    "sales.quotation_document": FilePurpose(QUOTATION_OWNER, base.QUOTATIONS, QUOTATION_MANAGE),
    "sales.invoice_document": FilePurpose(INVOICE_OWNER, base.INVOICES, INVOICE_MANAGE),
}
PURPOSE_OF = {spec.owner_type: purpose for purpose, spec in FILE_PURPOSES.items()}


def _load(model: Any, owner_id: str) -> Any:
    try:
        return model.objects.filter(pk=uuid.UUID(str(owner_id))).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def can_read_file(user: Any, owner_type: str, owner_id: str) -> bool:
    """A file follows the record it is attached to (BR-91)."""
    if owner_type == PARTY_OWNER:
        return _load(Party, owner_id) is not None and may_view_party(user)
    if owner_type == QUOTATION_OWNER:
        found = _load(Quotation, owner_id)
        return found is not None and may_view_quotation(user, found)
    if owner_type == INVOICE_OWNER:
        found = _load(Invoice, owner_id)
        return found is not None and may_view_invoice(user, found)
    return False


def can_attach_to(user: Any, owner_type: str, owner_id: str) -> bool:
    if owner_type == PARTY_OWNER:
        return _load(Party, owner_id) is not None and holds(user, PARTY_MANAGE)
    if owner_type == QUOTATION_OWNER:
        found = _load(Quotation, owner_id)
        return found is not None and may_manage_quotation(user, found)
    if owner_type == INVOICE_OWNER:
        found = _load(Invoice, owner_id)
        return found is not None and may_manage_invoice(user, found)
    return False
