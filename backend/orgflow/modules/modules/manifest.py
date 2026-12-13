from orgflow.modules.modules.types import ModuleManifest, PermissionSpec

MANIFEST = ModuleManifest(
    key="modules",
    kind="platform",
    name="Modules",
    description="Module registry, module and feature state, and the enforcement gates.",
    consumes={"audit": ()},
    permissions=(
        PermissionSpec(
            "modules.config.manage",
            "Configure enabled modules and features.",
            category="management",
        ),
    ),
)
