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
            "sales.party.view", "View customers and vendors, their contacts and history."
        ),
        PermissionSpec(
            "sales.party.manage",
            "Add and change customers, vendors, contacts, notes and documents.",
        ),
        PermissionSpec("sales.item.manage", "Manage the catalogue of products and services."),
        PermissionSpec("sales.tax.manage", "Manage the tax rates used on quotations and invoices."),
        PermissionSpec("sales.quotation.view", "View the quotations of people in scope."),
        PermissionSpec(
            "sales.quotation.manage",
            "Make, change, send and convert quotations of people in scope.",
        ),
        PermissionSpec("sales.invoice.view", "View the invoices of people in scope."),
        PermissionSpec(
            "sales.invoice.manage", "Make and change draft invoices of people in scope."
        ),
        PermissionSpec(
            "sales.invoice.issue", "Issue draft invoices in scope (this gives them their number)."
        ),
        PermissionSpec(
            "sales.invoice.void", "Void issued invoices in scope that have no payments."
        ),
        PermissionSpec(
            "sales.payment.record", "Record payments on invoices in scope and reverse them."
        ),
        PermissionSpec(
            "sales.report.view", "View quotation and invoice reports for people in scope."
        ),
        PermissionSpec(
            "sales.settings.manage",
            "Set the number formats, default terms and the company details printed on documents.",
        ),
    ),
)
