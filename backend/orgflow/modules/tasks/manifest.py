from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

# Tasks (Phase 4, TSK-01..08, NTF-04). Tasks never depend on Projects: a project (or any other
# module) attaches tasks to its records through ``tasks.interface`` with a context type and id.
MANIFEST = ModuleManifest(
    key="tasks",
    kind="optional",
    name="Tasks",
    description="Tasks, checklists, comments, personal lists and reminders.",
    requires=("people",),
    optional=(),
    consumes={
        "files": ("tasks.attachment",),
        "notifications": (),
        "audit": (),
        "jobs": (),
    },
    features=(
        FeatureSpec("tasks", "Tasks"),
        FeatureSpec("personal-lists", "Personal lists"),
        FeatureSpec("reports", "Reports"),
    ),
    permissions=(
        PermissionSpec("tasks.task.create", "Create tasks for yourself and keep personal lists."),
        PermissionSpec("tasks.task.assign", "Give tasks to employees in scope."),
        PermissionSpec("tasks.task.view", "View the tasks of employees in scope."),
        PermissionSpec(
            "tasks.task.manage",
            "Change and delete tasks of employees in scope (not only your own).",
        ),
        PermissionSpec("tasks.report.view", "View task reports."),
    ),
)
