from django.urls import path

from orgflow.modules.announcements import api

urlpatterns = [
    path("announcements", api.FeedView.as_view(), name="announcements"),
    path("announcements/summary", api.SummaryView.as_view(), name="announcements-summary"),
    path("announcements/managed", api.ManagedView.as_view(), name="announcements-managed"),
    path(
        "announcements/<str:announcement_id>",
        api.DetailView.as_view(),
        name="announcement",
    ),
    path(
        "announcements/<str:announcement_id>/publish",
        api.PublishView.as_view(),
        name="announcement-publish",
    ),
    path(
        "announcements/<str:announcement_id>/unschedule",
        api.UnscheduleView.as_view(),
        name="announcement-unschedule",
    ),
    path(
        "announcements/<str:announcement_id>/archive",
        api.ArchiveView.as_view(),
        name="announcement-archive",
    ),
    path(
        "announcements/<str:announcement_id>/read",
        api.ReadView.as_view(),
        name="announcement-read",
    ),
    path(
        "announcements/<str:announcement_id>/acknowledge",
        api.AcknowledgeView.as_view(),
        name="announcement-acknowledge",
    ),
    path(
        "announcements/<str:announcement_id>/report",
        api.ReportView.as_view(),
        name="announcement-report",
    ),
    path(
        "announcements/<str:announcement_id>/readers",
        api.ReadersView.as_view(),
        name="announcement-readers",
    ),
    path(
        "announcements/<str:announcement_id>/attachments",
        api.AttachmentListView.as_view(),
        name="announcement-attachments",
    ),
    path(
        "announcements/<str:announcement_id>/attachments/<str:file_id>",
        api.AttachmentDetailView.as_view(),
        name="announcement-attachment",
    ),
]
