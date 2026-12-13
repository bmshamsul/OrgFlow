from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest

# Metadata only: the module is built in Phase 3 (product-roadmap.md). Permissions are added
# with the module, so registering it now grants and exposes nothing.
MANIFEST = ModuleManifest(
    key="payroll",
    kind="optional",
    name="Payroll",
    description="Salary structures, runs, payslips and imports; independent of Attendance.",
    requires=("people",),
    optional=("attendance", "leave"),
    consumes={"files": (), "notifications": (), "jobs": ()},
    features=(
        FeatureSpec("structures", "Salary structures"),
        FeatureSpec("runs", "Payroll runs"),
        FeatureSpec("payslips", "Payslips"),
        FeatureSpec("imports", "Imports"),
        FeatureSpec("reports", "Reports"),
    ),
    available=False,
)
