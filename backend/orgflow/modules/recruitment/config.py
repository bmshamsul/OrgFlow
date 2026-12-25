"""Constants, the settings row and small helpers shared by the Recruitment services."""

import datetime as dt
import re
import uuid
from decimal import Decimal, InvalidOperation
from typing import Any
from zoneinfo import ZoneInfo

from django.db import transaction

from orgflow.common import clock
from orgflow.common.errors import ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor
from orgflow.modules.organization.interface import get_organization
from orgflow.modules.recruitment.models import EMPLOYMENT_TYPES, RecruitmentSettings

MODULE = "recruitment"
POSITIONS = "recruitment.positions"
OPENINGS = "recruitment.openings"
CANDIDATES = "recruitment.candidates"
INTERVIEWS = "recruitment.interviews"
CAREERS = "recruitment.careers"
SUBJECT = "recruitment.position_request"
PURPOSE = "recruitment.cv"
OFFER_KIND = "recruitment.offer_letter"

REQUEST = "recruitment.position.request"
APPROVE = "recruitment.position.approve"
MANAGE = "recruitment.hiring.manage"
INTERVIEW = "recruitment.interview.conduct"
ADDON = "recruitment.addon.manage"

DEFAULT_STAGES: list[dict[str, str]] = [
    {"name": "Applied", "kind": "applied"},
    {"name": "Screening", "kind": "screening"},
    {"name": "Interview", "kind": "interview"},
    {"name": "Offer", "kind": "offer"},
    {"name": "Hired", "kind": "hired"},
    {"name": "Rejected", "kind": "rejected"},
]
REQUIRED_KINDS = ("applied", "hired", "rejected")
DEFAULT_CRITERIA = ["Experience", "Skills", "Communication", "Culture fit"]
SEARCH_LIMIT = 100


def actor_of(user: Any) -> Actor:
    return Actor(user_id=user.pk) if user is not None else SYSTEM_ACTOR


def error(field_name: str, code: str, message: str) -> dict[str, str]:
    return {"field": field_name, "code": code, "message": message}


def today() -> dt.date:
    try:
        zone = ZoneInfo(get_organization().timezone)
    except Exception:
        zone = ZoneInfo("UTC")
    return clock.now().astimezone(zone).date()


def settings_row() -> RecruitmentSettings:
    row = RecruitmentSettings.objects.filter(key="main").first()
    if row is None:
        with transaction.atomic():
            row, _ = RecruitmentSettings.objects.get_or_create(
                key="main",
                defaults={"stages": DEFAULT_STAGES, "criteria": DEFAULT_CRITERIA},
            )
    return row


def money(raw: Any, name: str) -> Decimal | None:
    if raw in (None, ""):
        return None
    try:
        value = Decimal(str(raw))
    except (InvalidOperation, ValueError):
        raise ValidationFailed(details=[error(name, "INVALID", "Enter an amount.")]) from None
    if not value.is_finite() or value < 0 or value > Decimal("99999999999.99"):
        raise ValidationFailed(details=[error(name, "INVALID", "Enter an amount.")])
    return value.quantize(Decimal("0.01"))


def currency_of(raw: Any, name: str = "currency") -> str:
    if raw in (None, ""):
        return ""
    if not isinstance(raw, str) or not re.fullmatch(r"[A-Za-z]{3}", raw):
        raise ValidationFailed(
            details=[error(name, "INVALID", "Use a three-letter currency code, for example BDT.")]
        )
    return raw.upper()


def employment_type(raw: Any, default: str = "full_time") -> str:
    value = raw or default
    if value not in EMPLOYMENT_TYPES:
        raise ValidationFailed(
            details=[error("employment_type", "INVALID", "Choose a type from the list.")]
        )
    return str(value)


def uuid_or_none(raw: Any) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(raw))
    except (ValueError, TypeError):
        return None
