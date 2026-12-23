from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

# Sales (Phase 6, SAL-01..14, RPT-08, RPT-09): customers and vendors, a small catalogue of items
# and tax rates, quotations, invoices with payments, PDFs and reports. None of the permissions is
# sensitive and none is in the Administrator baseline (the Administrator is not a data viewer).
# Sales never depends on Finance or Payroll and they never depend on it.
MANIFEST = ModuleManifest(
    key="sales",
    kind="optional",
    name="Sales",
    description="Quotations, invoices, customers and vendors, items, taxes and reports.",
    requires=("people",),
    optional=(),
    consumes={
        "files": ("sales.party_document", "sales.quotation_document", "sales.invoice_document"),
        "printing": ("sales.quotation", "sales.invoice"),
        "jobs": (),
        "notifications": (),
        "audit": (),
    },
    features=(
        FeatureSpec("parties", "Customers and vendors"),
        FeatureSpec("quotations", "Quotations", requires_features=("sales.parties",)),
        FeatureSpec("invoices", "Invoices", requires_features=("sales.parties",)),
        FeatureSpec("reports", "Reports"),
    ),
    permissions=(
        PermissionSpec(
            "sales.party.view",
            "View customers and vendors, their contacts and history.",
            label="See customers and vendors",
        ),
        PermissionSpec(
            "sales.party.manage",
            "Add and change customers, vendors, contacts, notes and documents.",
            label="Manage customers and vendors",
        ),
        PermissionSpec(
            "sales.item.manage",
            "Manage the catalogue of products and services.",
            label="Manage products and services",
        ),
        PermissionSpec(
            "sales.tax.manage",
            "Manage the tax rates used on quotations and invoices.",
            label="Manage tax rates",
        ),
        PermissionSpec(
            "sales.quotation.view",
            "See the quotations of the people in reach.",
            label="See quotations",
        ),
        PermissionSpec(
            "sales.quotation.manage",
            "Make, change, send and convert quotations of the people in reach.",
            label="Manage quotations",
        ),
        PermissionSpec(
            "sales.invoice.view", "See the invoices of the people in reach.", label="See invoices"
        ),
        PermissionSpec(
            "sales.invoice.manage",
            "Make and change draft invoices of the people in reach.",
            label="Manage draft invoices",
        ),
        PermissionSpec(
            "sales.invoice.issue",
            "Issue draft invoices in reach. Issuing gives the invoice its number.",
            label="Issue invoices",
        ),
        PermissionSpec(
            "sales.invoice.void",
            "Void issued invoices in reach that have no payments.",
            label="Void invoices",
        ),
        PermissionSpec(
            "sales.payment.record",
            "Record payments on invoices in reach and reverse them.",
            label="Record payments",
        ),
        PermissionSpec(
            "sales.report.view",
            "See quotation and invoice reports for the people in reach.",
            label="See sales reports",
        ),
        PermissionSpec(
            "sales.settings.manage",
            "Set the number formats, default terms and the company details printed on documents.",
            label="Manage sales settings",
        ),
    ),
)
