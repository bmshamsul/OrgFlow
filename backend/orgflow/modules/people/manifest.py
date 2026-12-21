from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

MANIFEST = ModuleManifest(
    key="people",
    kind="core",
    name="People",
    description="Minimal employee directory that anchors users, scopes and every module.",
    requires=("organization",),
    consumes={"audit": ()},
    events_published=("people.employee_changed",),
    features=(FeatureSpec("directory", "Employee directory", configurable=False),),
    permissions=(
        PermissionSpec("people.employee.view", "View employees in scope.", category="management"),
        PermissionSpec("people.employee.create", "Create employees.", category="management"),
        PermissionSpec("people.employee.update", "Update employees.", category="management"),
        PermissionSpec(
            "people.employee.deactivate", "Deactivate employees.", category="management"
        ),
        PermissionSpec(
            "people.employee.view_personal",
            "View employees' personal email and phone.",
            sensitive=True,
        ),
        PermissionSpec(
            "people.employee.transfer",
            "Change an employee's department or branch.",
            category="management",
        ),
        PermissionSpec(
            "people.report.view",
            "View the employee report (headcount, joiners and leavers) for people in scope.",
        ),
    ),
)
