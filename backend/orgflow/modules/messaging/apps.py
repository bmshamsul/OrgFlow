from django.apps import AppConfig


class MessagingConfig(AppConfig):
    name = "orgflow.modules.messaging"
    label = "messaging"
    verbose_name = "Messaging"

    def ready(self) -> None:
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy
        from orgflow.modules.messaging import policies

        register_policy(
            policies.ATTACHMENT_PURPOSE,
            FileAccessPolicy(
                module="messaging",
                feature=None,
                attach_permission=policies.SEND,
                can_read=policies.can_read_file,
                can_attach_to=policies.can_attach_to,
            ),
        )
