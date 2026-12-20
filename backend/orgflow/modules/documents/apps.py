from django.apps import AppConfig


class DocumentsConfig(AppConfig):
    name = "orgflow.modules.documents"
    label = "documents"
    verbose_name = "Documents"

    def ready(self) -> None:
        from orgflow.modules.documents import policies
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy

        register_policy(
            policies.FILE_PURPOSE,
            FileAccessPolicy(
                module="documents",
                feature=policies.FOLDERS,
                attach_permission=policies.UPLOAD,
                can_read=policies.can_read_file,
                can_download=policies.can_download_file,
                can_attach_to=policies.can_attach_to,
            ),
        )
