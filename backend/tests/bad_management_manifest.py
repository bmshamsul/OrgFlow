from orgflow.modules.modules.interface import ModuleManifest, PermissionSpec

MANIFEST = ModuleManifest(
    key="rogue",
    kind="optional",
    name="Rogue",
    description="Invalid test manifest.",
    requires=("people",),
    permissions=(PermissionSpec("rogue.thing.manage", "Not reviewed.", category="management"),),
)
