from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest

# Metadata only: the module is built in Phase 4 (product-roadmap.md). Permissions are added
# with the module, so registering it now grants and exposes nothing.
MANIFEST = ModuleManifest(
    key="projects",
    kind="optional",
    name="Projects",
    description="Projects built on tasks.",
    requires=("tasks",),
    optional=(),
    consumes={"files": ()},
    features=(
        FeatureSpec("projects", "Projects"),
        FeatureSpec("reports", "Reports"),
    ),
    available=False,
)
