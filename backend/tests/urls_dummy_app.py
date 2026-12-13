"""Production routes plus dummy module routes of every shape (P1-G availability tests)."""

from django.urls import path

from orgflow.modules.modules.interface import enforce_route_declarations
from orgflow.urls import urlpatterns as production
from tests.dummy_modules import views

urlpatterns = [
    *production,
    path("t/a/items", views.AList.as_view()),
    path("t/a/items/<str:item>", views.ADetail.as_view()),
    path("t/a/items/<str:item>/approve", views.AAction.as_view()),
    path("t/a/items/<str:item>/download", views.ADownload.as_view()),
    path("t/a/beta", views.ABeta.as_view()),
    path("t/b/items", views.BList.as_view()),
]
enforce_route_declarations(urlpatterns)
