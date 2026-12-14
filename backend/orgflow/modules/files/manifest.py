from orgflow.modules.modules.interface import ModuleManifest

MANIFEST = ModuleManifest(
    key="files",
    kind="platform",
    name="Files",
    description="File storage for consuming modules through registered purposes; no screens.",
    consumes={"audit": ()},
)
