from django.urls import path

from orgflow.modules.tasks import api

urlpatterns = [
    path("tasks", api.TaskListView.as_view(), name="tasks"),
    path("tasks/me", api.MyTasksView.as_view(), name="tasks-my"),
    path("tasks/assignable", api.AssignableView.as_view(), name="tasks-assignable"),
    path("tasks/lists", api.ListsView.as_view(), name="task-lists"),
    path("tasks/lists/<str:list_id>", api.ListDetailView.as_view(), name="task-list"),
    path("tasks/lists/<str:list_id>/items", api.ListItemsView.as_view(), name="task-list-items"),
    path(
        "tasks/lists/<str:list_id>/items/<str:task_id>",
        api.ListItemView.as_view(),
        name="task-list-item",
    ),
    path("tasks/reports/summary", api.ReportSummaryView.as_view(), name="tasks-report"),
    path(
        "tasks/reports/summary/export", api.ReportExportView.as_view(), name="tasks-report-export"
    ),
    path("tasks/<str:task_id>", api.TaskDetailView.as_view(), name="task"),
    path("tasks/<str:task_id>/comments", api.TaskCommentView.as_view(), name="task-comments"),
    path("tasks/<str:task_id>/attachments", api.TaskAttachView.as_view(), name="task-attach"),
]
