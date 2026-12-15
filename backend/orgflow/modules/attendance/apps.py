from django.apps import AppConfig


class AttendanceConfig(AppConfig):
    name = "orgflow.modules.attendance"
    label = "attendance"
    verbose_name = "Attendance"

    def ready(self) -> None:
        from orgflow.modules.approvals.interface import register_subject_handler
        from orgflow.modules.attendance import policies

        register_subject_handler("attendance.correction", policies.CorrectionApprovalHandler())
