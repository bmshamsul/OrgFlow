from django.urls import path

from orgflow.modules.documents import api

urlpatterns = [
    path("documents/folders", api.FolderListView.as_view(), name="documents-folders"),
    path(
        "documents/folders/<str:folder_id>", api.FolderDetailView.as_view(), name="documents-folder"
    ),
    path(
        "documents/folders/<str:folder_id>/access",
        api.FolderAccessView.as_view(),
        name="documents-folder-access",
    ),
    path(
        "documents/folders/<str:folder_id>/documents",
        api.FolderDocumentsView.as_view(),
        name="documents-folder-documents",
    ),
    path("documents/search", api.SearchView.as_view(), name="documents-search"),
    path(
        "documents/documents/<str:document_id>",
        api.DocumentDetailView.as_view(),
        name="documents-document",
    ),
    path(
        "documents/documents/<str:document_id>/versions",
        api.DocumentVersionsView.as_view(),
        name="documents-versions",
    ),
    path(
        "documents/documents/<str:document_id>/view",
        api.DocumentViewView.as_view(),
        name="documents-view",
    ),
    path(
        "documents/documents/<str:document_id>/download",
        api.DocumentDownloadView.as_view(),
        name="documents-download",
    ),
]
