from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

# Recruitment (PO decision 2026-12-25 08:40): position requests on the approval engine, job
# openings, a careers add-on for the organization's own website, candidates with a pipeline,
# interviews with scorecards, offers and hiring. HR is used when it is on (onboarding after a
# hire) and Calendar when it is on (an interview is kept on the interviewers' calendars) but
# neither is ever required.
MANIFEST = ModuleManifest(
    key="recruitment",
    kind="optional",
    name="Recruitment",
    description="Position requests, job openings, careers website add-on, candidates, interviews "
    "and hiring.",
    requires=("people",),
    optional=("hr", "calendar"),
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
        FeatureSpec("careers", "Careers website add-on"),
    ),
    permissions=(
        PermissionSpec(
            "recruitment.position.request",
            "Ask for a new position in the departments in reach.",
            label="Request positions",
        ),
        PermissionSpec(
            "recruitment.position.approve",
            "Be named as an approver of position requests (by person or by access level). "
            "A person's line manager, and everyone above them, decides their requests through "
            "the reporting line without this right. It applies only where an approval "
            "workflow names a person or this access level.",
            label="Approve position requests",
        ),
        PermissionSpec(
            "recruitment.hiring.manage",
            "Run recruitment: all openings, candidates, salary ranges, offers and hiring.",
            sensitive=True,
            label="Manage recruitment",
        ),
        PermissionSpec(
            "recruitment.addon.manage",
            "Switch the careers add-on for the organization's website on or off, choose which "
            "websites may show it and replace its key. Shows no candidate data.",
            category="management",
            label="Manage the careers website add-on",
        ),
        PermissionSpec(
            "recruitment.interview.conduct",
            "See the candidates of the interviews you are on and fill in your scorecards.",
            label="Interview candidates",
        ),
    ),
)
