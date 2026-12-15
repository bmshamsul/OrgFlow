from django.urls import path

from orgflow.modules.jobs import api

urlpatterns = [
    path("jobs/failed", api.FailedJobListView.as_view(), name="jobs-failed"),
    path("jobs/failed/<str:job_id>/retry", api.FailedJobRetryView.as_view(), name="jobs-retry"),
]
