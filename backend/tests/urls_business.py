"""Production routes plus a business-data route of the test module ``dummy_pay``."""

from django.urls import path
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.modules.modules.interface import (
    DeclaredAPIView,
    RequiresPermission,
    enforce_route_declarations,
)
from orgflow.urls import urlpatterns as production


class PayRuns(DeclaredAPIView):
    module = "dummy_pay"
    access = RequiresPermission("dummy_pay.run.view")

    def get(self, request: Request) -> Response:
        return Response({"runs": []})


urlpatterns = [*production, path("t/pay-runs", PayRuns.as_view())]
enforce_route_declarations(urlpatterns)
