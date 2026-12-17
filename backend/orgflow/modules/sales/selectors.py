"""Read queries for Sales. Scope filtering is applied here from the caller's scope sets."""

import datetime as dt
from typing import Any

from django.db.models import (
    BooleanField,
    Case,
    CharField,
    Exists,
    ExpressionWrapper,
    F,
    OuterRef,
    Q,
    QuerySet,
    Value,
    When,
)

from orgflow.modules.sales import policies
from orgflow.modules.sales.models import (
    Invoice,
    InvoiceLine,
    Item,
    Party,
    Quotation,
    QuotationLine,
    TaxRate,
)

OPEN_INVOICE = ("issued", "partly_paid")


def quotations(*, lines: bool = False) -> QuerySet[Quotation]:
    """Quotations with what a row shows; ``lines`` also loads the lines (for one document)."""
    found = Quotation.objects.select_related(
        "party", "contact", "owner", "department", "branch", "revision_of"
    )
    return found.prefetch_related("lines__item") if lines else found


def invoices(today: dt.date | None = None, *, lines: bool = False) -> QuerySet[Invoice]:
    found = Invoice.objects.select_related(
        "party", "contact", "owner", "department", "branch", "source_quotation"
    )
    if lines:
        found = found.prefetch_related("lines__item")
    return with_effective_status(found, today) if today is not None else found


def with_effective_status(queryset: QuerySet[Invoice], today: dt.date) -> QuerySet[Invoice]:
    """``effective_status``: the stored status, or ``overdue`` for an invoice with a balance whose
    due date has passed (computed, so nothing has to run at midnight)."""
    return queryset.annotate(
        effective_status=Case(
            When(status__in=OPEN_INVOICE, due_date__lt=today, then=Value("overdue")),
            default=F("status"),
            output_field=CharField(),
        )
    )


def scoped(queryset: QuerySet[Any], scope: Any) -> QuerySet[Any]:
    return queryset if scope.all else queryset.filter(policies.scope_q(scope))


def visible_quotations(user: Any) -> QuerySet[Quotation]:
    """Quotations the user may read (view or manage scope, union)."""
    return quotations().filter(policies.union_q(user, policies.QUOTATION_READ))


def visible_invoices(user: Any, today: dt.date) -> QuerySet[Invoice]:
    return invoices(today).filter(policies.union_q(user, policies.INVOICE_READ))


def parties() -> QuerySet[Party]:
    return Party.objects.prefetch_related("contacts")


def items(*, include_inactive: bool) -> QuerySet[Item]:
    found = Item.objects.select_related("default_tax").annotate(
        in_use=ExpressionWrapper(
            Q(Exists(QuotationLine.objects.filter(item=OuterRef("pk"))))
            | Q(Exists(InvoiceLine.objects.filter(item=OuterRef("pk")))),
            output_field=BooleanField(),
        )
    )
    return found if include_inactive else found.filter(is_active=True)


def tax_rates(*, include_inactive: bool) -> QuerySet[TaxRate]:
    found = TaxRate.objects.annotate(
        in_use=ExpressionWrapper(
            Q(Exists(QuotationLine.objects.filter(tax_rate=OuterRef("pk"))))
            | Q(Exists(InvoiceLine.objects.filter(tax_rate=OuterRef("pk"))))
            | Q(Exists(Item.objects.filter(default_tax=OuterRef("pk")))),
            output_field=BooleanField(),
        )
    )
    return found if include_inactive else found.filter(is_active=True)
