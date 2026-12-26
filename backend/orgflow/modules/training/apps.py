from django.apps import AppConfig


class TrainingConfig(AppConfig):
    name = "orgflow.modules.training"
    label = "training"
    verbose_name = "Training"

    def ready(self) -> None:
        from orgflow.modules.approvals.interface import register_subject_handler
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy
        from orgflow.modules.training import policies
        from orgflow.modules.training.config import ENROL, PURPOSE, SUBJECT

        register_subject_handler(SUBJECT, policies.RequestApprovalHandler())
        register_policy(
            PURPOSE,
            FileAccessPolicy(
                module="training",
                feature="training.certificates",
                attach_permission=ENROL,
                can_read=policies.can_read_certificate_file,
                can_attach_to=policies.can_attach_certificate_file,
                allow_media=False,
            ),
        )
