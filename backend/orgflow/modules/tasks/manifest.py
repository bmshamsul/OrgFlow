from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest

# Metadata only: the module is built in Phase 4 (product-roadmap.md). Permissions are added
# with the module, so registering it now grants and exposes nothing.
MANIFEST = ModuleManifest(
    key="tasks",
    kind="optional",
    name="Tasks",
    description="Tasks and personal task lists.",
    requires=("people",),
    optional=(),
    consumes={"files": (), "notifications": ()},
    features=(
        FeatureSpec("tasks", "Tasks"),
        FeatureSpec("personal-lists", "Personal lists"),
    ),
    available=False,
)
