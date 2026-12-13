"""Public interface of the ``modules`` platform service. Other modules import only from here."""

from orgflow.modules.modules.events import dispatch, publish, subscribe, unsubscribe
from orgflow.modules.modules.gates import (
    AUTHENTICATED,
    PUBLIC,
    SYSTEM,
    Access,
    AccessDeclaration,
    Authenticated,
    Consumer,
    ConsumerNotDeclared,
    GatePermission,
    JobSkipped,
    Public,
    RequiresPermission,
    check_consumer,
    declaration_of,
    ensure_enabled,
    module_task,
    requires_module,
)
from orgflow.modules.modules.registry import ModuleRegistry, RegistryError
from orgflow.modules.modules.routes import RouteDeclarationError, enforce_route_declarations
from orgflow.modules.modules.runtime import (
    PermissionChecker,
    current,
    install_permission_checker,
    override,
)
from orgflow.modules.modules.state import (
    DatabaseModuleStateProvider,
    InMemoryModuleStateProvider,
    ModuleStateProvider,
)
from orgflow.modules.modules.types import FeatureSpec, ModuleManifest, PermissionSpec
from orgflow.modules.modules.views import DeclaredAPIView

__all__ = [
    "AUTHENTICATED",
    "PUBLIC",
    "SYSTEM",
    "Access",
    "AccessDeclaration",
    "Authenticated",
    "Consumer",
    "ConsumerNotDeclared",
    "DatabaseModuleStateProvider",
    "DeclaredAPIView",
    "FeatureSpec",
    "GatePermission",
    "InMemoryModuleStateProvider",
    "JobSkipped",
    "ModuleManifest",
    "ModuleRegistry",
    "ModuleStateProvider",
    "PermissionChecker",
    "PermissionSpec",
    "Public",
    "RegistryError",
    "RequiresPermission",
    "RouteDeclarationError",
    "check_consumer",
    "declaration_of",
    "dispatch",
    "current",
    "enforce_route_declarations",
    "ensure_enabled",
    "install_permission_checker",
    "module_task",
    "override",
    "publish",
    "requires_module",
    "subscribe",
    "unsubscribe",
]
