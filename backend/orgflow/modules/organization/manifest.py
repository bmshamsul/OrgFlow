from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

MANIFEST = ModuleManifest(
    key="organization",
    kind="core",
    name="Organization",
    description="Organization profile, departments, branches and hierarchy.",
    consumes={"audit": ()},
    features=(
        FeatureSpec("profile", "Organization profile", configurable=False),
        FeatureSpec("departments", "Departments", configurable=False),
        FeatureSpec("branches", "Branches", configurable=False),
    ),
    permissions=(
        PermissionSpec(
            "organization.profile.view", "View the organization profile.", category="management"
        ),
        PermissionSpec(
            "organization.profile.update", "Update the organization profile.", category="management"
        ),
        PermissionSpec(
            "organization.settings.manage", "Manage organization settings.", category="management"
        ),
        PermissionSpec(
            "organization.department.manage", "Create and edit departments.", category="management"
        ),
        PermissionSpec(
            "organization.branch.manage", "Create and edit branches.", category="management"
        ),
        PermissionSpec(
            "organization.report.view",
            "View the department report: figures of each module for the people in scope.",
        ),
    ),
)
