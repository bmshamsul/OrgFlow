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
        PermissionSpec(
            "requisitions.type.manage",
            "Create requisition types and set their fields.",
            label="Manage requisition types",
        ),
        PermissionSpec(
            "requisitions.request.create",
            "Make requisitions for yourself, attach files and withdraw them.",
            label="Make requisitions",
        ),
        PermissionSpec(
            "requisitions.request.view",
            "See the requisitions of the people in reach.",
            label="See requisitions",
        ),
        PermissionSpec(
            "requisitions.request.fulfil",
            "Mark approved requisitions of the people in reach as fulfilled.",
            label="Fulfil requisitions",
        ),
        PermissionSpec(
            "requisitions.request.approve",
            "Be named as an approver of requisitions (by person or by access level). "
            "A person's line manager, and everyone above them, decides their requests through "
            "the reporting line without this right. It applies only where an approval "
            "workflow names a person or this access level.",
            label="Approve requisitions",
        ),
        PermissionSpec(
            "requisitions.report.view",
            "See requisition reports for the people in reach.",
            label="See requisition reports",
        ),
    ),
)
