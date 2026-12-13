from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest

# Metadata only: the module is built in Phase 7 (product-roadmap.md). Permissions are added
# with the module, so registering it now grants and exposes nothing.
MANIFEST = ModuleManifest(
    key="messaging",
    kind="optional",
    name="Messaging",
    description="One-to-one and group messages.",
    requires=("people",),
    optional=(),
    consumes={"notifications": (), "files": ()},
    features=(
        FeatureSpec("direct", "Direct messages"),
        FeatureSpec("groups", "Group messages"),
    ),
    available=False,
)
