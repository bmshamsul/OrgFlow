from django.urls import path

from orgflow.modules.approvals import api

urlpatterns = [
    path("approvals/inbox", api.InboxView.as_view(), name="approvals-inbox"),
    path("approvals/history", api.HistoryView.as_view(), name="approvals-history"),
    path("approvals/workflows", api.WorkflowListView.as_view(), name="approval-workflows"),
    path(
        "approvals/workflows/<str:key>",
        api.WorkflowDetailView.as_view(),
        name="approval-workflow",
    ),
    path(
        "approvals/requests/<str:request_id>",
        api.RequestDetailView.as_view(),
        name="approval-request",
    ),
    path(
        "approvals/requests/<str:request_id>/approve",
        api.ApproveView.as_view(),
        name="approval-approve",
    ),
    path(
        "approvals/requests/<str:request_id>/reject",
        api.RejectView.as_view(),
        name="approval-reject",
    ),
    path(
        "approvals/requests/<str:request_id>/cancel",
        api.CancelView.as_view(),
        name="approval-cancel",
    ),
    path(
        "approvals/requests/<str:request_id>/comments",
        api.CommentView.as_view(),
        name="approval-comments",
    ),
]
