from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

# Human resources records (P2-B): configurable profile fields, employee documents, employment
# history and onboarding checklists. Private HR data (``hr.private.*``, private document types) is
# sensitive and never part of the Administrator baseline (authorization-model.md 6a).
MANIFEST = ModuleManifest(
    key="hr",
    kind="optional",
    name="Human resources",
    description="Employee profiles, documents, employment history and onboarding.",
    requires=("people",),
    optional=(),
    consumes={
        "files": (
            "hr.document",
            "hr.request_document",
            "hr.field_file",
            "hr.onboarding_evidence",
        ),
        "notifications": (),
        "audit": (),
        "jobs": (),
    },
    events_consumed=("people.employee_changed",),
    features=(
        FeatureSpec("profiles", "Employee profiles"),
        FeatureSpec("documents", "Employee documents"),
        FeatureSpec("history", "Employment history"),
        FeatureSpec("onboarding", "Onboarding"),
    ),
    permissions=(
        PermissionSpec("hr.profile.view", "View HR profile fields of employees in scope."),
        PermissionSpec("hr.profile.update", "Change HR profile fields of employees in scope."),
        PermissionSpec(
            "hr.private.view",
            "View private HR profile fields (for example date of birth and national ID).",
            sensitive=True,
        ),
        PermissionSpec("hr.private.update", "Change private HR profile fields.", sensitive=True),
        PermissionSpec(
            "hr.field.manage",
            "Configure HR fields, sections, document types and onboarding templates, including"
            " which of them are private.",
            sensitive=True,
        ),
        PermissionSpec("hr.document.view", "View employee documents (not the private types)."),
        PermissionSpec("hr.document.manage", "Add, change and remove employee documents."),
        PermissionSpec(
            "hr.document_private.view",
            "View and manage employee documents of private types (contracts, ID copies).",
            sensitive=True,
        ),
        PermissionSpec(
            "hr.equipment.view", "View the equipment issued to employees (laptops, phones, cards)."
        ),
        PermissionSpec(
            "hr.equipment.manage", "Record equipment issued to employees and its return."
        ),
        PermissionSpec(
            "hr.note.manage",
            "Read and add notes about employees in scope (the people above an employee in the"
            " reporting line can do so without it).",
        ),
        PermissionSpec("hr.history.view", "View employment history."),
        PermissionSpec("hr.history.manage", "Add notes and confirmations to employment history."),
        PermissionSpec("hr.onboarding.view", "View onboarding checklists."),
        PermissionSpec("hr.onboarding.manage", "Start and manage onboarding checklists."),
    ),
)
