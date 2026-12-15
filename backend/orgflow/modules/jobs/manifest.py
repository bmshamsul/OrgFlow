"""Background jobs platform service: an in-house PostgreSQL table queue (background-jobs.md,
section 5, fallback 1). No screens of its own except the failed-jobs list for administrators."""

from orgflow.modules.modules.interface import ModuleManifest, PermissionSpec

MANIFEST = ModuleManifest(
    key="jobs",
    kind="platform",
    name="Jobs",
    description="Background execution; task execution is gated by the owning module.",
    consumes={"audit": ()},
    permissions=(
        PermissionSpec("jobs.failed.view", "View failed background jobs.", category="management"),
        PermissionSpec("jobs.failed.retry", "Retry failed background jobs.", category="management"),
    ),
)
