from django.urls import path

from orgflow.modules.printing import api

urlpatterns = [
    path("printing/design", api.DesignView.as_view(), name="printing-design"),
    path("printing/design/reset", api.DesignResetView.as_view(), name="printing-design-reset"),
    path("printing/design/logo", api.LogoView.as_view(), name="printing-logo"),
    path("printing/design/versions", api.VersionListView.as_view(), name="printing-versions"),
    path("printing/preview", api.PreviewView.as_view(), name="printing-preview"),
    path("printing/kinds", api.KindListView.as_view(), name="printing-kinds"),
]
