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
    # A holder of a sensitive level must set up two-step sign-in first when the organization
    # requires it; only the views that allow it work until then.
    allowed_with_pending_two_step: ClassVar[bool] = False
    permission_classes = [GatePermission]
