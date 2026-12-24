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
                allow_media=False,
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
                allow_media=False,
            ),
        )

        register_policy(
            "payroll.payment_file",
            FileAccessPolicy(
                module="payroll",
                feature="payroll.runs",
                attach_permission="payroll.payment_file.export",
                can_read=policies.can_read_payment_file,
                can_attach_to=policies.can_attach_payment_file,
                allow_media=False,
            ),
        )

        from orgflow.modules.payroll import payslips
        from orgflow.modules.printing.interface import register_kind

        register_kind(
            payslips.PRINT_KIND,
            "Payslip",
            payslips.sample,
            module="payroll",
            feature="payroll.payslips",
            sections=payslips.SECTIONS,
            columns=payslips.ITEM_DEFS,
        )

        from orgflow.modules.modules.interface import ReportDescriptor, register_report

        register_report(
            ReportDescriptor(
                key="payroll.reports",
                title="Payroll",
                module="payroll",
                feature="payroll.reports",
                permission="payroll.report.view",
                description="Run totals by department, branch and component; month over month.",
                path="/payroll/reports",
                filters=("run", "group"),
                csv=True,
            )
        )
        from orgflow.modules.modules.interface import register_department_provider
        from orgflow.modules.payroll import department_summary

        register_department_provider(
            "payroll",
            department_summary.provider,
            feature="payroll.reports",
            permission="payroll.report.view",
            order=90,
        )

        from orgflow.modules.hr.interface import register_completion_check
        from orgflow.modules.payroll import completion_check

        register_completion_check(
            "salary",
            "Salary",
            completion_check.salary_check,
            module="payroll",
            feature="payroll.structures",
        )

        from orgflow.modules.modules.interface import register_overview_provider
        from orgflow.modules.payroll import overview

        register_overview_provider(
            "payroll",
            "payroll",
            "payroll.reports",
            overview.provider,
            permissions=(overview.PERMISSION,),
            order=50,
        )
