from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest

# Metadata only: the module is built in Phase 4 (product-roadmap.md). Permissions are added
# with the module, so registering it now grants and exposes nothing.
MANIFEST = ModuleManifest(
    key="requisitions",
    kind="optional",
    name="Requisitions",
    description="Requisition types and requests on the approval engine.",
    requires=("people",),
    optional=(),
    consumes={"approvals": (), "files": (), "notifications": ()},
    features=(
        FeatureSpec("types", "Requisition types"),
        FeatureSpec("requests", "Requests"),
        FeatureSpec("reports", "Reports"),
    ),
    available=False,
)
