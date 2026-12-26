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
        PermissionSpec(
            "finance.expense.create",
            "Make expense claims for yourself.",
            label="Make expense claims",
        ),
        PermissionSpec(
            "finance.expense.view",
            "See the expense claims of the people in reach.",
            label="See expense claims",
        ),
        PermissionSpec(
            "finance.expense.approve",
            "Be named as an approver of expense claims and advances (by person or access level). "
            "A person's line manager, and everyone above them, decides their requests through "
            "the reporting line without this right. It applies only where an approval "
            "workflow names a person or this access level.",
            label="Approve expenses and advances",
        ),
        PermissionSpec(
            "finance.category.manage",
            "Manage expense categories and the amount above which a claim also goes to the "
            "department head.",
            label="Manage expense categories",
        ),
        PermissionSpec(
            "finance.reimbursement.manage",
            "Pay approved expense claims of the people in reach and see unpaid ones.",
            label="Pay expense claims",
        ),
        PermissionSpec(
            "finance.budget.view",
            "See the budgets of the departments in reach.",
            label="See budgets",
        ),
        PermissionSpec(
            "finance.budget_summary.view",
            "See budget against spend totals by department.",
            label="See budget totals",
        ),
        PermissionSpec(
            "finance.budget.manage",
            "Create budgets for the departments in reach and revise them.",
            label="Manage budgets",
        ),
        PermissionSpec(
            "finance.advance.create", "Ask for advances for yourself.", label="Ask for advances"
        ),
        PermissionSpec(
            "finance.advance.view", "See the advances of the people in reach.", label="See advances"
        ),
        PermissionSpec(
            "finance.advance.manage",
            "Pay approved advances of the people in reach and record repayments.",
            label="Pay advances",
        ),
        PermissionSpec(
            "finance.report.view",
            "See finance reports for the people in reach.",
            label="See finance reports",
        ),
    ),
)
