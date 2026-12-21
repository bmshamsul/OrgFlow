from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

# Requisitions (Phase 4, REQ-01..04, RPT-06): configurable request types, requests on the approval
# engine, fulfilment and a report. None of the permissions is in the Administrator baseline.
MANIFEST = ModuleManifest(
    key="requisitions",
    kind="optional",
    name="Requisitions",
    description="Requisition types, requests approved by the approval engine, fulfilment, reports.",
    requires=("people",),
    optional=(),
    consumes={
        "approvals": ("requisitions.request",),
        "files": ("requisitions.attachment",),
        "notifications": (),
        "audit": (),
        "printing": ("requisitions.requisition_pdf",),
    },
    features=(
        FeatureSpec("types", "Requisition types"),
        FeatureSpec("requests", "Requests"),
        FeatureSpec("reports", "Reports"),
    ),
    permissions=(
        PermissionSpec("requisitions.type.manage", "Manage requisition types and their fields."),
        PermissionSpec(
            "requisitions.request.create",
            "Make requisitions for yourself, attach files and withdraw them.",
        ),
        PermissionSpec("requisitions.request.view", "View the requisitions of employees in scope."),
        PermissionSpec(
            "requisitions.request.fulfil",
            "Mark approved requisitions of employees in scope as fulfilled.",
        ),
        PermissionSpec(
            "requisitions.request.approve",
            "Be named as an approver of requisitions (by person or by access level).",
        ),
        PermissionSpec("requisitions.report.view", "View requisition reports."),
    ),
)
