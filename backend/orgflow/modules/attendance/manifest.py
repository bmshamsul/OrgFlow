from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest

# Metadata only: the module is built in Phase 2 (product-roadmap.md). Permissions are added
# with the module, so registering it now grants and exposes nothing.
MANIFEST = ModuleManifest(
    key="attendance",
    kind="optional",
    name="Attendance",
    description="Check-in, corrections, shifts and attendance reports.",
    requires=("people",),
    optional=("leave", "hr"),
    consumes={"approvals": (), "notifications": ()},
    features=(
        FeatureSpec("checkin", "Check-in"),
        FeatureSpec("corrections", "Corrections"),
        FeatureSpec("shifts", "Shifts"),
        FeatureSpec("reports", "Reports"),
    ),
    available=False,
)
