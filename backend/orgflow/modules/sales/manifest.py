from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest

# Metadata only: the module is built in Phase 6 (product-roadmap.md). Permissions are added
# with the module, so registering it now grants and exposes nothing.
MANIFEST = ModuleManifest(
    key="sales",
    kind="optional",
    name="Sales",
    description="Quotations, invoices and customer and vendor records.",
    requires=("people",),
    optional=(),
    consumes={"files": (), "jobs": ()},
    features=(
        FeatureSpec("quotations", "Quotations"),
        FeatureSpec("invoices", "Invoices"),
        FeatureSpec("parties", "Customers and vendors"),
    ),
    available=False,
)
