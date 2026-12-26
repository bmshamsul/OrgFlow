from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

MANIFEST = ModuleManifest(
    key="accounts",
    kind="core",
    name="Accounts",
    description="Users, authentication, roles, role assignments, sessions and login history.",
    requires=("organization",),
    consumes={"audit": ()},
    events_published=("accounts.user_deactivated", "accounts.access_changed"),
    events_consumed=("people.employee_changed",),
    features=(
        FeatureSpec("auth", "Authentication", configurable=False),
        FeatureSpec("users", "Users", configurable=False),
        FeatureSpec("roles", "Roles", configurable=False),
        FeatureSpec("login-history", "Login history", configurable=False),
    ),
    permissions=(
        PermissionSpec(
            "accounts.user.view",
            "See the list of sign-in accounts and their status.",
            category="management",
            label="See sign-in accounts",
        ),
        PermissionSpec(
            "accounts.user.create",
            "Give a person a sign-in account.",
            category="management",
            label="Create sign-in accounts",
        ),
        PermissionSpec(
            "accounts.user.update",
            "Change an account's display name and other details.",
            category="management",
            label="Edit sign-in accounts",
        ),
        PermissionSpec(
            "accounts.user.activate",
            "Deactivate an account so the person can no longer sign in, or activate it again.",
            category="management",
            label="Switch accounts on or off",
        ),
        PermissionSpec(
            "accounts.user.reset_password",
            "Set a new temporary password for someone who cannot sign in.",
            category="management",
            label="Reset passwords",
        ),
        PermissionSpec(
            "accounts.user.link_employee",
            "Connect a sign-in account to an employee record.",
            category="management",
            label="Link accounts to employees",
        ),
        PermissionSpec(
            "accounts.user.assign_role",
            "Give a person an access level or take it away.",
            category="management",
            label="Give and remove access levels",
        ),
        PermissionSpec(
            "accounts.session.revoke",
            "End all of a person's sessions on web and phone.",
            category="management",
            label="Sign people out everywhere",
        ),
        PermissionSpec(
            "accounts.role.view",
            "See access levels and the rights each one holds.",
            category="management",
            label="See access levels",
        ),
        PermissionSpec(
            "accounts.role.manage",
            "Create, change and deactivate access levels.",
            category="management",
            label="Create and edit access levels",
        ),
        PermissionSpec(
            "accounts.admin_role.assign",
            "Give or take away the Administrator level, or act on an Administrator's account.",
            category="management",
            label="Give the Administrator level",
        ),
        PermissionSpec(
            "accounts.role.grant_sensitive",
            "Put sensitive rights into an access level. Only an Owner holds this.",
            category="management",
            label="Give sensitive rights",
        ),
        PermissionSpec(
            "accounts.sensitive_access.view",
            "See the list of people who hold sensitive rights, such as pay or private HR data.",
            category="management",
            label="See who holds sensitive rights",
        ),
    ),
)
