from django.apps import AppConfig


class AnnouncementsConfig(AppConfig):
    name = "orgflow.modules.announcements"
    label = "announcements"
    verbose_name = "Announcements"

    def ready(self) -> None:
        from orgflow.modules.announcements import policies
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy

        register_policy(
            policies.ATTACHMENT_PURPOSE,
            FileAccessPolicy(
                module="announcements",
                feature=policies.FEATURE,
                attach_permission=policies.PUBLISH,
                can_read=policies.can_read_file,
                can_attach_to=policies.can_attach_to,
            ),
        )
