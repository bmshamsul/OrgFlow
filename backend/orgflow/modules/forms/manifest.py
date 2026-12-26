from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

# Forms (Phase 4, FRM-01..07): configurable forms, submissions, optional approval.
MANIFEST = ModuleManifest(
    key="forms",
    kind="optional",
    name="Forms",
    description="Configurable forms, submissions with optional approval, and CSV export.",
    requires=("people",),
    optional=(),
    consumes={
        "approvals": ("forms.submission",),
        "files": ("forms.attachment",),
        "notifications": (),
        "audit": (),
    },
    features=(
        FeatureSpec("forms", "Forms"),
        FeatureSpec("submissions", "Submissions"),
    ),
    permissions=(
        PermissionSpec("forms.form.manage", "Create and change forms.", label="Manage forms"),
        PermissionSpec(
            "forms.submission.create",
            "Fill in the forms that are open to you and see your answers.",
            label="Fill in forms",
        ),
        PermissionSpec(
            "forms.submission.view",
            "View and export the submissions of the people in reach.",
            label="See form submissions",
        ),
        PermissionSpec(
            "forms.submission.approve",
            "Be named as an approver of form submissions (by person or by access level). "
            "A person's line manager, and everyone above them, decides their requests through "
            "the reporting line without this right. It applies only where an approval "
            "workflow names a person or this access level.",
            label="Approve form submissions",
        ),
    ),
)
