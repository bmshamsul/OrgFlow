"""HTTP API of quotations and invoices: lists, detail, the actions on them, payments, PDFs and
attached documents. Reading follows the view permission's scope (a holder of the manage
permission can also open what they manage); a document outside the scope is not found."""

from typing import Any

from django.db.models import Q
from django.http import HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.api import (
    PAGE_DOC,
    PAGE_PARAMS,
    body,
    choice_param,
    date_param,
    page,
    paged,
    params,
    plain,
    query,
    uuid_param,
)
from orgflow.common.errors import NotFound
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import resolve, user_labels
from orgflow.modules.modules.interface import DeclaredAPIView, RequiresPermission
from orgflow.modules.sales import (
    attachments,
    base,
    bodies,
    invoices,
    pdfdocs,
    policies,
    quotations,
    schemas,
    selectors,
)
from orgflow.modules.sales.api import file_body
from orgflow.modules.sales.models import History, Invoice, InvoicePayment, Quotation

QUOTATION_STATUSES = [s for s, _ in Quotation.Status.choices]
INVOICE_STATUSES = [*[s for s, _ in Invoice.Status.choices], "overdue"]
_FILTERS = {"status", "party", "owner", "department", "branch", "q", "from", "to"}
_FILTER_DOC = params(
    ("status", str, "A status"),
    ("party", str, "Customer ID"),
    ("owner", str, "Salesperson (employee) ID"),
    ("department", str, "Department ID"),
    ("branch", str, "Branch ID"),
    ("q", str, "Part of the number or the customer's name"),
    ("from", str, "Issue date from (YYYY-MM-DD)"),
    ("to", str, "Issue date to (YYYY-MM-DD)"),
)


class _Quotations(DeclaredAPIView):
    module = "sales"
    feature = base.QUOTATIONS


class _Invoices(DeclaredAPIView):
    module = "sales"
    feature = base.INVOICES


def _filtered(request: Request, queryset: Any, statuses: list[str], *, invoice: bool) -> Any:
    found = query(request, PAGE_PARAMS | _FILTERS)
    if found.get("status"):
        status = choice_param(found, "status", statuses, "")
        queryset = (
            queryset.filter(effective_status=status) if invoice else queryset.filter(status=status)
        )
    for name, lookup in (
        ("party", "party_id"),
        ("owner", "owner_id"),
        ("department", "department_id"),
        ("branch", "branch_id"),
    ):
        value = uuid_param(found, name)
        if value is not None:
            queryset = queryset.filter(**{lookup: value})
    text = found.get("q", "").strip()
    if text:
        queryset = queryset.filter(Q(number__icontains=text) | Q(party__name__icontains=text))
    start, end = date_param(found, "from"), date_param(found, "to")
    if start:
        queryset = queryset.filter(issue_date__gte=start)
    if end:
        queryset = queryset.filter(issue_date__lte=end)
    return queryset


def _history(subject_type: str, subject_id: Any) -> list[dict[str, Any]]:
    rows = list(History.objects.filter(subject_type=subject_type, subject_id=subject_id))
    return bodies.history_body(rows, user_labels({h.by_id for h in rows if h.by_id}))


def _documents(owner_type: str, owner_id: Any) -> list[dict[str, Any]]:
    return [file_body(f) for f in attachments.listing(owner_type, owner_id)]


# --- quotations -------------------------------------------------------------------------------


def _quotation(request: Request, quotation_id: str, *codes: str) -> Quotation:
    found = quotations.get_quotation(quotation_id)
    if found is None or not policies.reaches(request.user, codes or policies.QUOTATION_READ, found):
        raise NotFound("Quotation not found.")
    return found


def _quotation_detail(request: Request, q: Quotation) -> dict[str, Any]:
    fresh = quotations.get_quotation(q.pk) or q
    out: dict[str, Any] = plain(
        bodies.quotation_body(
            fresh,
            request.user,
            detail=True,
            extras={
                "history": _history(base.QUOTATION, fresh.pk),
                "documents": _documents(policies.QUOTATION_OWNER, fresh.pk),
            },
        )
    )
    return out


class QuotationListView(_Quotations):
    access = {
        "GET": RequiresPermission(policies.QUOTATION_VIEW),
        "POST": RequiresPermission(policies.QUOTATION_MANAGE),
    }

    @extend_schema(
        operation_id="salesQuotationsList",
        summary="Quotations in the caller's scope",
        parameters=PAGE_DOC + _FILTER_DOC,
        responses={200: paged("SalesQuotationPage", schemas.Quotation)},
    )
    def get(self, request: Request) -> Response:
        scope = resolve(request.user, policies.QUOTATION_VIEW)
        queryset = _filtered(
            request,
            selectors.scoped(selectors.quotations(), scope),
            QUOTATION_STATUSES,
            invoice=False,
        )
        return page(
            request, self, queryset, lambda q: plain(bodies.quotation_body(q, request.user))
        )

    @extend_schema(
        operation_id="salesQuotationsCreate",
        summary="Make a quotation (a draft with the next QUO number)",
        request=schemas.QuotationWrite,
        responses={201: schemas.Quotation, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        made = quotations.create_quotation(body(request), user=request.user)
        return Response(_quotation_detail(request, made), status=201)


class QuotationDetailView(_Quotations):
    access = {
        "GET": RequiresPermission(policies.QUOTATION_VIEW),
        "PATCH": RequiresPermission(policies.QUOTATION_MANAGE),
    }

    @extend_schema(
        operation_id="salesQuotationsGet",
        summary="One quotation with its lines, history and documents",
        responses={200: schemas.Quotation, **schemas.READ},
    )
    def get(self, request: Request, quotation_id: str) -> Response:
        return Response(_quotation_detail(request, _quotation(request, quotation_id)))

    @extend_schema(
        operation_id="salesQuotationsUpdate",
        summary="Change a draft quotation (lines, when sent, replace the old ones)",
        request=schemas.QuotationWrite,
        responses={200: schemas.Quotation, **schemas.ACTION},
    )
    def patch(self, request: Request, quotation_id: str) -> Response:
        updated = quotations.update_quotation(quotation_id, body(request), user=request.user)
        return Response(_quotation_detail(request, updated))


class _QuotationAction(_Quotations):
    access = RequiresPermission(policies.QUOTATION_MANAGE)

    def _run(self, request: Request, quotation_id: str, fn: Any, *, note: bool) -> Response:
        data = body(request) if request.data else {}
        result = (
            fn(quotation_id, data, user=request.user)
            if note
            else fn(quotation_id, user=request.user)
        )
        return Response(_quotation_detail(request, result))


class QuotationSendView(_QuotationAction):
    @extend_schema(
        operation_id="salesQuotationsSend",
        summary="Mark a draft as sent",
        request=None,
        responses={200: schemas.Quotation, **schemas.ACTION},
    )
    def post(self, request: Request, quotation_id: str) -> Response:
        return self._run(request, quotation_id, quotations.send, note=False)


class QuotationAcceptView(_QuotationAction):
    @extend_schema(
        operation_id="salesQuotationsAccept",
        summary="Record that the customer accepted",
        request=schemas.Note500,
        responses={200: schemas.Quotation, **schemas.ACTION},
    )
    def post(self, request: Request, quotation_id: str) -> Response:
        return self._run(request, quotation_id, quotations.accept, note=True)


class QuotationDeclineView(_QuotationAction):
    @extend_schema(
        operation_id="salesQuotationsDecline",
        summary="Record that the customer declined",
        request=schemas.Note500,
        responses={200: schemas.Quotation, **schemas.ACTION},
    )
    def post(self, request: Request, quotation_id: str) -> Response:
        return self._run(request, quotation_id, quotations.decline, note=True)


class QuotationCancelView(_QuotationAction):
    @extend_schema(
        operation_id="salesQuotationsCancel",
        summary="Cancel a quotation (its number stays used)",
        request=schemas.Note500,
        responses={200: schemas.Quotation, **schemas.ACTION},
    )
    def post(self, request: Request, quotation_id: str) -> Response:
        return self._run(request, quotation_id, quotations.cancel, note=True)


class QuotationReviseView(_QuotationAction):
    @extend_schema(
        operation_id="salesQuotationsRevise",
        summary="Make a new draft from a sent, declined or expired quotation",
        request=None,
        responses={201: schemas.Quotation, **schemas.ACTION},
    )
    def post(self, request: Request, quotation_id: str) -> Response:
        made = quotations.revise(quotation_id, user=request.user)
        return Response(_quotation_detail(request, made), status=201)


class QuotationConvertView(_Quotations):
    access = RequiresPermission(policies.INVOICE_MANAGE)
    feature = base.INVOICES

    @extend_schema(
        operation_id="salesQuotationsConvert",
        summary="Make a draft invoice from an accepted quotation",
        request=None,
        responses={201: schemas.Invoice, **schemas.ACTION},
    )
    def post(self, request: Request, quotation_id: str) -> Response:
        made = invoices.create_from_quotation(quotation_id, user=request.user)
        return Response(_invoice_detail(request, made), status=201)


class QuotationPdfView(_Quotations):
    access = RequiresPermission(policies.QUOTATION_VIEW)

    @extend_schema(
        operation_id="salesQuotationsPdf",
        summary="The quotation as a PDF",
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, **schemas.READ},
    )
    def get(self, request: Request, quotation_id: str) -> HttpResponse:
        found = _quotation(request, quotation_id)
        return _pdf(pdfdocs.render(found), pdfdocs.filename(found, "quotation"))


def _pdf(content: bytes, name: str) -> HttpResponse:
    response = HttpResponse(content, content_type="application/pdf")
    response["Content-Disposition"] = f'attachment; filename="{name}"'
    response["X-Content-Type-Options"] = "nosniff"
    return response


class QuotationDocumentListView(_Quotations):
    access = {
        "GET": RequiresPermission(policies.QUOTATION_VIEW),
        "POST": RequiresPermission(policies.QUOTATION_MANAGE),
    }

    @extend_schema(
        operation_id="salesQuotationDocumentsList",
        summary="Documents attached to a quotation",
        responses={200: schemas.Document.__class__(many=True), **schemas.READ},
    )
    def get(self, request: Request, quotation_id: str) -> Response:
        found = _quotation(request, quotation_id)
        return Response(plain(_documents(policies.QUOTATION_OWNER, found.pk)))

    @extend_schema(
        operation_id="salesQuotationDocumentsAttach",
        summary="Attach an uploaded file (purpose sales.quotation_document)",
        request=schemas.FileLinkBody,
        responses={201: schemas.Document, **schemas.ACTION},
    )
    def post(self, request: Request, quotation_id: str) -> Response:
        found = _quotation(request, quotation_id, policies.QUOTATION_MANAGE)
        file = attachments.attach(
            policies.QUOTATION_OWNER, found.pk, body(request).get("file_id"), user=request.user
        )
        return Response(plain(file_body(file)), status=201)


class QuotationDocumentDetailView(_Quotations):
    access = RequiresPermission(policies.QUOTATION_MANAGE)

    @extend_schema(
        operation_id="salesQuotationDocumentsRemove",
        summary="Remove a document from a quotation",
        responses={204: None, **schemas.READ},
    )
    def delete(self, request: Request, quotation_id: str, file_id: str) -> Response:
        found = _quotation(request, quotation_id, policies.QUOTATION_MANAGE)
        attachments.detach(policies.QUOTATION_OWNER, found.pk, file_id, user=request.user)
        return Response(status=204)


# --- invoices ---------------------------------------------------------------------------------


def _invoice(request: Request, invoice_id: str, *codes: str) -> Invoice:
    found = invoices.get_invoice(invoice_id)
    if found is None or not policies.reaches(request.user, codes or policies.INVOICE_READ, found):
        raise NotFound("Invoice not found.")
    return found


def _payments(invoice: Invoice) -> list[dict[str, Any]]:
    # Oldest first; a reversal never comes before the payment it undoes, even at the same instant.
    rows = sorted(
        InvoicePayment.objects.filter(invoice=invoice),
        key=lambda p: (p.paid_on, p.created_at, p.reverses_id is not None),
    )
    names = user_labels({p.recorded_by_id for p in rows})
    reversed_ids = {p.reverses_id for p in rows if p.reverses_id}
    return [bodies.payment_body(p, names, reversed_ids=reversed_ids) for p in rows]


def _invoice_detail(request: Request, i: Invoice) -> dict[str, Any]:
    fresh = invoices.get_invoice(i.pk) or i
    out: dict[str, Any] = plain(
        bodies.invoice_body(
            fresh,
            request.user,
            base.today(),
            detail=True,
            extras={
                "history": _history(base.INVOICE, fresh.pk),
                "payments": _payments(fresh),
                "documents": _documents(policies.INVOICE_OWNER, fresh.pk),
            },
        )
    )
    return out


class InvoiceListView(_Invoices):
    access = {
        "GET": RequiresPermission(policies.INVOICE_VIEW),
        "POST": RequiresPermission(policies.INVOICE_MANAGE),
    }

    @extend_schema(
        operation_id="salesInvoicesList",
        summary="Invoices in the caller's scope (status overdue is computed from the due date)",
        parameters=PAGE_DOC + _FILTER_DOC,
        responses={200: paged("SalesInvoicePage", schemas.Invoice)},
    )
    def get(self, request: Request) -> Response:
        today = base.today()
        scope = resolve(request.user, policies.INVOICE_VIEW)
        queryset = _filtered(
            request,
            selectors.scoped(selectors.invoices(today), scope),
            INVOICE_STATUSES,
            invoice=True,
        )
        return page(
            request,
            self,
            queryset,
            lambda i: plain(bodies.invoice_body(i, request.user, today)),
        )

    @extend_schema(
        operation_id="salesInvoicesCreate",
        summary="Make a draft invoice (it gets its number when it is issued)",
        request=schemas.InvoiceWrite,
        responses={201: schemas.Invoice, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        made = invoices.create_invoice(body(request), user=request.user)
        return Response(_invoice_detail(request, made), status=201)


class InvoiceDetailView(_Invoices):
    access = {
        "GET": RequiresPermission(policies.INVOICE_VIEW),
        "PATCH": RequiresPermission(policies.INVOICE_MANAGE),
        "DELETE": RequiresPermission(policies.INVOICE_MANAGE),
    }

    @extend_schema(
        operation_id="salesInvoicesGet",
        summary="One invoice with its lines, payments, history and documents",
        responses={200: schemas.Invoice, **schemas.READ},
    )
    def get(self, request: Request, invoice_id: str) -> Response:
        return Response(_invoice_detail(request, _invoice(request, invoice_id)))

    @extend_schema(
        operation_id="salesInvoicesUpdate",
        summary="Change a draft invoice (an issued invoice cannot change)",
        request=schemas.InvoiceWrite,
        responses={200: schemas.Invoice, **schemas.ACTION},
    )
    def patch(self, request: Request, invoice_id: str) -> Response:
        updated = invoices.update_invoice(invoice_id, body(request), user=request.user)
        return Response(_invoice_detail(request, updated))

    @extend_schema(
        operation_id="salesInvoicesDelete",
        summary="Delete a draft invoice (it has no number yet)",
        responses={204: None, **schemas.READ, 409: error_response("STATE_INVALID")},
    )
    def delete(self, request: Request, invoice_id: str) -> Response:
        invoices.delete_draft(invoice_id, user=request.user)
        return Response(status=204)


class InvoiceIssueView(_Invoices):
    access = RequiresPermission(policies.INVOICE_ISSUE)

    @extend_schema(
        operation_id="salesInvoicesIssue",
        summary="Issue a draft: it gets its number and due date and can no longer change",
        request=None,
        responses={200: schemas.Invoice, **schemas.ACTION},
    )
    def post(self, request: Request, invoice_id: str) -> Response:
        return Response(_invoice_detail(request, invoices.issue(invoice_id, user=request.user)))


class InvoiceVoidView(_Invoices):
    access = RequiresPermission(policies.INVOICE_VOID)

    @extend_schema(
        operation_id="salesInvoicesVoid",
        summary="Void an issued invoice without payments (it keeps its number)",
        request=schemas.Reason,
        responses={200: schemas.Invoice, **schemas.ACTION},
    )
    def post(self, request: Request, invoice_id: str) -> Response:
        voided = invoices.void(invoice_id, body(request), user=request.user)
        return Response(_invoice_detail(request, voided))


class InvoiceCopyView(_Invoices):
    access = RequiresPermission(policies.INVOICE_MANAGE)

    @extend_schema(
        operation_id="salesInvoicesCopy",
        summary="Make a new draft with the content of an invoice (to replace a void one, say)",
        request=None,
        responses={201: schemas.Invoice, **schemas.ACTION},
    )
    def post(self, request: Request, invoice_id: str) -> Response:
        made = invoices.copy_invoice(invoice_id, user=request.user)
        return Response(_invoice_detail(request, made), status=201)


class InvoicePaymentListView(_Invoices):
    access = {
        "GET": RequiresPermission(policies.INVOICE_VIEW),
        "POST": RequiresPermission(policies.PAYMENT_RECORD),
    }

    @extend_schema(
        operation_id="salesInvoicePaymentsList",
        summary="Payments and reversals of an invoice, oldest first",
        responses={200: schemas.Payment.__class__(many=True), **schemas.READ},
    )
    def get(self, request: Request, invoice_id: str) -> Response:
        return Response(plain(_payments(_invoice(request, invoice_id))))

    @extend_schema(
        operation_id="salesInvoicePaymentsRecord",
        summary="Record a payment (more than the balance is refused)",
        request=schemas.PaymentWrite,
        responses={201: schemas.Payment, **schemas.ACTION},
    )
    def post(self, request: Request, invoice_id: str) -> Response:
        made = invoices.record_payment(invoice_id, body(request), user=request.user)
        names = user_labels({made.recorded_by_id})
        return Response(plain(bodies.payment_body(made, names, reversed_ids=set())), status=201)


class InvoicePaymentReverseView(_Invoices):
    access = RequiresPermission(policies.PAYMENT_RECORD)

    @extend_schema(
        operation_id="salesInvoicePaymentsReverse",
        summary="Undo a payment with a reversing entry",
        request=schemas.Reason,
        responses={201: schemas.Payment, **schemas.ACTION},
    )
    def post(self, request: Request, invoice_id: str, payment_id: str) -> Response:
        made = invoices.reverse_payment(invoice_id, payment_id, body(request), user=request.user)
        names = user_labels({made.recorded_by_id})
        return Response(plain(bodies.payment_body(made, names, reversed_ids=set())), status=201)


class InvoicePdfView(_Invoices):
    access = RequiresPermission(policies.INVOICE_VIEW)

    @extend_schema(
        operation_id="salesInvoicesPdf",
        summary="The invoice as a PDF (copy=true marks it COPY)",
        parameters=[OpenApiParameter("copy", str, required=False, enum=["true", "false"])],
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, **schemas.READ},
    )
    def get(self, request: Request, invoice_id: str) -> HttpResponse:
        params = query(request, {"copy"})
        found = _invoice(request, invoice_id)
        return _pdf(
            pdfdocs.render(found, copy=params.get("copy") == "true"),
            pdfdocs.filename(found, "invoice"),
        )


class InvoiceDocumentListView(_Invoices):
    access = {
        "GET": RequiresPermission(policies.INVOICE_VIEW),
        "POST": RequiresPermission(policies.INVOICE_MANAGE),
    }

    @extend_schema(
        operation_id="salesInvoiceDocumentsList",
        summary="Documents attached to an invoice",
        responses={200: schemas.Document.__class__(many=True), **schemas.READ},
    )
    def get(self, request: Request, invoice_id: str) -> Response:
        found = _invoice(request, invoice_id)
        return Response(plain(_documents(policies.INVOICE_OWNER, found.pk)))

    @extend_schema(
        operation_id="salesInvoiceDocumentsAttach",
        summary="Attach an uploaded file (purpose sales.invoice_document); allowed after issue",
        request=schemas.FileLinkBody,
        responses={201: schemas.Document, **schemas.ACTION},
    )
    def post(self, request: Request, invoice_id: str) -> Response:
        found = _invoice(request, invoice_id, policies.INVOICE_MANAGE)
        file = attachments.attach(
            policies.INVOICE_OWNER, found.pk, body(request).get("file_id"), user=request.user
        )
        return Response(plain(file_body(file)), status=201)


class InvoiceDocumentDetailView(_Invoices):
    access = RequiresPermission(policies.INVOICE_MANAGE)

    @extend_schema(
        operation_id="salesInvoiceDocumentsRemove",
        summary="Remove a document from an invoice",
        responses={204: None, **schemas.READ},
    )
    def delete(self, request: Request, invoice_id: str, file_id: str) -> Response:
        found = _invoice(request, invoice_id, policies.INVOICE_MANAGE)
        attachments.detach(policies.INVOICE_OWNER, found.pk, file_id, user=request.user)
        return Response(status=204)
