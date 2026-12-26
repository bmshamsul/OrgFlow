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
    events_consumed=("people.employee_changed", "accounts.user_deactivated"),
    features=(
        FeatureSpec("profiles", "Employee profiles"),
        FeatureSpec("documents", "Employee documents"),
        FeatureSpec("history", "Employment history"),
        FeatureSpec("onboarding", "Onboarding"),
        FeatureSpec("exits", "Exits and offboarding"),
    ),
    permissions=(
        PermissionSpec(
            "hr.profile.view",
            "See the HR profile fields of the people in reach.",
            label="See HR profiles",
        ),
        PermissionSpec(
            "hr.profile.update",
            "Change the HR profile fields of the people in reach.",
            label="Edit HR profiles",
        ),
        PermissionSpec(
            "hr.private.view",
            "View private HR profile fields (for example date of birth and national ID).",
            sensitive=True,
            label="See private HR details",
        ),
        PermissionSpec(
            "hr.private.update",
            "Change private HR profile fields.",
            sensitive=True,
            label="Edit private HR details",
        ),
        PermissionSpec(
            "hr.field.manage",
            "Configure HR fields, sections, document types and onboarding templates, including"
            " which of them are private.",
            sensitive=True,
            label="Set up HR fields",
        ),
        PermissionSpec(
            "hr.document.view",
            "See employee documents (not the private types).",
            label="See employee documents",
        ),
        PermissionSpec(
            "hr.document.manage",
            "Add, change and remove employee documents.",
            sensitive=True,
            label="Manage employee documents",
        ),
        PermissionSpec(
            "hr.document_private.view",
            "View and manage employee documents of private types (contracts, ID copies).",
            sensitive=True,
            label="See private employee documents",
        ),
        PermissionSpec(
            "hr.equipment.view",
            "View the equipment issued to employees (laptops, phones, cards).",
            label="See issued equipment",
        ),
        PermissionSpec(
            "hr.equipment.manage",
            "Record equipment issued to employees and its return.",
            label="Manage issued equipment",
        ),
        PermissionSpec(
            "hr.note.manage",
            "Read and add notes about the people in reach (managers above them can without this).",
            sensitive=True,
            label="Read and add employee notes",
        ),
        PermissionSpec(
            "hr.history.view",
            "See an employee's job history: joining, transfers, promotions.",
            label="See employment history",
        ),
        PermissionSpec(
            "hr.history.manage",
            "Add notes and confirmations to an employee's job history.",
            label="Add to employment history",
        ),
        PermissionSpec(
            "hr.onboarding.view",
            "See onboarding checklists and their tasks.",
            label="See onboarding checklists",
        ),
        PermissionSpec(
            "hr.onboarding.manage",
            "Start onboarding checklists and complete or change their tasks.",
            label="Manage onboarding",
        ),
        PermissionSpec(
            "hr.exit.manage",
            "Start and change the exit of the people in reach: exit type, dates and offboarding. "
            "The private reason and interview notes also need the right to see private HR details.",
            label="Manage exits and offboarding",
        ),
    ),
)
