from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest

# Metadata only: the module is built in Phase 2 (product-roadmap.md). Permissions are added
# with the module, so registering it now grants and exposes nothing.
MANIFEST = ModuleManifest(
    key="hr",
    kind="optional",
    name="Human resources",
    description="Employee profiles, documents, employment history and onboarding.",
    requires=("people",),
    optional=(),
    consumes={"files": (), "audit": ()},
    features=(
        FeatureSpec("profiles", "Employee profiles"),
        FeatureSpec("documents", "Employee documents"),
        FeatureSpec("history", "Employment history"),
        FeatureSpec("onboarding", "Onboarding"),
    ),
    available=False,
)
