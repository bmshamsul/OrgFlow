"""OpenAPI shapes of the Sales API (they describe what ``bodies`` returns)."""

from typing import Any

from drf_spectacular.utils import inline_serializer
from rest_framework import serializers as s

from orgflow.common.schema import error_response


def money(**kw: Any) -> s.DecimalField:
    return s.DecimalField(max_digits=14, decimal_places=2, **kw)


Obj = s.DictField()
OptObj = s.DictField(allow_null=True)

Settings = inline_serializer(
    "SalesSettings",
    {
        "quotation_prefix": s.CharField(),
        "invoice_prefix": s.CharField(),
        "number_width": s.IntegerField(),
        "default_valid_days": s.IntegerField(),
        "default_payment_terms_days": s.IntegerField(),
        "quotation_terms": s.CharField(),
        "invoice_terms": s.CharField(),
        "company_name": s.CharField(),
        "company_address": s.CharField(),
        "company_tax_id": s.CharField(),
        "company_email": s.CharField(),
        "company_phone": s.CharField(),
        "footer": s.CharField(),
        "example_quotation_number": s.CharField(required=False),
        "example_invoice_number": s.CharField(required=False),
    },
)
SettingsWrite = inline_serializer(
    "SalesSettingsWrite",
    {
        "quotation_prefix": s.CharField(required=False),
        "invoice_prefix": s.CharField(required=False),
        "number_width": s.IntegerField(required=False),
        "default_valid_days": s.IntegerField(required=False),
        "default_payment_terms_days": s.IntegerField(required=False),
        "quotation_terms": s.CharField(required=False, allow_blank=True),
        "invoice_terms": s.CharField(required=False, allow_blank=True),
        "company_name": s.CharField(required=False, allow_blank=True),
        "company_address": s.CharField(required=False, allow_blank=True),
        "company_tax_id": s.CharField(required=False, allow_blank=True),
        "company_email": s.CharField(required=False, allow_blank=True),
        "company_phone": s.CharField(required=False, allow_blank=True),
        "footer": s.CharField(required=False, allow_blank=True),
    },
)
TaxRate = inline_serializer(
    "SalesTaxRate",
    {
        "id": s.UUIDField(),
        "name": s.CharField(),
        "percent": s.DecimalField(max_digits=5, decimal_places=2),
        "is_active": s.BooleanField(),
        "in_use": s.BooleanField(),
    },
)
TaxRateWrite = inline_serializer(
    "SalesTaxRateWrite",
    {
        "name": s.CharField(required=False),
        "percent": s.DecimalField(max_digits=5, decimal_places=2, required=False),
        "is_active": s.BooleanField(required=False),
    },
)
Item = inline_serializer(
    "SalesItem",
    {
        "id": s.UUIDField(),
        "code": s.CharField(),
        "name": s.CharField(),
        "description": s.CharField(),
        "kind": s.CharField(),
        "unit": s.CharField(),
        "unit_price": money(),
        "default_tax": OptObj,
        "is_active": s.BooleanField(),
        "in_use": s.BooleanField(),
    },
)
ItemWrite = inline_serializer(
    "SalesItemWrite",
    {
        "code": s.CharField(required=False),
        "name": s.CharField(required=False),
        "description": s.CharField(required=False, allow_blank=True),
        "kind": s.ChoiceField(choices=["product", "service"], required=False),
        "unit": s.CharField(required=False),
        "unit_price": money(required=False),
        "default_tax_id": s.UUIDField(required=False, allow_null=True),
        "is_active": s.BooleanField(required=False),
    },
)
Contact = inline_serializer(
    "SalesContact",
    {
        "id": s.UUIDField(),
        "name": s.CharField(),
        "title": s.CharField(),
        "email": s.CharField(),
        "phone": s.CharField(),
        "is_primary": s.BooleanField(),
    },
)
ContactWrite = inline_serializer(
    "SalesContactWrite",
    {
        "name": s.CharField(required=False),
        "title": s.CharField(required=False, allow_blank=True),
        "email": s.CharField(required=False, allow_blank=True),
        "phone": s.CharField(required=False, allow_blank=True),
        "is_primary": s.BooleanField(required=False),
    },
)
Party = inline_serializer(
    "SalesParty",
    {
        "id": s.UUIDField(),
        "code": s.CharField(),
        "name": s.CharField(),
        "legal_name": s.CharField(),
        "is_customer": s.BooleanField(),
        "is_vendor": s.BooleanField(),
        "tax_id": s.CharField(),
        "email": s.CharField(),
        "phone": s.CharField(),
        "website": s.CharField(),
        "country": s.CharField(),
        "default_currency": s.CharField(),
        "payment_terms_days": s.IntegerField(),
        "is_active": s.BooleanField(),
        "primary_contact": OptObj,
        "created_at": s.DateTimeField(),
        "billing_address": s.CharField(required=False),
        "shipping_address": s.CharField(required=False),
        "notes": s.CharField(required=False),
        "contacts": s.ListField(child=s.DictField(), required=False),
    },
)
PartyWrite = inline_serializer(
    "SalesPartyWrite",
    {
        "name": s.CharField(required=False),
        "legal_name": s.CharField(required=False, allow_blank=True),
        "is_customer": s.BooleanField(required=False),
        "is_vendor": s.BooleanField(required=False),
        "tax_id": s.CharField(required=False, allow_blank=True),
        "email": s.CharField(required=False, allow_blank=True),
        "phone": s.CharField(required=False, allow_blank=True),
        "website": s.CharField(required=False, allow_blank=True),
        "billing_address": s.CharField(required=False, allow_blank=True),
        "shipping_address": s.CharField(required=False, allow_blank=True),
        "country": s.CharField(required=False, allow_blank=True),
        "default_currency": s.CharField(required=False, allow_blank=True),
        "payment_terms_days": s.IntegerField(required=False),
        "notes": s.CharField(required=False, allow_blank=True),
        "is_active": s.BooleanField(required=False),
    },
)
Note = inline_serializer(
    "SalesPartyNote",
    {"id": s.UUIDField(), "body": s.CharField(), "author": Obj, "created_at": s.DateTimeField()},
)
Activity = inline_serializer(
    "SalesActivity",
    {
        "at": s.DateTimeField(),
        "kind": s.CharField(),
        "title": s.CharField(),
        "actor": s.CharField(),
        "ref": Obj,
    },
)
Document = inline_serializer(
    "SalesDocumentFile",
    {
        "id": s.UUIDField(),
        "name": s.CharField(),
        "size": s.IntegerField(),
        "content_type": s.CharField(),
        "uploaded_at": s.DateTimeField(),
        "previewable": s.BooleanField(),
        "can_download": s.BooleanField(),
    },
)
LineWrite = inline_serializer(
    "SalesLineWrite",
    {
        "item_id": s.UUIDField(required=False, allow_null=True),
        "description": s.CharField(required=False),
        "quantity": s.DecimalField(max_digits=12, decimal_places=3, required=False),
        "unit": s.CharField(required=False, allow_blank=True),
        "unit_price": money(required=False),
        "discount_type": s.ChoiceField(choices=["percent", "amount"], required=False),
        "discount_value": money(required=False),
        "tax_rate_id": s.UUIDField(required=False, allow_null=True),
    },
)
_doc_write: dict[str, Any] = {
    "party_id": s.UUIDField(required=False),
    "contact_id": s.UUIDField(required=False, allow_null=True),
    "owner_id": s.UUIDField(required=False),
    "currency": s.CharField(required=False),
    "notes": s.CharField(required=False, allow_blank=True),
    "terms": s.CharField(required=False, allow_blank=True),
    "discount_type": s.ChoiceField(choices=["percent", "amount"], required=False),
    "discount_value": money(required=False),
    "lines": s.ListField(child=LineWrite, required=False),
}
QuotationWrite = inline_serializer(
    "SalesQuotationWrite",
    {
        **_doc_write,
        "issue_date": s.DateField(required=False),
        "valid_until": s.DateField(required=False),
    },
)
InvoiceWrite = inline_serializer(
    "SalesInvoiceWrite", {**_doc_write, "payment_terms_days": s.IntegerField(required=False)}
)
_doc_read: dict[str, Any] = {
    "id": s.UUIDField(),
    "number": s.CharField(),
    "status": s.CharField(),
    "party": Obj,
    "contact": OptObj,
    "owner": OptObj,
    "department": OptObj,
    "branch": OptObj,
    "currency": s.CharField(),
    "subtotal": money(),
    "discount_total": money(),
    "document_discount": money(),
    "discount_type": s.CharField(),
    "discount_value": money(),
    "tax_total": money(),
    "total": money(),
    "created_at": s.DateTimeField(),
    "notes": s.CharField(required=False),
    "terms": s.CharField(required=False),
    "lines": s.ListField(child=s.DictField(), required=False),
    "history": s.ListField(child=s.DictField(), required=False),
    "documents": s.ListField(child=s.DictField(), required=False),
}
Quotation = inline_serializer(
    "SalesQuotation",
    {
        **_doc_read,
        "issue_date": s.DateField(),
        "valid_until": s.DateField(),
        "revision_of": OptObj,
        "invoice": s.DictField(allow_null=True, required=False),
        "can_edit": s.BooleanField(),
        "can_send": s.BooleanField(),
        "can_accept": s.BooleanField(),
        "can_decline": s.BooleanField(),
        "can_cancel": s.BooleanField(),
        "can_revise": s.BooleanField(),
        "can_convert": s.BooleanField(),
    },
)
Invoice = inline_serializer(
    "SalesInvoice",
    {
        **_doc_read,
        "stored_status": s.CharField(),
        "payment_terms_days": s.IntegerField(),
        "issue_date": s.DateField(allow_null=True),
        "due_date": s.DateField(allow_null=True),
        "source_quotation": OptObj,
        "paid_total": money(),
        "balance": money(allow_null=True),
        "days_overdue": s.IntegerField(),
        "issued_at": s.DateTimeField(allow_null=True, required=False),
        "voided_at": s.DateTimeField(allow_null=True, required=False),
        "void_reason": s.CharField(required=False),
        "payments": s.ListField(child=s.DictField(), required=False),
        "can_edit": s.BooleanField(),
        "can_delete": s.BooleanField(),
        "can_copy": s.BooleanField(),
        "can_issue": s.BooleanField(),
        "can_void": s.BooleanField(),
        "can_record_payment": s.BooleanField(),
        "can_reverse_payment": s.BooleanField(),
    },
)
Payment = inline_serializer(
    "SalesPayment",
    {
        "id": s.UUIDField(),
        "paid_on": s.DateField(),
        "amount": money(),
        "method": s.CharField(),
        "reference": s.CharField(),
        "note": s.CharField(),
        "reverses": s.UUIDField(allow_null=True),
        "is_reversal": s.BooleanField(),
        "is_reversed": s.BooleanField(),
        "recorded_by": Obj,
        "recorded_at": s.DateTimeField(),
    },
)
PaymentWrite = inline_serializer(
    "SalesPaymentWrite",
    {
        "paid_on": s.DateField(required=False),
        "amount": money(),
        "method": s.CharField(help_text="cash, bank, cheque, mobile, card or other"),
        "reference": s.CharField(required=False, allow_blank=True),
        "note": s.CharField(required=False, allow_blank=True),
    },
)
Reason = inline_serializer("SalesReason", {"reason": s.CharField()})
NoteBody = inline_serializer("SalesNoteBody", {"body": s.CharField()})
Note500 = inline_serializer("SalesNote", {"note": s.CharField(required=False, allow_blank=True)})
FileLinkBody = inline_serializer("SalesFileLink", {"file_id": s.UUIDField()})

ACTION = {
    400: error_response("VALIDATION_ERROR"),
    404: error_response("NOT_FOUND"),
    409: error_response("STATE_INVALID"),
}
READ = {404: error_response("NOT_FOUND")}
