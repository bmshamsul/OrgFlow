"""Constants and small helpers shared by the Performance services."""

from typing import Any

from orgflow.common.errors import ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor

MODULE = "performance"
CYCLES = "performance.cycles"
INCREMENTS = "performance.increments"

MANAGE = "performance.cycle.manage"
VIEW_ALL = "performance.review.view_all"
CONDUCT = "performance.review.conduct"
PROPOSE = "performance.increment.propose"

# The fixed rating scale (PO: 1 to 5 with labels).
SCALE: tuple[tuple[int, str], ...] = (
    (1, "Needs improvement"),
    (2, "Below expectations"),
    (3, "Meets expectations"),
    (4, "Exceeds expectations"),
    (5, "Outstanding"),
)
DEFAULT_COMPETENCIES = (
    "Job knowledge",
    "Quality of work",
    "Teamwork",
    "Communication",
    "Initiative",
)

SELF = "self"
MANAGER = "manager"
SIGNOFF = "signoff"
ACKNOWLEDGE = "acknowledge"
STEPS = (SELF, MANAGER, SIGNOFF, ACKNOWLEDGE)


def actor_of(user: Any) -> Actor:
    return Actor(user_id=user.pk) if user is not None else SYSTEM_ACTOR


def error(field_name: str, code: str, message: str) -> ValidationFailed:
    return ValidationFailed(details=[{"field": field_name, "code": code, "message": message}])
