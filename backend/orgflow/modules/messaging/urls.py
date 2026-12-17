from django.urls import path

from orgflow.modules.messaging import api

urlpatterns = [
    path(
        "messaging/conversations",
        api.ConversationListView.as_view(),
        name="messaging-conversations",
    ),
    path("messaging/summary", api.SummaryView.as_view(), name="messaging-summary"),
    path("messaging/people", api.PeopleView.as_view(), name="messaging-people"),
    path("messaging/search", api.SearchView.as_view(), name="messaging-search"),
    path("messaging/reports", api.ReportListView.as_view(), name="messaging-reports"),
    path(
        "messaging/reports/<str:report_id>/dismiss",
        api.ReportDismissView.as_view(),
        name="messaging-report-dismiss",
    ),
    path(
        "messaging/conversations/<str:conversation_id>",
        api.ConversationDetailView.as_view(),
        name="messaging-conversation",
    ),
    path(
        "messaging/conversations/<str:conversation_id>/archive",
        api.ConversationArchiveView.as_view(),
        name="messaging-conversation-archive",
    ),
    path(
        "messaging/conversations/<str:conversation_id>/leave",
        api.ConversationLeaveView.as_view(),
        name="messaging-conversation-leave",
    ),
    path(
        "messaging/conversations/<str:conversation_id>/read",
        api.ConversationReadView.as_view(),
        name="messaging-conversation-read",
    ),
    path(
        "messaging/conversations/<str:conversation_id>/members",
        api.MembersView.as_view(),
        name="messaging-members",
    ),
    path(
        "messaging/conversations/<str:conversation_id>/members/<str:user_id>",
        api.MemberDetailView.as_view(),
        name="messaging-member",
    ),
    path(
        "messaging/conversations/<str:conversation_id>/messages",
        api.MessageListView.as_view(),
        name="messaging-messages",
    ),
    path(
        "messaging/messages/<str:message_id>",
        api.MessageDetailView.as_view(),
        name="messaging-message",
    ),
    path(
        "messaging/messages/<str:message_id>/history",
        api.MessageHistoryView.as_view(),
        name="messaging-message-history",
    ),
    path(
        "messaging/messages/<str:message_id>/report",
        api.MessageReportView.as_view(),
        name="messaging-message-report",
    ),
    path(
        "messaging/messages/<str:message_id>/remove",
        api.MessageRemoveView.as_view(),
        name="messaging-message-remove",
    ),
]
