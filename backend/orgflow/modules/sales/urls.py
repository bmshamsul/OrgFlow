from django.urls import path

from orgflow.modules.sales import api, api_docs, api_reports

urlpatterns = [
    path("sales/settings", api.SettingsView.as_view(), name="sales-settings"),
    path("sales/tax-rates", api.TaxRateListView.as_view(), name="sales-tax-rates"),
    path("sales/tax-rates/<str:tax_id>", api.TaxRateDetailView.as_view(), name="sales-tax-rate"),
    path("sales/items", api.ItemListView.as_view(), name="sales-items"),
    path("sales/items/<str:item_id>", api.ItemDetailView.as_view(), name="sales-item"),
    # customers and vendors
    path("sales/parties", api.PartyListView.as_view(), name="sales-parties"),
    path("sales/parties/<str:party_id>", api.PartyDetailView.as_view(), name="sales-party"),
    path(
        "sales/parties/<str:party_id>/contacts",
        api.ContactListView.as_view(),
        name="sales-party-contacts",
    ),
    path(
        "sales/parties/<str:party_id>/contacts/<str:contact_id>",
        api.ContactDetailView.as_view(),
        name="sales-party-contact",
    ),
    path(
        "sales/parties/<str:party_id>/notes", api.NoteListView.as_view(), name="sales-party-notes"
    ),
    path(
        "sales/parties/<str:party_id>/activity",
        api.ActivityView.as_view(),
        name="sales-party-activity",
    ),
    path(
        "sales/parties/<str:party_id>/documents",
        api.PartyDocumentListView.as_view(),
        name="sales-party-documents",
    ),
    path(
        "sales/parties/<str:party_id>/documents/<str:file_id>",
        api.PartyDocumentDetailView.as_view(),
        name="sales-party-document",
    ),
    # quotations
    path("sales/quotations", api_docs.QuotationListView.as_view(), name="sales-quotations"),
    path(
        "sales/quotations/<str:quotation_id>",
        api_docs.QuotationDetailView.as_view(),
        name="sales-quotation",
    ),
    path(
        "sales/quotations/<str:quotation_id>/send",
        api_docs.QuotationSendView.as_view(),
        name="sales-quotation-send",
    ),
    path(
        "sales/quotations/<str:quotation_id>/accept",
        api_docs.QuotationAcceptView.as_view(),
        name="sales-quotation-accept",
    ),
    path(
        "sales/quotations/<str:quotation_id>/decline",
        api_docs.QuotationDeclineView.as_view(),
        name="sales-quotation-decline",
    ),
    path(
        "sales/quotations/<str:quotation_id>/cancel",
        api_docs.QuotationCancelView.as_view(),
        name="sales-quotation-cancel",
    ),
    path(
        "sales/quotations/<str:quotation_id>/revise",
        api_docs.QuotationReviseView.as_view(),
        name="sales-quotation-revise",
    ),
    path(
        "sales/quotations/<str:quotation_id>/convert",
        api_docs.QuotationConvertView.as_view(),
        name="sales-quotation-convert",
    ),
    path(
        "sales/quotations/<str:quotation_id>/pdf",
        api_docs.QuotationPdfView.as_view(),
        name="sales-quotation-pdf",
    ),
    path(
        "sales/quotations/<str:quotation_id>/documents",
        api_docs.QuotationDocumentListView.as_view(),
        name="sales-quotation-documents",
    ),
    path(
        "sales/quotations/<str:quotation_id>/documents/<str:file_id>",
        api_docs.QuotationDocumentDetailView.as_view(),
        name="sales-quotation-document",
    ),
    # invoices
    path("sales/invoices", api_docs.InvoiceListView.as_view(), name="sales-invoices"),
    path(
        "sales/invoices/<str:invoice_id>",
        api_docs.InvoiceDetailView.as_view(),
        name="sales-invoice",
    ),
    path(
        "sales/invoices/<str:invoice_id>/issue",
        api_docs.InvoiceIssueView.as_view(),
        name="sales-invoice-issue",
    ),
    path(
        "sales/invoices/<str:invoice_id>/void",
        api_docs.InvoiceVoidView.as_view(),
        name="sales-invoice-void",
    ),
    path(
        "sales/invoices/<str:invoice_id>/copy",
        api_docs.InvoiceCopyView.as_view(),
        name="sales-invoice-copy",
    ),
    path(
        "sales/invoices/<str:invoice_id>/payments",
        api_docs.InvoicePaymentListView.as_view(),
        name="sales-invoice-payments",
    ),
    path(
        "sales/invoices/<str:invoice_id>/payments/<str:payment_id>/reverse",
        api_docs.InvoicePaymentReverseView.as_view(),
        name="sales-invoice-payment-reverse",
    ),
    path(
        "sales/invoices/<str:invoice_id>/pdf",
        api_docs.InvoicePdfView.as_view(),
        name="sales-invoice-pdf",
    ),
    path(
        "sales/invoices/<str:invoice_id>/documents",
        api_docs.InvoiceDocumentListView.as_view(),
        name="sales-invoice-documents",
    ),
    path(
        "sales/invoices/<str:invoice_id>/documents/<str:file_id>",
        api_docs.InvoiceDocumentDetailView.as_view(),
        name="sales-invoice-document",
    ),
    # reports
    path(
        "sales/reports/quotations",
        api_reports.QuotationsView.as_view(),
        name="sales-report-quotations",
    ),
    path(
        "sales/reports/invoices", api_reports.InvoicesView.as_view(), name="sales-report-invoices"
    ),
    path("sales/reports/aging", api_reports.AgingView.as_view(), name="sales-report-aging"),
    path("sales/reports/sales", api_reports.SalesView.as_view(), name="sales-report-sales"),
    path("sales/reports/export", api_reports.ExportView.as_view(), name="sales-report-export"),
]
