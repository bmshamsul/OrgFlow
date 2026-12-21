from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

# Finance (Phase 5, FIN-01..11, RPT-05): expense claims on the approval engine, reimbursement,
# budgets by department, employee advances and reports. Money here is business data, not pay data:
# no permission is sensitive and none is in the Administrator baseline. Finance never depends on
# Payroll and Payroll never depends on Finance (the system never deducts an advance from pay).
MANIFEST = ModuleManifest(
    key="finance",
    kind="optional",
    name="Finance",
    description="Expense claims, reimbursements, budgets, advances and reports.",
    requires=("people",),
    optional=(),
    consumes={
        "approvals": ("finance.expense_claim", "finance.advance"),
        "files": ("finance.receipt",),
        "notifications": (),
        "jobs": (),
        "audit": (),
        "printing": (
            "finance.expense_claim_pdf",
            "finance.advance_pdf",
            "finance.payment_voucher_pdf",
        ),
    },
    features=(
        FeatureSpec("expenses", "Expense claims"),
        FeatureSpec("budgets", "Budgets", requires_features=("finance.expenses",)),
        FeatureSpec("advances", "Advances"),
        FeatureSpec("reimbursements", "Reimbursements", requires_features=("finance.expenses",)),
        FeatureSpec("reports", "Reports"),
    ),
    permissions=(
        PermissionSpec("finance.expense.create", "Make expense claims for yourself."),
        PermissionSpec("finance.expense.view", "View the expense claims of employees in scope."),
        PermissionSpec(
            "finance.expense.approve",
            "Be named as an approver of expense claims and advances (by person or access level).",
        ),
        PermissionSpec(
            "finance.category.manage",
            "Manage expense categories and the amount above which a claim also goes to the "
            "department head.",
        ),
        PermissionSpec(
            "finance.reimbursement.manage",
            "Pay approved expense claims of employees in scope and see what is waiting to be paid.",
        ),
        PermissionSpec("finance.budget.view", "View the budgets of departments in scope."),
        PermissionSpec(
            "finance.budget.manage", "Create budgets for departments in scope and revise them."
        ),
        PermissionSpec("finance.advance.create", "Ask for advances for yourself."),
        PermissionSpec("finance.advance.view", "View the advances of employees in scope."),
        PermissionSpec(
            "finance.advance.manage",
            "Pay approved advances of employees in scope and record repayments.",
        ),
        PermissionSpec("finance.report.view", "View finance reports for the people in scope."),
    ),
)
