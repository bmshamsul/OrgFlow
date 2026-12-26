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
        "files": ("payroll.payslip", "payroll.import", "payroll.payment_file"),
        "printing": ("payroll.payslip_pdf", "payroll.settlement_pdf"),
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
        FeatureSpec("settlements", "Final settlements"),
    ),
    permissions=(
        PermissionSpec(
            "payroll.component.manage",
            "Manage salary components such as allowances and deductions.",
            label="Manage salary components",
        ),
        PermissionSpec(
            "payroll.structure.manage",
            "Create and change salary structures.",
            label="Manage salary structures",
        ),
        PermissionSpec(
            "payroll.salary.view",
            "See the salary and salary history of the people in reach.",
            sensitive=True,
            label="See salaries",
        ),
        PermissionSpec(
            "payroll.salary.manage",
            "Assign or change the salary of the people in reach. A second person must approve it.",
            sensitive=True,
            label="Request salary changes",
        ),
        PermissionSpec(
            "payroll.salary.approve",
            "Approve or reject salary changes, payment-method changes and final settlements that "
            "someone else prepared. Nobody decides their own.",
            sensitive=True,
            label="Approve salary changes",
        ),
        PermissionSpec(
            "payroll.input.manage",
            "Enter and review attendance inputs (days, absences, overtime) for payroll.",
            sensitive=True,
            label="Manage payroll inputs",
        ),
        PermissionSpec(
            "payroll.import.manage",
            "Import payroll inputs from files and manage import templates.",
            sensitive=True,
            label="Import payroll inputs",
        ),
        PermissionSpec(
            "payroll.run.view",
            "See payroll runs and the pay lines of the people in reach.",
            sensitive=True,
            label="See payroll runs",
        ),
        PermissionSpec(
            "payroll.run.process",
            "Create, calculate, adjust and discard payroll runs.",
            sensitive=True,
            label="Process payroll runs",
        ),
        PermissionSpec(
            "payroll.run.finalize",
            "Finalize payroll runs (locks them) and publish payslips.",
            sensitive=True,
            label="Finalize payroll runs",
        ),
        PermissionSpec(
            "payroll.payslip.view",
            "See the payslips of the people in reach. Everyone sees their own without this right.",
            sensitive=True,
            label="See others' payslips",
        ),
        PermissionSpec(
            "payroll.report.view",
            "See payroll reports for the people in reach.",
            sensitive=True,
            label="See payroll reports",
        ),
        PermissionSpec(
            "payroll.payment_file.export",
            "Make salary payment files (bank and mobile wallet uploads) from finalized payroll "
            "runs and download them again. The files hold account numbers.",
            sensitive=True,
            label="Make salary payment files",
        ),
        PermissionSpec(
            "payroll.settlement.manage",
            "Prepare, adjust, submit and pay the final settlement of leaving employees, and "
            "change the final settlement rules. A second person with the right to approve salary "
            "changes approves each settlement.",
            sensitive=True,
            label="Prepare final settlements",
        ),
        PermissionSpec(
            "payroll.cost.view",
            "See total payroll cost by month, office and department; never individual pay.",
            label="See total payroll cost",
        ),
    ),
)
