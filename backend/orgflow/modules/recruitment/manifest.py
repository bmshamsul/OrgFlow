from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

# Recruitment (PO decision 2026-12-25 08:40): position requests on the approval engine, job
# openings, a public careers page, candidates with a pipeline, interviews with scorecards, offers
# and hiring. HR is used when it is on (onboarding after a hire) but never required.
MANIFEST = ModuleManifest(
    key="recruitment",
    kind="optional",
    name="Recruitment",
    description="Position requests, job openings, careers page, candidates, interviews and hiring.",
    requires=("people",),
    optional=("hr",),
    consumes={
        "approvals": ("recruitment.position_request",),
        "files": ("recruitment.cv",),
        "notifications": (),
        "audit": (),
        "jobs": (),
        "printing": ("recruitment.offer_letter",),
    },
    features=(
        FeatureSpec("positions", "Position requests"),
        FeatureSpec("openings", "Job openings"),
        FeatureSpec("candidates", "Candidates and offers"),
        FeatureSpec("interviews", "Interviews and scorecards"),
        FeatureSpec("careers", "Public careers page"),
    ),
    permissions=(
        PermissionSpec(
            "recruitment.position.request",
            "Ask for a new position in the departments in reach.",
            label="Request positions",
        ),
        PermissionSpec(
            "recruitment.position.approve",
            "Be named as an approver of position requests (by person or by access level).",
            label="Approve position requests",
        ),
        PermissionSpec(
            "recruitment.hiring.manage",
            "Run recruitment: all openings, candidates, salary ranges, offers and hiring.",
            label="Manage recruitment",
        ),
        PermissionSpec(
            "recruitment.interview.conduct",
            "See the candidates of the interviews you are on and fill in your scorecards.",
            label="Interview candidates",
        ),
    ),
)
