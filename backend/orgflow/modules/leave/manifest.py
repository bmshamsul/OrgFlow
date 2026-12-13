from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest

# Metadata only: the module is built in Phase 2 (product-roadmap.md). Permissions are added
# with the module, so registering it now grants and exposes nothing.
MANIFEST = ModuleManifest(
    key="leave",
    kind="optional",
    name="Leave",
    description="Leave types, applications, balances and reports.",
    requires=("people",),
    optional=("attendance",),
    consumes={"approvals": (), "notifications": (), "files": ()},
    features=(
        FeatureSpec("types", "Leave types"),
        FeatureSpec("applications", "Applications"),
        FeatureSpec("balances", "Balances"),
        FeatureSpec("reports", "Reports"),
    ),
    available=False,
)
