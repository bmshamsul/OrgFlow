"""Tasks, comments, checklists, watchers and personal lists. Private: other modules use
``orgflow.modules.tasks.interface``.

A task never refers to a project. A module that owns a bigger record (a project) attaches tasks to
it through ``tasks.interface`` with ``context_type`` and ``context_id``.
"""

from django.db import models

from orgflow.common.models import BaseModel


class Task(BaseModel):
    class Status(models.TextChoices):
        TODO = "todo", "To do"
        IN_PROGRESS = "in_progress", "In progress"
        BLOCKED = "blocked", "Blocked"
        DONE = "done", "Done"
        CANCELLED = "cancelled", "Cancelled"

    class Priority(models.TextChoices):
        LOW = "low", "Low"
        NORMAL = "normal", "Normal"
        HIGH = "high", "High"
        URGENT = "urgent", "Urgent"

    title = models.CharField(max_length=200)
    description = models.TextField(max_length=4000, blank=True, default="")
    assignee = models.ForeignKey(
        "people.Employee", null=True, blank=True, on_delete=models.PROTECT, related_name="tasks"
    )
    created_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    # The creator's employee record at creation: scope of an unassigned task.
    creator_employee = models.ForeignKey(
        "people.Employee", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.TODO)
    priority = models.CharField(max_length=8, choices=Priority.choices, default=Priority.NORMAL)
    due_on = models.DateField(null=True, blank=True)
    due_time = models.TimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    context_type = models.CharField(max_length=100, blank=True, default="")
    context_id = models.CharField(max_length=100, blank=True, default="")
    # Reminder memory (NTF-04): nothing is sent twice for the same due date or on the same day.
    due_notified_for = models.DateField(null=True, blank=True)
    overdue_reminders = models.PositiveSmallIntegerField(default=0)
    reminded_on = models.DateField(null=True, blank=True)

    class Meta:
        ordering = ("due_on", "-created_at", "id")
        indexes = [
            models.Index(fields=["assignee", "status"], name="idx_task_assignee"),
            models.Index(fields=["context_type", "context_id"], name="idx_task_context"),
            models.Index(fields=["status", "due_on"], name="idx_task_due"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(
                    status__in=["todo", "in_progress", "blocked", "done", "cancelled"]
                ),
                name="chk_task_status",
            ),
            models.CheckConstraint(
                condition=models.Q(priority__in=["low", "normal", "high", "urgent"]),
                name="chk_task_priority",
            ),
        ]


class TaskWatcher(BaseModel):
    task = models.ForeignKey(Task, on_delete=models.CASCADE, related_name="watchers")
    employee = models.ForeignKey("people.Employee", on_delete=models.CASCADE, related_name="+")

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["task", "employee"], name="uniq_taskwatcher")
        ]


class TaskComment(BaseModel):
    task = models.ForeignKey(Task, on_delete=models.CASCADE, related_name="comments")
    author = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    body = models.TextField(max_length=2000)

    class Meta:
        ordering = ("created_at", "id")


class ChecklistItem(BaseModel):
    task = models.ForeignKey(Task, on_delete=models.CASCADE, related_name="checklist")
    text = models.CharField(max_length=200)
    done = models.BooleanField(default=False)
    position = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ("position", "created_at", "id")


class TaskList(BaseModel):
    """A person's own list of tasks (TSK-05). Only its owner sees it."""

    owner = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="+")
    name = models.CharField(max_length=100)
    position = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ("position", "created_at", "id")


class TaskListItem(BaseModel):
    task_list = models.ForeignKey(TaskList, on_delete=models.CASCADE, related_name="items")
    task = models.ForeignKey(Task, on_delete=models.CASCADE, related_name="list_items")
    position = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ("position", "created_at", "id")
        constraints = [
            models.UniqueConstraint(fields=["task_list", "task"], name="uniq_tasklistitem")
        ]
