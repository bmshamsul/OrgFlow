from django.apps import AppConfig


class PayrollConfig(AppConfig):
    name = "orgflow.modules.payroll"
    label = "payroll"
    verbose_name = "Payroll"

    def ready(self) -> None:
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy
        from orgflow.modules.payroll import policies

        register_policy(
            "payroll.payslip",
            FileAccessPolicy(
                module="payroll",
                feature="payroll.payslips",
                attach_permission="payroll.run.finalize",
                can_read=policies.can_read_payslip,
                can_attach_to=policies.can_attach_payslip,
            ),
        )
        register_policy(
            "payroll.import",
            FileAccessPolicy(
                module="payroll",
                feature="payroll.imports",
                attach_permission="payroll.import.manage",
                can_read=policies.can_read_import,
                can_attach_to=policies.can_attach_import,
            ),
        )
