from orgflow.modules.modules.interface import ModuleManifest, PermissionSpec

MANIFEST = ModuleManifest(
    key="approvals",
    kind="platform",
    name="Approvals",
    description="Approval workflow runtime for subject types registered by consuming modules.",
    consumes={"notifications": (), "audit": ()},
    events_consumed=(
        "accounts.user_deactivated",
        "accounts.access_changed",
        "people.employee_changed",
        "leave.application_approved",
    ),
    permissions=(
        PermissionSpec(
            "approvals.workflow.manage",
            "Configure approval workflows (levels and approvers).",
            category="management",
            label="Set up approval workflows",
        ),
    ),
)
