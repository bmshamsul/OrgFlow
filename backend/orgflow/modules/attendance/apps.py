from django.apps import AppConfig


class AttendanceConfig(AppConfig):
    name = "orgflow.modules.attendance"
    label = "attendance"
    verbose_name = "Attendance"

    def ready(self) -> None:
        from orgflow.modules.approvals.interface import register_subject_handler
        from orgflow.modules.attendance import payroll_source, policies
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy
        from orgflow.modules.payroll.interface import register_attendance_source

        register_subject_handler("attendance.correction", policies.CorrectionApprovalHandler())
        register_subject_handler("attendance.explanation", policies.ExplanationApprovalHandler())
        register_policy(
            "attendance.explanation_attachment",
            FileAccessPolicy(
                module="attendance",
                feature="attendance.explanations",
                attach_permission="attendance.record.checkin",
                can_read=policies.can_read_explanation_file,
                can_attach_to=policies.can_attach_to_explanation,
            ),
        )
        # Payroll asks for these numbers only while Attendance is on; Payroll never imports us.
        register_attendance_source(
            "attendance", payroll_source.month_values, feature="attendance.reports"
        )

        from orgflow.modules.modules.interface import ReportDescriptor, register_report

        register_report(
            ReportDescriptor(
                key="attendance.monthly",
                title="Attendance",
                module="attendance",
                feature="attendance.reports",
                permission="attendance.report.view",
                description="Days present, late, absent and on leave for a month, by group.",
                path="/attendance/report",
                filters=("month", "group", "department", "branch", "employee"),
                csv=True,
            )
        )
        from orgflow.modules.attendance import department_summary
        from orgflow.modules.modules.interface import register_department_provider

        register_department_provider(
            "attendance",
            department_summary.provider,
            feature="attendance.reports",
            order=20,
        )

        from orgflow.modules.attendance import overview
        from orgflow.modules.modules.interface import register_overview_provider

        register_overview_provider(
            "attendance",
            "attendance",
            "attendance.reports",
            overview.provider,
            permissions=(overview.PERMISSION,),
            order=20,
        )
