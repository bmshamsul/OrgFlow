from django.apps import AppConfig


class LeaveConfig(AppConfig):
    name = "orgflow.modules.leave"
    label = "leave"
    verbose_name = "Leave"

    def ready(self) -> None:
        from orgflow.modules.approvals.interface import (
            register_availability_provider,
            register_subject_handler,
        )
        from orgflow.modules.attendance.interface import (
            register_holiday_provider,
            register_on_leave_provider,
        )
        from orgflow.modules.calendar.interface import (
            register_holiday_provider as calendar_holidays,
        )
        from orgflow.modules.calendar.interface import register_leave_provider
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy
        from orgflow.modules.leave import (
            calendar_source,
            payroll_deduction,
            payroll_source,
            policies,
            services,
        )
        from orgflow.modules.payroll.interface import (
            LeaveBalanceSource,
            LeaveDeductionSource,
            register_holiday_source,
            register_leave_balance_provider,
            register_leave_deduction_provider,
            register_unpaid_leave_source,
        )

        register_subject_handler("leave.application", policies.LeaveApprovalHandler())
        # Approvals asks this only while Leave and its applications feature are enabled.
        register_availability_provider(
            "leave", services.employees_on_leave, feature="leave.applications"
        )
        # Attendance asks the same two questions (who is on leave, which days are holidays) and
        # never imports Leave; both providers are consulted only while Leave is enabled.
        register_on_leave_provider(
            "leave", services.employees_on_leave, feature="leave.applications"
        )
        register_holiday_provider("leave", services.holidays_between)
        # Payroll asks the same two things (unpaid leave days, holidays) and never imports Leave.
        register_unpaid_leave_source(
            "leave", payroll_source.unpaid_leave_days, feature="leave.applications"
        )
        register_holiday_source("leave", services.holidays_between)
        # Lates taken from leave first (Payroll never imports Leave).
        register_leave_deduction_provider(
            "leave",
            LeaveDeductionSource(
                types=payroll_deduction.types,
                available=payroll_deduction.available,
                record=payroll_deduction.record_deductions,
            ),
            feature="leave.balances",
        )
        # Leave encashment in the final settlement (Payroll never imports Leave).
        from orgflow.modules.leave import payroll_encash

        register_leave_balance_provider(
            "leave",
            LeaveBalanceSource(
                types=payroll_encash.types,
                balances=payroll_encash.balances,
                encash=payroll_encash.encash,
            ),
            feature="leave.balances",
        )
        # Calendar shows holidays and approved leave; it never imports Leave.
        calendar_holidays("leave", calendar_source.holidays)
        register_leave_provider("leave", calendar_source.team_leave, feature="leave.applications")
        register_policy(
            "leave.attachment",
            FileAccessPolicy(
                module="leave",
                feature="leave.applications",
                attach_permission="leave.application.apply",
                can_read=policies.can_read_attachment,
                can_attach_to=policies.can_attach_to,
            ),
        )

        from orgflow.modules.leave import pdfdocs
        from orgflow.modules.printing.interface import register_kind

        register_kind(
            pdfdocs.KIND,
            "Leave application",
            pdfdocs.sample,
            module="leave",
            feature="leave.applications",
            sections=pdfdocs.SECTIONS,
        )

        from orgflow.modules.modules.interface import ReportDescriptor, register_report

        register_report(
            ReportDescriptor(
                key="leave.report",
                title="Leave",
                module="leave",
                feature="leave.reports",
                permission="leave.report.view",
                description="Leave days taken by department and leave type in a period.",
                path="/leave/report",
                filters=("period", "status", "department"),
                csv=True,
            )
        )
        from orgflow.modules.leave import department_summary
        from orgflow.modules.modules.interface import register_department_provider

        register_department_provider(
            "leave",
            department_summary.provider,
            feature="leave.applications",
            order=30,
        )

        from orgflow.modules.leave import overview
        from orgflow.modules.modules.interface import register_overview_provider

        register_overview_provider(
            "leave",
            "leave",
            "leave.reports",
            overview.provider,
            permissions=(overview.PERMISSION,),
            order=30,
        )
