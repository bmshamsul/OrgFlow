from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

# Announcements (Phase 7, ANN-01..05, NTF-06). The audience of an announcement is the publisher's
# targeting (organization, departments, branches, access levels, selected people); it is resolved
# when the announcement is published (to notify people) and checked again whenever someone reads
# it. None of the permissions is in the Administrator baseline.
MANIFEST = ModuleManifest(
    key="announcements",
    kind="optional",
    name="Announcements",
    description="Organization, department and targeted announcements with read status.",
    requires=("people",),
    optional=(),
    consumes={
        "files": ("announcements.attachment",),
        "jobs": (),
        "notifications": (),
        "audit": (),
    },
    features=(FeatureSpec("announcements", "Announcements"),),
    permissions=(
        PermissionSpec(
            "announcements.announcement.publish",
            "Write and publish announcements to the people within your scope "
            "(organization scope: to everyone).",
            label="Publish announcements",
        ),
        PermissionSpec(
            "announcements.announcement.manage",
            "Change, archive and attach files to announcements written by the people in reach.",
            label="Manage announcements",
        ),
        PermissionSpec(
            "announcements.report.view",
            "See who has read and acknowledged announcements written by people in scope.",
            label="See who read announcements",
        ),
    ),
)
