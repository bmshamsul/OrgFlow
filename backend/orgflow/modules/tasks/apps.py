from django.apps import AppConfig


class TasksConfig(AppConfig):
    name = "orgflow.modules.tasks"
    label = "tasks"
    verbose_name = "Tasks"

    def ready(self) -> None:
        from orgflow.modules.calendar.interface import register_task_provider
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy
        from orgflow.modules.tasks import calendar_source, policies

        # Calendar shows the viewer's own task due dates; it never imports Tasks.
        register_task_provider("tasks", calendar_source.due_tasks, feature="tasks.tasks")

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
