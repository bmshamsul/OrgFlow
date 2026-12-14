from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

MANIFEST = ModuleManifest(
    key="accounts",
    kind="core",
    name="Accounts",
    description="Users, authentication, roles, role assignments, sessions and login history.",
    requires=("organization",),
    consumes={"audit": ()},
    events_published=("accounts.user_deactivated",),
    features=(
        FeatureSpec("auth", "Authentication", configurable=False),
        FeatureSpec("users", "Users", configurable=False),
        FeatureSpec("roles", "Roles", configurable=False),
        FeatureSpec("login-history", "Login history", configurable=False),
    ),
    permissions=(
        PermissionSpec("accounts.user.view", "View users.", category="management"),
        PermissionSpec("accounts.user.create", "Create users.", category="management"),
        PermissionSpec("accounts.user.update", "Update users.", category="management"),
        PermissionSpec(
            "accounts.user.activate", "Activate and deactivate users.", category="management"
        ),
        PermissionSpec(
            "accounts.user.reset_password", "Reset a user's password.", category="management"
        ),
        PermissionSpec(
            "accounts.user.link_employee", "Link a user to an employee.", category="management"
        ),
        PermissionSpec(
            "accounts.user.assign_role", "Assign roles to users.", category="management"
        ),
        PermissionSpec(
            "accounts.session.revoke", "Revoke a user's sessions and tokens.", category="management"
        ),
        PermissionSpec("accounts.role.view", "View roles.", category="management"),
        PermissionSpec("accounts.role.manage", "Create and edit roles.", category="management"),
        PermissionSpec(
            "accounts.admin_role.assign", "Assign the Administrator role.", category="management"
        ),
        PermissionSpec(
            "accounts.role.grant_sensitive", "Grant sensitive permissions.", category="management"
        ),
        PermissionSpec(
            "accounts.sensitive_access.view",
            "List holders of sensitive permissions.",
            category="management",
        ),
    ),
)
