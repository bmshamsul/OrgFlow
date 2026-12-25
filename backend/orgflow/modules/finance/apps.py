from django.apps import AppConfig


class FinanceConfig(AppConfig):
    name = "orgflow.modules.finance"
    label = "finance"
    verbose_name = "Finance"

    def ready(self) -> None:
        from orgflow.modules.approvals.interface import register_subject_handler
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy
        from orgflow.modules.finance import policies

        register_subject_handler("finance.expense_claim", policies.ClaimApprovalHandler())
        register_subject_handler("finance.advance", policies.AdvanceApprovalHandler())
        register_policy(
            "finance.receipt",
            FileAccessPolicy(
                module="finance",
                feature="finance.expenses",
                attach_permission="finance.expense.create",
                can_read=policies.can_read_receipt,
                can_attach_to=policies.can_attach_to,
            ),
        )

        from orgflow.modules.finance import payroll_source
        from orgflow.modules.payroll.interface import AdvanceSource, register_advance_provider

        # Outstanding advances for Payroll's final settlement (Payroll never imports Finance).
        register_advance_provider(
            "finance",
            AdvanceSource(outstanding=payroll_source.outstanding, recover=payroll_source.recover),
            feature="finance.advances",
        )

        from orgflow.modules.finance import pdfdocs
        from orgflow.modules.printing.interface import register_kind

        for key, label, feature, sections, columns in (
            (
                pdfdocs.CLAIM_KIND,
                "Expense claim",
                "finance.expenses",
                pdfdocs.CLAIM_SECTIONS,
                pdfdocs.CLAIM_DEFS,
            ),
            (
                pdfdocs.ADVANCE_KIND,
                "Cash advance",
                "finance.advances",
                pdfdocs.ADVANCE_SECTIONS,
                pdfdocs.REPAYMENT_DEFS,
            ),
            (
                pdfdocs.PAYMENT_KIND,
                "Payment voucher",
                "finance.reimbursements",
                pdfdocs.VOUCHER_SECTIONS,
                pdfdocs.VOUCHER_DEFS,
            ),
        ):
            register_kind(
                key,
                label,
                pdfdocs.SAMPLES[key],
                module="finance",
                feature=feature,
                sections=sections,
                columns=columns,
            )

        from orgflow.modules.modules.interface import ReportDescriptor, register_report

        register_report(
            ReportDescriptor(
                key="finance.reports",
                title="Expenses and budgets",
                module="finance",
                feature="finance.reports",
                permission="finance.report.view",
                description="Expenses, unpaid claims, budgets against spending and advances.",
                path="/finance/reports",
                filters=("period", "group", "department"),
                csv=True,
            )
        )
        from orgflow.modules.finance import department_summary
        from orgflow.modules.modules.interface import register_department_provider

        register_department_provider(
            "finance",
            department_summary.provider,
            feature="finance.expenses",
            order=50,
        )

        from orgflow.modules.finance import overview
        from orgflow.modules.modules.interface import register_overview_provider

        register_overview_provider(
            "finance",
            "finance",
            None,
            overview.provider,
            permissions=(overview.REPORT, overview.BUDGET_VIEW, overview.BUDGET_SUMMARY),
            order=60,
        )
