from django.urls import path

from orgflow.modules.modules import api

urlpatterns = [
    path("reports", api.ReportListView.as_view(), name="reports"),
    path("modules", api.ModuleListView.as_view(), name="modules"),
    path("modules/<str:key>/enable", api.ModuleEnableView.as_view(), name="module-enable"),
    path("modules/<str:key>/disable", api.ModuleDisableView.as_view(), name="module-disable"),
    path("features/<str:key>/enable", api.FeatureEnableView.as_view(), name="feature-enable"),
    path("features/<str:key>/disable", api.FeatureDisableView.as_view(), name="feature-disable"),
]
