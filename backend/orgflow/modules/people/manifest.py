from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

MANIFEST = ModuleManifest(
    key="people",
    kind="core",
    name="People",
    description="Minimal employee directory that anchors users, scopes and every module.",
    requires=("organization",),
    consumes={"audit": ()},
    features=(FeatureSpec("directory", "Employee directory", configurable=False),),
    permissions=(
        PermissionSpec("people.employee.view", "View employees in scope."),
        PermissionSpec("people.employee.create", "Create employees."),
        PermissionSpec("people.employee.update", "Update employees."),
        PermissionSpec("people.employee.deactivate", "Deactivate employees."),
        PermissionSpec("people.employee.transfer", "Change an employee's department or branch."),
    ),
)
