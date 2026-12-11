from orgflow.modules.modules.interface import ModuleManifest

MANIFEST = ModuleManifest(
    key="approvals",
    kind="platform",
    name="Approvals",
    description="Approval workflow runtime for subject types registered by consuming modules.",
    consumes={"notifications": ()},
)
