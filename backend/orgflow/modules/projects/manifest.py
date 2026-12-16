from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

# Projects (Phase 4, PRJ-01..06, RPT-07) are built on Tasks: a project task is a task whose context
# is the project. Tasks does not know about Projects (module-architecture.md).
MANIFEST = ModuleManifest(
    key="projects",
    kind="optional",
    name="Projects",
    description="Projects with members, milestones, a board and progress, built on tasks.",
    requires=("tasks",),
    optional=(),
    consumes={"notifications": (), "audit": ()},
    features=(
        FeatureSpec("projects", "Projects"),
        FeatureSpec("reports", "Reports"),
    ),
    permissions=(
        PermissionSpec("projects.project.create", "Create projects."),
        PermissionSpec(
            "projects.project.view", "View projects owned by employees in scope (non-members)."
        ),
        PermissionSpec(
            "projects.project.manage",
            "Change projects owned by employees in scope, their members and their tasks.",
        ),
        PermissionSpec("projects.report.view", "View project reports."),
    ),
)
