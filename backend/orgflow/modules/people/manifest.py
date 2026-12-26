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
        PermissionSpec(
            "people.employee.view",
            "See employee records (name, job, department, manager) of the people in reach.",
            category="management",
            label="See employees",
        ),
        PermissionSpec(
            "people.directory.view",
            "Find colleagues by name to message them or invite them to an event. Shows no "
            "employee record, only the name.",
            label="Find colleagues to message",
        ),
        PermissionSpec(
            "people.employee.create",
            "Add new employees to the company.",
            category="management",
            label="Add employees",
        ),
        PermissionSpec(
            "people.employee.update",
            "Change employee details such as name, job title and work contact.",
            category="management",
            label="Edit employees",
        ),
        PermissionSpec(
            "people.employee.deactivate",
            "Record that an employee has left, or bring them back.",
            category="management",
            label="Deactivate employees",
        ),
        PermissionSpec(
            "people.employee.view_personal",
            "View employees' personal email and phone.",
            sensitive=True,
            label="See personal contact details",
        ),
        PermissionSpec(
            "people.employee.transfer",
            "Move an employee to another department or branch.",
            category="management",
            label="Transfer employees",
        ),
        PermissionSpec(
            "people.report.view",
            "View the employee report (headcount, joiners and leavers) for people in scope.",
            label="See the employee report",
        ),
    ),
)
