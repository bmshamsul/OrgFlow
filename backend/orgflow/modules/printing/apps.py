from django.apps import AppConfig


class PrintingConfig(AppConfig):
    name = "orgflow.modules.printing"
    label = "printing"
    verbose_name = "Printing"

    def ready(self) -> None:
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy
        from orgflow.modules.printing import policies

        register_policy(
            policies.LOGO_PURPOSE,
            FileAccessPolicy(
                module="printing",
                feature=None,
                attach_permission=policies.MANAGE,
                can_read=policies.can_read_logo,
                can_attach_to=policies.can_attach_logo,
                allow_media=False,
            ),
        )
