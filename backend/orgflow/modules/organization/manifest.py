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
            "organization.profile.view",
            "See the company name, address and basic details.",
            category="management",
            label="See the company profile",
        ),
        PermissionSpec(
            "organization.profile.update",
            "Change the company name, address and basic details.",
            category="management",
            label="Edit the company profile",
        ),
        PermissionSpec(
            "organization.settings.manage",
            "Change company-wide settings such as time zone, currency, language and working week.",
            category="management",
            label="Manage company settings",
        ),
        PermissionSpec(
            "organization.department.manage",
            "Create, rename, move and deactivate departments and set their heads.",
            category="management",
            label="Manage departments",
        ),
        PermissionSpec(
            "organization.branch.manage",
            "Create, rename and deactivate branches (offices) and set their heads.",
            category="management",
            label="Manage branches",
        ),
        PermissionSpec(
            "organization.report.view",
            "View the department report: figures of each module for the people in scope.",
            label="See department reports",
        ),
    ),
)
