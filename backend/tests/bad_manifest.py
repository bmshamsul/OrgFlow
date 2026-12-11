from orgflow.modules.modules.interface import ModuleManifest

# Invalid: requires a platform service and an unknown module.
MANIFEST = ModuleManifest(
    key="broken",
    kind="optional",
    name="Broken",
    description="Invalid test manifest.",
    requires=("audit", "missing"),
)
