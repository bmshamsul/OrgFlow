from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest

# Metadata only: the module is built in Phase 4 (product-roadmap.md). Permissions are added
# with the module, so registering it now grants and exposes nothing.
MANIFEST = ModuleManifest(
    key="forms",
    kind="optional",
    name="Forms",
    description="Configurable forms and submissions.",
    requires=("people",),
    optional=(),
    consumes={"approvals": (), "files": ()},
    features=(
        FeatureSpec("forms", "Forms"),
        FeatureSpec("submissions", "Submissions"),
    ),
    available=False,
)
