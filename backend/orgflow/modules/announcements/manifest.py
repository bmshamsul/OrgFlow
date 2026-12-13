from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest

# Metadata only: the module is built in Phase 7 (product-roadmap.md). Permissions are added
# with the module, so registering it now grants and exposes nothing.
MANIFEST = ModuleManifest(
    key="announcements",
    kind="optional",
    name="Announcements",
    description="Organization announcements.",
    requires=("people",),
    optional=(),
    consumes={"notifications": (), "files": ()},
    features=(FeatureSpec("announcements", "Announcements"),),
    available=False,
)
