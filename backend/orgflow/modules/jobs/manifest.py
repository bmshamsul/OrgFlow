from orgflow.modules.modules.interface import ModuleManifest, PermissionSpec

MANIFEST = ModuleManifest(
    key="jobs",
    kind="platform",
    name="Jobs",
    description="Background execution; task execution is gated by the owning module (Phase 2).",
    permissions=(
        PermissionSpec("jobs.failed.view", "View failed background jobs.", category="management"),
    ),
)
