from django.urls import path

from orgflow.modules.requisitions import api

urlpatterns = [
    path("requisitions/types", api.TypeListView.as_view(), name="requisition-types"),
    path("requisitions/types/<str:type_id>", api.TypeDetailView.as_view(), name="requisition-type"),
    path("requisitions/me", api.MyListView.as_view(), name="requisitions-my"),
    path("requisitions/me/<str:requisition_id>", api.MyDetailView.as_view(), name="requisition-my"),
    path(
        "requisitions/me/<str:requisition_id>/submit",
        api.MySubmitView.as_view(),
        name="requisition-my-submit",
    ),
    path(
        "requisitions/me/<str:requisition_id>/cancel",
        api.MyCancelView.as_view(),
        name="requisition-my-cancel",
    ),
    path(
        "requisitions/me/<str:requisition_id>/resubmit",
        api.MyResubmitView.as_view(),
        name="requisition-my-resubmit",
    ),
    path(
        "requisitions/me/<str:requisition_id>/pdf",
        api.MyPdfView.as_view(),
        name="requisition-my-pdf",
    ),
    path(
        "requisitions/me/<str:requisition_id>/attachments",
        api.MyAttachView.as_view(),
        name="requisition-my-attach",
    ),
    path(
        "requisitions/me/<str:requisition_id>/comments",
        api.MyCommentView.as_view(),
        name="requisition-my-comment",
    ),
    path(
        "requisitions/reports/summary", api.ReportSummaryView.as_view(), name="requisition-report"
    ),
    path(
        "requisitions/reports/summary/export",
        api.ReportExportView.as_view(),
        name="requisition-report-export",
    ),
    path("requisitions", api.ListView.as_view(), name="requisitions"),
    path("requisitions/<str:requisition_id>", api.DetailView.as_view(), name="requisition"),
    path("requisitions/<str:requisition_id>/pdf", api.PdfView.as_view(), name="requisition-pdf"),
    path(
        "requisitions/<str:requisition_id>/comments",
        api.CommentView.as_view(),
        name="requisition-comment",
    ),
    path(
        "requisitions/<str:requisition_id>/fulfil",
        api.FulfilView.as_view(),
        name="requisition-fulfil",
    ),
]
