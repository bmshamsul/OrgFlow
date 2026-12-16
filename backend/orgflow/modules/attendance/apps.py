from django.apps import AppConfig


class AttendanceConfig(AppConfig):
    name = "orgflow.modules.attendance"
    label = "attendance"
    verbose_name = "Attendance"

    def ready(self) -> None:
        from orgflow.modules.approvals.interface import register_subject_handler
        from orgflow.modules.attendance import payroll_source, policies
        from orgflow.modules.payroll.interface import register_attendance_source

        register_subject_handler("attendance.correction", policies.CorrectionApprovalHandler())
        # Payroll asks for these numbers only while Attendance is on; Payroll never imports us.
        register_attendance_source(
            "attendance", payroll_source.month_values, feature="attendance.reports"
        )
