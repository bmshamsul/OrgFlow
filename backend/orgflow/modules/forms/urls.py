from django.urls import path

from orgflow.modules.forms import api

urlpatterns = [
    path("forms", api.FormsView.as_view(), name="forms"),
    path("forms/access-levels", api.AccessLevelsView.as_view(), name="forms-access-levels"),
    path("forms/open", api.OpenFormsView.as_view(), name="forms-open"),
    path("forms/open/<str:form_id>", api.OpenFormView.as_view(), name="form-open"),
    path("forms/me/submissions", api.MySubmissionsView.as_view(), name="forms-my-submissions"),
    path(
        "forms/me/submissions/<str:submission_id>",
        api.MySubmissionView.as_view(),
        name="forms-my-submission",
    ),
    path(
        "forms/me/submissions/<str:submission_id>/cancel",
        api.MySubmissionCancelView.as_view(),
        name="forms-my-submission-cancel",
    ),
    path("forms/submissions", api.SubmissionsView.as_view(), name="forms-submissions"),
    path(
        "forms/submissions/export",
        api.SubmissionsExportView.as_view(),
        name="forms-submissions-export",
    ),
    path(
        "forms/submissions/<str:submission_id>",
        api.SubmissionView.as_view(),
        name="forms-submission",
    ),
    path("forms/<str:form_id>", api.FormDetailView.as_view(), name="form"),
]
