from django.urls import path

from orgflow.health import HealthView

urlpatterns = [
    path("api/v1/health", HealthView.as_view(), name="health"),
]
