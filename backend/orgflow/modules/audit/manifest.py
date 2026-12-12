from orgflow.modules.modules.interface import ModuleManifest, PermissionSpec

MANIFEST = ModuleManifest(
    key="audit",
    kind="platform",
    name="Audit",
    description="Append-only recording of important actions and login history.",
    permissions=(
        PermissionSpec("audit.log.view", "View the audit log.", category="management"),
        PermissionSpec("audit.login_history.view", "View login history.", category="management"),
    ),
)
