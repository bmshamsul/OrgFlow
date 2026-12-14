"""Public interface of the ``accounts`` core capability (authentication part, P1-E)."""

from orgflow.modules.accounts.access import (
    acting_user,
    actor,
    has,
    in_scope_or_404,
    require_all,
    require_scope,
    scope,
)
from orgflow.modules.accounts.authorization import ScopeSet, holders_reaching, resolve
from orgflow.modules.accounts.models import LoginEvent, User
from orgflow.modules.accounts.selectors import (
    LOGIN_OUTCOMES,
    active_user_for_employee,
    active_user_ids,
    active_users_by_ids,
    active_users_holding,
    active_users_with_role,
    login_events,
    role_grants_permission,
    role_is_administrator,
    role_labels,
    user_exists,
    user_labels,
)
from orgflow.modules.accounts.services import (
    AdminReset,
    CreatedUser,
    admin_reset_password,
    create_user,
    deactivate_user,
    link_employee,
    reactivate_user,
    self_service_reset_available,
)
from orgflow.modules.accounts.sessions import revoke_all

__all__ = [
    "LOGIN_OUTCOMES",
    "AdminReset",
    "active_user_for_employee",
    "active_user_ids",
    "active_users_by_ids",
    "active_users_holding",
    "active_users_with_role",
    "holders_reaching",
    "role_grants_permission",
    "role_is_administrator",
    "role_labels",
    "user_exists",
    "user_labels",
    "LoginEvent",
    "login_events",
    "ScopeSet",
    "acting_user",
    "actor",
    "has",
    "in_scope_or_404",
    "require_all",
    "require_scope",
    "resolve",
    "scope",
    "CreatedUser",
    "User",
    "admin_reset_password",
    "create_user",
    "deactivate_user",
    "link_employee",
    "reactivate_user",
    "revoke_all",
    "self_service_reset_available",
]
