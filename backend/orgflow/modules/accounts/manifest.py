from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

MANIFEST = ModuleManifest(
    key="accounts",
    kind="core",
    name="Accounts",
    description="Users, authentication, roles, role assignments, sessions and login history.",
    requires=("organization",),
    consumes={"audit": ()},
    features=(
        FeatureSpec("auth", "Authentication", configurable=False),
        FeatureSpec("users", "Users", configurable=False),
        FeatureSpec("roles", "Roles", configurable=False),
        FeatureSpec("login-history", "Login history", configurable=False),
    ),
    permissions=(
        PermissionSpec("accounts.user.view", "View users."),
        PermissionSpec("accounts.user.create", "Create users."),
        PermissionSpec("accounts.user.update", "Update users."),
        PermissionSpec("accounts.user.activate", "Activate and deactivate users."),
        PermissionSpec("accounts.user.reset_password", "Reset a user's password."),
        PermissionSpec("accounts.user.link_employee", "Link a user to an employee."),
        PermissionSpec("accounts.user.assign_role", "Assign roles to users."),
        PermissionSpec("accounts.session.revoke", "Revoke a user's sessions and tokens."),
        PermissionSpec("accounts.role.view", "View roles."),
        PermissionSpec("accounts.role.manage", "Create and edit roles."),
        PermissionSpec("accounts.admin_role.assign", "Assign the Administrator role."),
        PermissionSpec("accounts.role.grant_sensitive", "Grant sensitive permissions."),
        PermissionSpec("accounts.sensitive_access.view", "List holders of sensitive permissions."),
    ),
)
