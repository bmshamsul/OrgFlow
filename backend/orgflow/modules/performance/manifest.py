from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

# Performance reviews (PO decision, performance module): HR runs review cycles; every included
# employee writes a self review, the line manager (and optionally the manager's manager) reviews,
# HR releases the result and the employee acknowledges it. A salary increment is only ever
# *proposed* here: it goes through Payroll's own second-person approval. Payroll is used when it
# is on and never required.
MANIFEST = ModuleManifest(
    key="performance",
    kind="optional",
    name="Performance reviews",
    description="Review cycles with self, manager and sign-off steps, released results, "
    "acknowledgement and salary increment proposals.",
    requires=("people",),
    optional=("payroll",),
    consumes={
        "notifications": (),
        "audit": (),
        "jobs": (),
    },
    features=(
        FeatureSpec("cycles", "Review cycles and reviews"),
        FeatureSpec("increments", "Increment proposals"),
    ),
    permissions=(
        PermissionSpec(
            "performance.cycle.manage",
            "Create, open and close review cycles, release results and choose reviewers.",
            label="Manage review cycles",
        ),
        PermissionSpec(
            "performance.review.view_all",
            "Read the submitted reviews of the people in reach, whatever step they are at.",
            sensitive=True,
            label="See all reviews",
        ),
        PermissionSpec(
            "performance.review.conduct",
            "Be chosen by HR as the reviewer of someone who has no line manager; line managers "
            "review their reports without it.",
            label="Review other people",
        ),
        PermissionSpec(
            "performance.increment.propose",
            "Propose a salary increment from a finished review; a second person approves it in "
            "Payroll.",
            label="Propose salary increments",
            sensitive=True,
        ),
    ),
)
