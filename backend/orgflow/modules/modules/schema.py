"""OpenAPI generation recording each operation's module, feature and access."""

from typing import Any

from drf_spectacular.openapi import AutoSchema

from orgflow.modules.modules.gates import Public, RequiresPermission, declaration_of


class DeclaredAutoSchema(AutoSchema):
    def get_operation(self, *args: Any, **kwargs: Any) -> dict[str, Any] | None:
        operation = super().get_operation(*args, **kwargs)
        if operation is None:
            return None
        declaration = declaration_of(type(self.view))
        access = declaration.for_method(self.method)
        operation["x-orgflow-module"] = declaration.module
        if declaration.feature:
            operation["x-orgflow-feature"] = declaration.feature
        if isinstance(access, RequiresPermission):
            operation["x-orgflow-access"] = f"permission:{access.code}"
        else:
            operation["x-orgflow-access"] = (
                "public" if isinstance(access, Public) else "authenticated"
            )
        return operation
