from django.urls import path

from orgflow.modules.projects import api

urlpatterns = [
    path("projects", api.ProjectsView.as_view(), name="projects"),
    path("projects/people", api.PeopleView.as_view(), name="projects-people"),
    path("projects/reports/summary", api.ReportSummaryView.as_view(), name="projects-report"),
    path(
        "projects/reports/summary/export",
        api.ReportExportView.as_view(),
        name="projects-report-export",
    ),
    path("projects/<str:project_id>", api.ProjectDetailView.as_view(), name="project"),
    path("projects/<str:project_id>/members", api.MembersView.as_view(), name="project-members"),
    path(
        "projects/<str:project_id>/members/<str:employee_id>",
        api.MemberView.as_view(),
        name="project-member",
    ),
    path(
        "projects/<str:project_id>/milestones",
        api.MilestonesView.as_view(),
        name="project-milestones",
    ),
    path(
        "projects/<str:project_id>/milestones/<str:milestone_id>",
        api.MilestoneView.as_view(),
        name="project-milestone",
    ),
    path("projects/<str:project_id>/tasks", api.ProjectTasksView.as_view(), name="project-tasks"),
    path("projects/<str:project_id>/board", api.BoardView.as_view(), name="project-board"),
]
