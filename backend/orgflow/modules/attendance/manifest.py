from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

# Attendance (P2-D). Optional: no other module may require it (BR-40) and Payroll works without it
# (BR-50). Leave and HR are soft partners: Attendance learns who is on leave and which days are
# holidays through providers that Leave registers, so it works with Leave off.
MANIFEST = ModuleManifest(
    key="attendance",
    kind="optional",
    name="Attendance",
    description="Check-in and check-out, history, corrections, shifts and attendance reports.",
    requires=("people",),
    optional=("leave", "hr"),
    consumes={
        "approvals": ("attendance.correction", "attendance.explanation"),
        "notifications": (),
        "files": ("attendance.explanation_attachment",),
        "audit": (),
        "jobs": (),
    },
    features=(
        FeatureSpec("checkin", "Check-in"),
        FeatureSpec("corrections", "Corrections"),
        FeatureSpec("explanations", "Explanations of late arrival and early leave"),
        FeatureSpec("shifts", "Shifts"),
        FeatureSpec("reports", "Reports"),
    ),
    permissions=(
        PermissionSpec(
            "attendance.record.checkin", "Check in and out for yourself.", label="Check in and out"
        ),
        PermissionSpec(
            "attendance.record.view",
            "See attendance records and the daily board of the people in reach.",
            label="See attendance",
        ),
        PermissionSpec(
            "attendance.record.manage",
            "Record attendance on behalf of people in scope and request corrections for them.",
            label="Record attendance for others",
        ),
        PermissionSpec(
            "attendance.correction.request",
            "Ask for a correction of your own attendance.",
            label="Request attendance corrections",
        ),
        PermissionSpec(
            "attendance.correction.approve",
            "Be named as an approver of attendance corrections (by person or by access level). "
            "A person's line manager, and everyone above them, decides their requests through "
            "the reporting line without this right. It applies only where an approval "
            "workflow names a person or this access level.",
            label="Approve attendance corrections",
        ),
        PermissionSpec(
            "attendance.shift.manage",
            "Create shifts and assign them to employees.",
            label="Manage shifts",
        ),
        PermissionSpec(
            "attendance.settings.manage",
            "Change attendance settings and the check-in area (geofence) of branches.",
            label="Change attendance settings",
        ),
        PermissionSpec(
            "attendance.report.view",
            "See attendance reports and the monthly inputs.",
            label="See attendance reports",
        ),
    ),
)
