from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

MANIFEST = ModuleManifest(
    key="leave",
    kind="optional",
    name="Leave",
    description="Leave types, holidays, balances, applications, approval and reports.",
    requires=("people",),
    optional=("attendance", "calendar"),
    consumes={
        "approvals": ("leave.application",),
        "notifications": (),
        "files": ("leave.attachment",),
        "audit": (),
        "printing": ("leave.application_pdf",),
    },
    events_published=("leave.application_approved",),
    features=(
        FeatureSpec("types", "Leave types"),
        FeatureSpec("applications", "Applications"),
        FeatureSpec("balances", "Balances"),
        FeatureSpec("reports", "Reports"),
    ),
    permissions=(
        PermissionSpec(
            "leave.application.apply", "Apply for leave and cancel your own applications."
        ),
        PermissionSpec("leave.application.view", "View leave applications and the team calendar."),
        PermissionSpec(
            "leave.application.manage", "Apply for leave on behalf of others and cancel theirs."
        ),
        PermissionSpec(
            "leave.application.approve",
            "Be named as an approver of leave requests (by person or by access level).",
        ),
        PermissionSpec("leave.balance.view", "View leave balances and their history."),
        PermissionSpec("leave.balance.adjust", "Adjust leave balances."),
        PermissionSpec("leave.type.manage", "Manage leave types and holidays."),
        PermissionSpec("leave.report.view", "View leave reports."),
    ),
)
