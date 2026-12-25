"""What the public careers page needs: the openings anyone may read and the application anyone may
send. Everything here assumes an anonymous visitor, so every input is checked strictly and the
answers never tell a visitor anything about people or records they were not shown."""

import datetime as dt
from collections.abc import Mapping
from typing import Any

from django.db import IntegrityError, transaction
from django.db.models import Q, QuerySet
from rest_framework import exceptions as drf

from orgflow.common import clock
from orgflow.common.errors import NotFound, PayloadTooLarge, ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR, record
from orgflow.modules.files.interface import upload_public
from orgflow.modules.modules.interface import ensure_enabled, requires_module
from orgflow.modules.organization.interface import get_organization
from orgflow.modules.recruitment import candidates, config
from orgflow.modules.recruitment.config import CAREERS, MODULE, PURPOSE, error
from orgflow.modules.recruitment.models import Candidate, JobOpening

# Most applications one opening accepts per hour from everybody together: a flood from many
# addresses (which the per-address limit cannot see) stops here.
OPENING_HOURLY_CAP = 100
SEARCH_MAX = 100
MAX_CV_BYTES = 10 * 1024 * 1024
CONSENT_VALUES = ("true", "on", "1", "yes")


def organization_name() -> str:
    return get_organization().name


def published() -> QuerySet[JobOpening]:
    return JobOpening.objects.filter(status=JobOpening.Status.PUBLISHED).select_related(
        "department", "branch"
    )


def open_openings(q: str = "") -> QuerySet[JobOpening]:
    """Published openings that still accept applications."""
    today = config.today()
    queryset = published().filter(Q(closing_date__isnull=True) | Q(closing_date__gte=today))
    term = q.strip()[:SEARCH_MAX]
    if term:
        queryset = queryset.filter(
            Q(title__icontains=term)
            | Q(department__name__icontains=term)
            | Q(branch__name__icontains=term)
            | Q(location_text__icontains=term)
        )
    return queryset.order_by("-published_at", "title")[:100]


def find_published(slug: str) -> JobOpening | None:
    if not isinstance(slug, str) or not slug or len(slug) > 80:
        return None
    return published().filter(slug=slug).first()


def accepts(opening: JobOpening) -> bool:
    return opening.closing_date is None or opening.closing_date >= config.today()


def pay_text(opening: JobOpening) -> str:
    """The range, only when HR ticked "show salary range"."""
    if not opening.show_salary or (opening.salary_min is None and opening.salary_max is None):
        return ""
    figures = " – ".join(f"{v:,.2f}" for v in (opening.salary_min, opening.salary_max) if v)
    return f"{figures} {opening.currency}".strip()


def listing(opening: JobOpening) -> dict[str, Any]:
    return {
        "slug": opening.slug,
        "title": opening.title,
        "department": opening.department.name,
        "office": opening.branch.name if opening.branch else "",
        "location": opening.location_text,
        "employment_type": opening.employment_type,
        "closing_date": opening.closing_date,
        "published_on": opening.published_at.date() if opening.published_at else None,
    }


def detail(opening: JobOpening) -> dict[str, Any]:
    return {
        **listing(opening),
        "description": opening.description,
        "requirements": opening.requirements,
        "salary_range": pay_text(opening),
        "accepting": accepts(opening),
    }


def _consent(data: Mapping[str, Any]) -> None:
    raw = data.get("consent")
    if not isinstance(raw, str) or raw.strip().lower() not in CONSENT_VALUES:
        raise ValidationFailed(
            details=[
                error(
                    "consent",
                    "REQUIRED",
                    "Please agree that we may keep your details for this application.",
                )
            ]
        )


def _hourly_cap(opening: JobOpening) -> None:
    since = clock.now() - dt.timedelta(hours=1)
    if (
        Candidate.objects.filter(
            opening=opening, source="careers_page", created_at__gte=since
        ).count()
        >= OPENING_HOURLY_CAP
    ):
        raise drf.Throttled(wait=600)


@requires_module(MODULE, CAREERS)
def apply(slug: str, data: Mapping[str, Any], files: Any) -> JobOpening:
    """Take one application. Returns the opening. A repeat from the same address, and a form with
    the hidden field filled in, are answered exactly like a new application and store nothing."""
    ensure_enabled(MODULE, config.CANDIDATES)
    opening = find_published(slug)
    if opening is None or not accepts(opening):
        raise NotFound("This opening is not available.")
    if str(data.get("website") or "").strip():
        return opening  # a bot filled the hidden field: pretend, store nothing
    _consent(data)
    person = candidates.clean_person(data)
    sent = files.getlist("cv") if hasattr(files, "getlist") else []
    if len(sent) != 1 or set(files.keys()) - {"cv"}:
        raise ValidationFailed(details=[error("cv", "REQUIRED", "Attach your CV (one file).")])
    cv = sent[0]
    if cv.size > MAX_CV_BYTES:
        raise PayloadTooLarge("The file is larger than the allowed size of 10 MB.")
    _hourly_cap(opening)
    if Candidate.objects.filter(
        opening=opening, email=person["email"], anonymized_at__isnull=True
    ).exists():
        return opening
    try:
        with transaction.atomic():
            made = candidates.build(opening, person, source="careers_page", consent=True)
            upload_public(
                purpose=PURPOSE,
                filename=getattr(cv, "name", "") or "cv",
                content=cv,
                owner_module=MODULE,
                owner_type=candidates.OWNER_TYPE,
                owner_id=made.pk,
            )
            record(
                module=MODULE,
                action="candidate.apply",
                entity_type=candidates.ENTITY,
                entity_id=made.pk,
                actor=SYSTEM_ACTOR,
                after={"opening": str(opening.pk), "source": "careers_page"},
                context={"public": True},
            )
    except IntegrityError:
        return opening  # the same address applied at the same moment
    candidates.notify_new_application(made)
    return opening
