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
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy
        from orgflow.modules.leave import policies, services

        register_subject_handler("leave.application", policies.LeaveApprovalHandler())
        # Approvals asks this only while Leave and its applications feature are enabled.
        register_availability_provider(
            "leave", services.employees_on_leave, feature="leave.applications"
        )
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
