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
        PermissionSpec(
            "jobs.failed.view",
            "See background tasks (such as reminders and reports) that failed.",
            category="management",
            label="See failed background jobs",
        ),
        PermissionSpec(
            "jobs.failed.retry",
            "Run a failed background task again.",
            category="management",
            label="Retry failed background jobs",
        ),
    ),
)
