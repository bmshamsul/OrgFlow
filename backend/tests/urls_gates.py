from django.urls import path

from orgflow.modules.modules.interface import enforce_route_declarations
from tests.dummy_modules import views

urlpatterns = [
    path("t/a/public", views.APublic.as_view()),
    path("t/a/authenticated", views.AAuthenticated.as_view()),
    path("t/a/permission", views.APermission.as_view()),
    path("t/a/beta", views.ABeta.as_view()),
    path("t/b/public", views.BPublic.as_view()),
    path("t/validate", views.Validate.as_view()),
    path("t/crash", views.Crash.as_view()),
    path("t/conflict", views.DomainConflict.as_view()),
]
enforce_route_declarations(urlpatterns)

handler404 = "orgflow.common.errors.handler404"
