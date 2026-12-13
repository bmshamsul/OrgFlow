from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest

# Metadata only: the module is built in Phase 7 (product-roadmap.md). Permissions are added
# with the module, so registering it now grants and exposes nothing.
MANIFEST = ModuleManifest(
    key="calendar",
    kind="optional",
    name="Calendar",
    description="Events and invitations.",
    requires=("people",),
    optional=("tasks", "leave"),
    consumes={"notifications": ()},
    features=(
        FeatureSpec("events", "Events"),
        FeatureSpec("invitations", "Invitations"),
    ),
    available=False,
)
