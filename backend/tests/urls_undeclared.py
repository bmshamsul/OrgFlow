"""A URLconf with undeclared routes: importing it must fail (route-declaration meta-test)."""

from django.http import HttpRequest, HttpResponse
from django.urls import path

from orgflow.modules.modules.interface import enforce_route_declarations
from tests.dummy_modules import views


def function_view(request: HttpRequest) -> HttpResponse:
    return HttpResponse("")


urlpatterns = [
    path("t/function", function_view),
    path("t/undeclared", views.Undeclared.as_view()),
    path("t/unknown-module", views.UnknownModule.as_view()),
    path("t/wrong-owner", views.WrongPermissionOwner.as_view()),
    path("t/no-gate", views.NoGate.as_view()),
]
enforce_route_declarations(urlpatterns)
