from django.urls import path

from orgflow.modules.files import api

urlpatterns = [
    path("files", api.FileUploadView.as_view(), name="file-upload"),
    path("files/<str:file_id>/view", api.FileViewView.as_view(), name="file-view"),
    path("files/<str:file_id>", api.FileDownloadView.as_view(), name="file-download"),
]
