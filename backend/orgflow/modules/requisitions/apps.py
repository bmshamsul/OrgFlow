from django.apps import AppConfig


class RequisitionsConfig(AppConfig):
    name = "orgflow.modules.requisitions"
    label = "requisitions"
    verbose_name = "Requisitions"

    def ready(self) -> None:
        from orgflow.modules.approvals.interface import register_subject_handler
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy
        from orgflow.modules.requisitions import policies

        register_subject_handler("requisitions.request", policies.RequisitionApprovalHandler())
        register_policy(
            "requisitions.attachment",
            FileAccessPolicy(
                module="requisitions",
                feature="requisitions.requests",
                attach_permission="requisitions.request.create",
                can_read=policies.can_read_attachment,
                can_attach_to=policies.can_attach_to,
            ),
        )
