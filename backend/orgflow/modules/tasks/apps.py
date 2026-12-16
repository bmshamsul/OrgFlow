from django.apps import AppConfig


class TasksConfig(AppConfig):
    name = "orgflow.modules.tasks"
    label = "tasks"
    verbose_name = "Tasks"

    def ready(self) -> None:
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy
        from orgflow.modules.tasks import policies

        register_policy(
            "tasks.attachment",
            FileAccessPolicy(
                module="tasks",
                feature="tasks.tasks",
                attach_permission="tasks.task.create",
                can_read=policies.can_read_attachment,
                can_attach_to=policies.can_attach_to,
            ),
        )
