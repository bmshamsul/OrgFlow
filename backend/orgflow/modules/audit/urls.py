from django.urls import path

from orgflow.modules.audit import api

urlpatterns = [
    path("audit-entries", api.AuditEntryListView.as_view(), name="audit-entries"),
    path("login-events", api.LoginEventListView.as_view(), name="login-events"),
]
