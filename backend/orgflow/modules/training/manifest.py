from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

# Training (PO decision, training module): a catalogue of courses with scheduled sessions; HR
# enrols people (or a department) and records attendance and completion; employees may ask for a
# training, which goes through the approval engine; a completion issues a certificate record that
# can expire. Calendar is used when it is on (a session is kept on the calendars of the enrolled)
# and HR is never touched: People and HR can read a person's history through
# ``training.interface``.
MANIFEST = ModuleManifest(
    key="training",
    kind="optional",
    name="Training",
    description="Course catalogue, sessions, enrolment, attendance, completion, certificates "
    "with expiry, training requests and a training report.",
    requires=("people",),
    optional=("calendar",),
    consumes={
        "approvals": ("training.request",),
        "files": ("training.certificate",),
        "notifications": (),
        "audit": (),
        "jobs": (),
    },
    features=(
        FeatureSpec("catalogue", "Courses, sessions, enrolment and completion"),
        FeatureSpec("requests", "Training requests"),
        FeatureSpec("certificates", "Certificates and their expiry"),
    ),
    permissions=(
        PermissionSpec(
            "training.catalogue.manage",
            "Create and change courses and their sessions, and cancel or complete a session.",
            label="Manage the training catalogue",
        ),
        PermissionSpec(
            "training.enrolment.manage",
            "Enrol people or a department in sessions, record attendance and completion, attach "
            "certificate files and read the training records of the people in reach.",
            label="Manage enrolment and completion",
        ),
        PermissionSpec(
            "training.report.view",
            "Read the training report (hours, completion rate, expiring certificates) for the "
            "people in reach.",
            label="See the training report",
        ),
    ),
)
