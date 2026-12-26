"""Event handlers of the accounts module."""

from __future__ import annotations

import logging
import uuid
from collections.abc import Mapping
from typing import Any

from orgflow.common.errors import DependencyViolation, StateInvalid
from orgflow.modules.accounts import services
from orgflow.modules.accounts.models import User
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record

logger = logging.getLogger(__name__)


def on_employee_changed(payload: Mapping[str, Any]) -> None:
    """A person whose employment ended loses the sign-in account that belongs to them.

    The account is deactivated and every session and token is revoked; the event
    ``accounts.user_deactivated`` then re-routes its open approval steps. An offboarding keeps the
    account for a day on purpose (``keep_account``). Until then the account holds only own-data
    rights (see ``authorization._grants_by_code``).

    The last active Owner or Administrator cannot be deactivated (BR-25). That refusal is a
    security audit entry and the account stays."""
    if payload.get("change") != "deactivated" or payload.get("keep_account"):
        return
    user = User.objects.filter(employee_id=payload["employee_id"], is_active=True).first()
    if user is None:
        return
    raw = payload.get("actor_id")
    actor = Actor(user_id=uuid.UUID(str(raw))) if raw else SYSTEM_ACTOR
    try:
        services.deactivate_user(user.pk, actor=actor)
    except (DependencyViolation, StateInvalid) as exc:
        logger.warning("account of a former employee kept: %s", exc)
        record(
            module="accounts",
            action="user.deactivate_refused",
            entity_type="accounts.user",
            entity_id=user.pk,
            actor=actor,
            context={"reason": "employee_left", "detail": str(exc)},
            security=True,
        )
