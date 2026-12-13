from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest

# Metadata only: the module is built in Phase 5 (product-roadmap.md). Permissions are added
# with the module, so registering it now grants and exposes nothing.
MANIFEST = ModuleManifest(
    key="finance",
    kind="optional",
    name="Finance",
    description="Expenses, budgets, advances and reimbursements.",
    requires=("people",),
    optional=("payroll",),
    consumes={"approvals": (), "files": (), "notifications": ()},
    features=(
        FeatureSpec("expenses", "Expenses"),
        FeatureSpec("budgets", "Budgets"),
        FeatureSpec("advances", "Advances"),
        FeatureSpec("reimbursements", "Reimbursements"),
    ),
    available=False,
)
