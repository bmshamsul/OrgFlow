"""Base class for every OrgFlow API view."""

from typing import ClassVar

from rest_framework.views import APIView

from orgflow.modules.modules.gates import AccessDeclaration, GatePermission


class DeclaredAPIView(APIView):
    """Subclasses set ``module``, ``access`` and optionally ``feature``.

    The route check rejects views that do not declare them or that drop ``GatePermission``."""

    module: ClassVar[str]
    feature: ClassVar[str | None] = None
    access: ClassVar[AccessDeclaration]
    allowed_with_pending_password_change: ClassVar[bool] = False
    permission_classes = [GatePermission]
