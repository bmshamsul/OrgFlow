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
        PermissionSpec(
            "projects.project.create",
            "Start new projects and become their owner.",
            label="Create projects",
        ),
        PermissionSpec(
            "projects.project.view",
            "See projects owned by the people in reach, even if you are not a member.",
            label="See projects",
        ),
        PermissionSpec(
            "projects.project.manage",
            "Change projects owned by the people in reach, their members and their tasks.",
            label="Manage projects",
        ),
        PermissionSpec(
            "projects.report.view",
            "See project reports for the people in reach.",
            label="See project reports",
        ),
    ),
)
