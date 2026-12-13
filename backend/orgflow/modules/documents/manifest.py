from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest

# Metadata only: the module is built in Phase 7 (product-roadmap.md). Permissions are added
# with the module, so registering it now grants and exposes nothing.
MANIFEST = ModuleManifest(
    key="documents",
    kind="optional",
    name="Documents",
    description="Shared folders and documents.",
    requires=("people",),
    optional=(),
    consumes={"files": ()},
    features=(
        FeatureSpec("folders", "Folders"),
        FeatureSpec("sharing", "Sharing"),
    ),
    available=False,
)
