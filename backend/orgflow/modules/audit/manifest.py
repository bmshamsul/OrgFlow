from orgflow.modules.modules.interface import ModuleManifest, PermissionSpec

MANIFEST = ModuleManifest(
    key="audit",
    kind="platform",
    name="Audit",
    description="Append-only recording of important actions and login history.",
    permissions=(
        PermissionSpec(
            "audit.log.view",
            "Read the record of who changed what and when.",
            category="management",
            label="See the audit log",
        ),
        PermissionSpec(
            "audit.login_history.view",
            "Read when people signed in, from where, and failed attempts.",
            category="management",
            label="See sign-in history",
        ),
    ),
)
