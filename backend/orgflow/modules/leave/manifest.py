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
            "leave.application.apply",
            "Apply for leave and cancel your own applications.",
            label="Apply for leave",
        ),
        PermissionSpec(
            "leave.application.view",
            "See leave applications and the team calendar for the people in reach.",
            label="See leave applications",
        ),
        PermissionSpec(
            "leave.application.view_detail",
            "See the reason and the attached documents (a medical certificate, for example) of "
            "other people's leave. The person, the people asked to approve it and their "
            "managers see them without this.",
            sensitive=True,
            label="See the reason and documents of leave",
        ),
        PermissionSpec(
            "leave.application.manage",
            "Apply for leave on behalf of others and cancel theirs.",
            label="Manage leave for others",
        ),
        PermissionSpec(
            "leave.application.approve",
            "Be named as an approver of leave requests (by person or by access level). "
            "A person's line manager, and everyone above them, decides their requests through "
            "the reporting line without this right. It applies only where an approval "
            "workflow names a person or this access level.",
            label="Approve leave",
        ),
        PermissionSpec(
            "leave.balance.view",
            "See leave balances and their history for the people in reach.",
            label="See leave balances",
        ),
        PermissionSpec(
            "leave.balance.adjust",
            "Add or remove days from a leave balance, with a reason.",
            label="Adjust leave balances",
        ),
        PermissionSpec(
            "leave.type.manage",
            "Create and change leave types and the holiday list.",
            label="Manage leave types and holidays",
        ),
        PermissionSpec(
            "leave.report.view",
            "See leave reports for the people in reach.",
            label="See leave reports",
        ),
    ),
)
