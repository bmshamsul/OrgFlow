from typing import Any

from orgflow.modules.modules.interface import current

LOGO_PURPOSE = "printing.logo"
OWNER_TYPE = "printing.design"
MANAGE = "printing.design.manage"
MAX_LOGO_BYTES = 2 * 1024 * 1024


def holds(user: Any) -> bool:
    return current().permissions.has_permission(user, MANAGE)


def can_read_logo(user: Any, owner_type: str, owner_id: str) -> bool:
    return owner_type == OWNER_TYPE and holds(user)


def can_attach_logo(user: Any, owner_type: str, owner_id: str) -> bool:
    return owner_type == OWNER_TYPE and holds(user)
