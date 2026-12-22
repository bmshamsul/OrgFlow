from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

# Payroll (Phase 3). Optional: it requires only People. Attendance and Leave are soft partners:
# they register providers through ``orgflow.modules.payroll.interface`` while they are enabled,
# and Payroll never imports them (BR-50, BR-51, module-architecture.md). Personal pay data is
# sensitive and never part of the Administrator baseline (authorization-model.md 6a, BR-56).
MANIFEST = ModuleManifest(
    key="payroll",
    kind="optional",
    name="Payroll",
    description="Salary structures, runs, payslips and imports; independent of Attendance.",
    requires=("people",),
    optional=("attendance", "leave"),
    consumes={
        "files": ("payroll.payslip", "payroll.import"),
        "printing": ("payroll.payslip_pdf",),
        "notifications": (),
        "jobs": (),
        "audit": (),
    },
    features=(
        FeatureSpec("structures", "Salary structures"),
        FeatureSpec("runs", "Payroll runs"),
        FeatureSpec("payslips", "Payslips"),
        FeatureSpec("imports", "Imports"),
        FeatureSpec("reports", "Reports"),
    ),
    permissions=(
        PermissionSpec(
            "payroll.component.manage", "Manage salary components (allowances and deductions)."
        ),
        PermissionSpec("payroll.structure.manage", "Manage salary structures."),
        PermissionSpec(
            "payroll.salary.view",
            "View the salary and salary history of employees in scope.",
            sensitive=True,
        ),
        PermissionSpec(
            "payroll.salary.manage",
            "Assign and change the salary of employees in scope.",
            sensitive=True,
        ),
        PermissionSpec(
            "payroll.salary.approve",
            "Approve or reject salary changes asked for by someone else.",
            sensitive=True,
        ),
        PermissionSpec(
            "payroll.input.manage",
            "Enter and review attendance inputs (days, absences, overtime) for payroll.",
            sensitive=True,
        ),
        PermissionSpec(
            "payroll.import.manage",
            "Import payroll inputs from files and manage import templates.",
            sensitive=True,
        ),
        PermissionSpec(
            "payroll.run.view",
            "View payroll runs and the pay lines of employees in scope.",
            sensitive=True,
        ),
        PermissionSpec(
            "payroll.run.process",
            "Create, calculate, adjust and discard payroll runs.",
            sensitive=True,
        ),
        PermissionSpec(
            "payroll.run.finalize",
            "Finalize payroll runs (locks them) and publish payslips.",
            sensitive=True,
        ),
        PermissionSpec(
            "payroll.payslip.view",
            "View the payslips of employees in scope (everyone sees their own without it).",
            sensitive=True,
        ),
        PermissionSpec(
            "payroll.report.view", "View payroll reports for employees in scope.", sensitive=True
        ),
    ),
)
