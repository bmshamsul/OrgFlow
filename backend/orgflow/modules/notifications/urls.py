from django.urls import path

from orgflow.modules.notifications import api

urlpatterns = [
    path("notifications", api.NotificationListView.as_view(), name="notifications"),
    path(
        "notifications/unread-count",
        api.NotificationUnreadCountView.as_view(),
        name="notifications-unread-count",
    ),
    path(
        "notifications/read-all",
        api.NotificationReadAllView.as_view(),
        name="notifications-read-all",
    ),
    path(
        "notifications/<str:notification_id>/read",
        api.NotificationReadView.as_view(),
        name="notification-read",
    ),
]
