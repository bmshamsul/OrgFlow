"""Production routes plus one authenticated test route (forced password change tests)."""

from django.urls import path
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.modules.modules.interface import (
    AUTHENTICATED,
    SYSTEM,
    DeclaredAPIView,
    enforce_route_declarations,
)
from orgflow.urls import urlpatterns as production


class AuthenticatedProbe(DeclaredAPIView):
    module = SYSTEM
    access = AUTHENTICATED

    def get(self, request: Request) -> Response:
        return Response({"ok": True})


urlpatterns = [*production, path("t/system/authenticated", AuthenticatedProbe.as_view())]
enforce_route_declarations(urlpatterns)
