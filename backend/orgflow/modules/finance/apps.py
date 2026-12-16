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
