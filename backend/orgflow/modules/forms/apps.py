from django.apps import AppConfig


class FormsConfig(AppConfig):
    name = "orgflow.modules.forms"
    label = "forms"
    verbose_name = "Forms"

    def ready(self) -> None:
        from orgflow.modules.approvals.interface import register_subject_handler
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy
        from orgflow.modules.forms import policies

        register_subject_handler("forms.submission", policies.SubmissionApprovalHandler())
        register_policy(
            "forms.attachment",
            FileAccessPolicy(
                module="forms",
                feature="forms.submissions",
                attach_permission="forms.submission.create",
                can_read=policies.can_read_attachment,
                can_attach_to=policies.can_attach_to,
            ),
        )
