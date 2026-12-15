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
        "approvals": ("attendance.correction",),
        "notifications": (),
        "audit": (),
        "jobs": (),
    },
    features=(
        FeatureSpec("checkin", "Check-in"),
        FeatureSpec("corrections", "Corrections"),
        FeatureSpec("shifts", "Shifts"),
        FeatureSpec("reports", "Reports"),
    ),
    permissions=(
        PermissionSpec("attendance.record.checkin", "Check in and out for yourself."),
        PermissionSpec(
            "attendance.record.view",
            "View attendance records and the daily board of people in scope.",
        ),
        PermissionSpec(
            "attendance.record.manage",
            "Record attendance on behalf of people in scope and request corrections for them.",
        ),
        PermissionSpec(
            "attendance.correction.request", "Request a correction of your own attendance."
        ),
        PermissionSpec(
            "attendance.correction.approve",
            "Be named as an approver of attendance corrections (by person or by access level).",
        ),
        PermissionSpec("attendance.shift.manage", "Manage shifts and assign them to employees."),
        PermissionSpec(
            "attendance.settings.manage",
            "Change attendance settings and the check-in area (geofence) of branches.",
        ),
        PermissionSpec("attendance.report.view", "View attendance reports and monthly inputs."),
    ),
)
