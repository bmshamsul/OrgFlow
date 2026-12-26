"""One review through its steps: self review, manager review, optional sign-off, release by HR and
the employee's acknowledgement.

A step is saved as a draft as often as its author likes and submitted once. A submission is
immutable (append-only table, one row per step). Every transition happens with the review row
locked, so two clicks never submit a step twice and a release never races a submission.
"""

from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction

from orgflow.common import clock, inputs
from orgflow.common.errors import NotFound, PermissionDenied, StateInvalid
from orgflow.modules.accounts.interface import active_user_for_employee, resolve
from orgflow.modules.audit.interface import record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.people.interface import employee as find_employee
from orgflow.modules.people.interface import manager_chain
from orgflow.modules.performance import notices, policies
from orgflow.modules.performance.config import (
    ACKNOWLEDGE,
    CONDUCT,
    CYCLES,
    MANAGER,
    MODULE,
    SCALE,
    SELF,
    SIGNOFF,
    STEPS,
    actor_of,
    error,
)
from orgflow.modules.performance.models import (
    Review,
    ReviewCycle,
    ReviewDraft,
    ReviewSubmission,
)

# The fields a step accepts, and the status in which it may be written.
ALLOWED: dict[str, set[str]] = {
    SELF: {"ratings", "comments", "goals"},
    MANAGER: {"ratings", "comments", "overall_rating"},
    SIGNOFF: {"comments"},
    ACKNOWLEDGE: {"agree", "comments"},
}
STATUS_OF_STEP = {
    SELF: Review.Status.SELF_REVIEW,
    MANAGER: Review.Status.MANAGER_REVIEW,
    SIGNOFF: Review.Status.SIGNOFF,
    ACKNOWLEDGE: Review.Status.RELEASED,
}
RATING_LIMIT = range(1, len(SCALE) + 1)


def get_review(review_id: Any, *, lock: bool = False) -> Review | None:
    queryset = Review.objects.select_related(
        "cycle", "employee", "employee__department", "manager", "signoff_by"
    )
    if lock:
        queryset = queryset.select_for_update(of=("self",))
    try:
        return queryset.filter(pk=review_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _rating(raw: Any, name: str) -> int:
    if isinstance(raw, bool) or not isinstance(raw, int) or raw not in RATING_LIMIT:
        raise error(name, "INVALID", "Rate from 1 to 5.")
    return raw


def _parse(
    step: str, data: Mapping[str, Any], cycle: ReviewCycle, *, final: bool
) -> dict[str, Any]:
    unknown = set(data) - ALLOWED[step]
    if unknown:
        raise error(sorted(unknown)[0], "UNKNOWN", "This field is not accepted for this step.")
    out: dict[str, Any] = {}
    if "ratings" in ALLOWED[step]:
        known = {str(c.pk): c for c in cycle.competencies.all()}
        raw = data.get("ratings", [])
        if not isinstance(raw, list):
            raise error("ratings", "INVALID", "Give a list of ratings.")
        rows: dict[str, dict[str, Any]] = {}
        for index, item in enumerate(raw):
            if not isinstance(item, Mapping) or set(item) - {
                "competency_id",
                "rating",
                "comment",
                "name",
            }:
                raise error(
                    f"ratings.{index}", "INVALID", "Give a competency, a rating and a note."
                )
            key = str(inputs.uuid_of(item.get("competency_id"), f"ratings.{index}.competency_id"))
            if key not in known:
                raise error(
                    f"ratings.{index}.competency_id",
                    "INVALID",
                    "This is not one of the competencies.",
                )
            if key in rows:
                raise error(f"ratings.{index}.competency_id", "DUPLICATE", "Rated twice.")
            rating = item.get("rating")
            rows[key] = {
                "competency_id": key,
                "name": known[key].name,
                "rating": None
                if rating in (None, "")
                else _rating(rating, f"ratings.{index}.rating"),
                "comment": inputs.block(item, "comment", limit=1000),
            }
        if final:
            for key, competency in known.items():
                if key not in rows or rows[key]["rating"] is None:
                    raise error("ratings", "REQUIRED", f"Rate {competency.name}.")
        out["ratings"] = [rows[str(c.pk)] for c in cycle.competencies.all() if str(c.pk) in rows]
    if "comments" in ALLOWED[step]:
        out["comments"] = inputs.block(data, "comments", limit=4000)
    if "goals" in ALLOWED[step]:
        out["goals"] = inputs.block(data, "goals", limit=4000)
    if "overall_rating" in ALLOWED[step]:
        raw_overall = data.get("overall_rating")
        if raw_overall in (None, ""):
            if final:
                raise error("overall_rating", "REQUIRED", "Give an overall rating from 1 to 5.")
            out["overall_rating"] = None
        else:
            out["overall_rating"] = _rating(raw_overall, "overall_rating")
    if "agree" in ALLOWED[step]:
        agree = data.get("agree")
        if agree is None and final:
            raise error("agree", "REQUIRED", "Say whether you agree.")
        if agree is not None and not isinstance(agree, bool):
            raise error("agree", "INVALID", "Must be true or false.")
        out["agree"] = agree
    return out


def may_review(account: Any, review: Review) -> bool:
    """Is ``account`` above the person in the reporting line, or does the scope of
    ``performance.review.conduct`` reach them? Being named on a review is not enough: the person
    may have moved teams since (F7)."""
    employee_id = getattr(account, "employee_id", None)
    if employee_id is not None and employee_id in manager_chain(review.employee_id):
        return True
    return resolve(account, CONDUCT).contains_employee(review.employee)


def _writer(user: Any, review: Review, step: str) -> None:
    """404 for a stranger, 403 for someone who may read but is not the person for this step."""
    found = policies.rights(user, review)
    if not found.involved:
        raise NotFound("Review not found.")
    allowed = {
        SELF: found.employee,
        MANAGER: found.manager,
        SIGNOFF: found.signoff,
        ACKNOWLEDGE: found.employee,
    }[step]
    if not allowed:
        raise PermissionDenied("This step is not yours to write.")
    if step in (MANAGER, SIGNOFF) and not may_review(user, review):
        raise PermissionDenied(
            "You are no longer above this person in the reporting line. "
            "Ask HR to choose a reviewer."
        )


def _check_open(review: Review, step: str) -> None:
    if review.status != STATUS_OF_STEP[step]:
        raise StateInvalid("This step is not waiting for you now.")
    if step != ACKNOWLEDGE and review.cycle.status != ReviewCycle.Status.OPEN:
        raise StateInvalid("This review cycle is closed.")


def _step(raw: str) -> str:
    if raw not in STEPS:
        raise NotFound("Review step not found.")
    return raw


@requires_module(MODULE, CYCLES)
@transaction.atomic
def save_draft(review_id: Any, step: str, data: Mapping[str, Any], *, user: Any) -> ReviewDraft:
    step = _step(step)
    review = get_review(review_id, lock=True)
    if review is None:
        raise NotFound("Review not found.")
    _writer(user, review, step)
    _check_open(review, step)
    parsed = _parse(step, data, review.cycle, final=False)
    draft, _ = ReviewDraft.objects.update_or_create(
        review=review, step=step, defaults={"author": user, "data": parsed}
    )
    return draft


def draft_of(review: Review, user: Any, step: str) -> ReviewDraft | None:
    return ReviewDraft.objects.filter(review=review, step=step, author=user).first()


@requires_module(MODULE, CYCLES)
@transaction.atomic
def submit(review_id: Any, step: str, data: Mapping[str, Any], *, user: Any) -> Review:
    step = _step(step)
    review = get_review(review_id, lock=True)
    if review is None:
        raise NotFound("Review not found.")
    _writer(user, review, step)
    _check_open(review, step)
    source = data
    if not data:
        saved = draft_of(review, user, step)
        source = saved.data if saved is not None else {}
    parsed = _parse(step, source, review.cycle, final=True)
    employee = user.employee
    ReviewSubmission.objects.create(
        review=review,
        step=step,
        author=user,
        author_name=employee.full_name if employee is not None else user.email,
        ratings=parsed.get("ratings", []),
        overall_rating=parsed.get("overall_rating"),
        comments=parsed.get("comments", ""),
        goals=parsed.get("goals", ""),
        agree=parsed.get("agree"),
    )
    ReviewDraft.objects.filter(review=review, step=step).delete()
    review.reminded_step = ""
    if step == SELF:
        review.status = Review.Status.MANAGER_REVIEW
    elif step == MANAGER:
        has_signoff = review.cycle.skip_level and review.signoff_by_id is not None
        review.status = Review.Status.SIGNOFF if has_signoff else Review.Status.READY
    elif step == SIGNOFF:
        review.status = Review.Status.READY
    else:
        review.status = Review.Status.ACKNOWLEDGED
        review.acknowledged_at = clock.now()
    review.save()
    record(
        module=MODULE,
        action=f"review.{step}_submit" if step != ACKNOWLEDGE else "review.acknowledge",
        entity_type="performance.review",
        entity_id=review.pk,
        actor=actor_of(user),
        after={"cycle": str(review.cycle_id), "employee": str(review.employee_id), "step": step},
    )
    _after_submit(review, step, parsed)
    return review


def _after_submit(review: Review, step: str, parsed: Mapping[str, Any]) -> None:
    name = review.employee_name
    cycle = review.cycle.name
    if step == SELF:
        if review.manager_id is not None:
            notices.tell(
                [notices.account_of(review.manager_id)],
                review,
                kind="performance.manager_turn",
                title=f"{name} has finished the self review",
                body=f"Your review of {name} for {cycle} is next.",
            )
        else:
            notices.tell(
                notices.hr_of(review),
                review,
                kind="performance.reviewer_needed",
                title=f"Choose a reviewer for {name}",
                body=f"{name} has no line manager in {cycle}.",
            )
    elif step == MANAGER and review.status == Review.Status.SIGNOFF:
        notices.tell(
            [notices.account_of(review.signoff_by_id)],
            review,
            kind="performance.signoff_turn",
            title=f"Sign-off needed for {name}",
            body=f"The manager review of {name} for {cycle} is done.",
        )
    elif review.status == Review.Status.READY:
        notices.tell(
            notices.hr_of(review),
            review,
            kind="performance.ready",
            title=f"The review of {name} is complete",
            body=f"It can be released to {name}.",
        )
    elif step == ACKNOWLEDGE and parsed.get("agree") is False:
        notices.tell(
            notices.hr_of(review),
            review,
            kind="performance.disagreed",
            title=f"{name} did not agree with the review",
            body=f"See the comments on the {cycle} review.",
        )


def _hr_only(user: Any) -> None:
    if not policies.manages(user):
        raise PermissionDenied()


@requires_module(MODULE, CYCLES)
@transaction.atomic
def release(review_id: Any, *, user: Any) -> Review:
    _hr_only(user)
    review = get_review(review_id, lock=True)
    if review is None:
        raise NotFound("Review not found.")
    if review.cycle.status != ReviewCycle.Status.OPEN:
        raise StateInvalid("This review cycle is closed.")
    if review.status != Review.Status.READY:
        raise StateInvalid("Only a complete review can be released.")
    _release(review, user)
    return review


def _release(review: Review, user: Any) -> None:
    review.status = Review.Status.RELEASED
    review.released_at = clock.now()
    review.save()
    record(
        module=MODULE,
        action="review.release",
        entity_type="performance.review",
        entity_id=review.pk,
        actor=actor_of(user),
        after={"cycle": str(review.cycle_id), "employee": str(review.employee_id)},
    )
    notices.tell(
        [notices.account_of(review.employee_id)],
        review,
        kind="performance.released",
        title=f"Your review for {review.cycle.name} is ready",
        body="Please read it and say whether you agree.",
    )


@requires_module(MODULE, CYCLES)
@transaction.atomic
def release_cycle(cycle_id: Any, *, user: Any) -> int:
    """Release every complete review of an open cycle; returns how many."""
    _hr_only(user)
    cycle = ReviewCycle.objects.select_for_update(of=("self",)).filter(pk=cycle_id).first()
    if cycle is None:
        raise NotFound("Review cycle not found.")
    if cycle.status != ReviewCycle.Status.OPEN:
        raise StateInvalid("This review cycle is not open.")
    ready = list(
        Review.objects.select_for_update(of=("self",))
        .select_related("cycle", "employee")
        .filter(cycle=cycle, status=Review.Status.READY)
    )
    for review in ready:
        _release(review, user)
    return len(ready)


def _eligible(review: Review, employee_id: Any, name: str) -> Any:
    person = find_employee(employee_id)
    if person is None:
        raise error(name, "INVALID", "Choose an active employee.")
    if person.pk == review.employee_id:
        raise error(name, "INVALID", "Nobody reviews themselves.")
    account = active_user_for_employee(person.pk)
    if account is None:
        raise error(name, "NO_ACCOUNT", f"{person.full_name} has no account to review with.")
    if not may_review(account, review):
        raise error(
            name,
            "NOT_ALLOWED",
            f"{person.full_name} is not above this person and may not review them.",
        )
    return person


@requires_module(MODULE, CYCLES)
@transaction.atomic
def set_reviewer(review_id: Any, data: Mapping[str, Any], *, user: Any) -> Review:
    """HR picks (or replaces) the manager, and the sign-off person when the cycle has that step."""
    _hr_only(user)
    unknown = set(data) - {"manager_id", "signoff_id"}
    if unknown or not data:
        raise error(sorted(unknown)[0] if unknown else "manager_id", "INVALID", "Give a reviewer.")
    review = get_review(review_id, lock=True)
    if review is None:
        raise NotFound("Review not found.")
    cycle = review.cycle
    if cycle.status != ReviewCycle.Status.OPEN:
        raise StateInvalid("This review cycle is closed.")
    before = {
        "manager": str(review.manager_id) if review.manager_id else None,
        "signoff": str(review.signoff_by_id) if review.signoff_by_id else None,
    }
    new_manager = new_signoff = None
    if "manager_id" in data:
        if review.status not in (Review.Status.SELF_REVIEW, Review.Status.MANAGER_REVIEW):
            raise StateInvalid("The manager step is already finished.")
        if data["manager_id"] in (None, ""):
            raise error("manager_id", "REQUIRED", "Choose a reviewer.")
        new_manager = _eligible(
            review, inputs.uuid_of(data["manager_id"], "manager_id"), "manager_id"
        )
        review.manager = new_manager
    if "signoff_id" in data:
        if not cycle.skip_level:
            raise error("signoff_id", "INVALID", "This cycle has no sign-off step.")
        if review.status not in (
            Review.Status.SELF_REVIEW,
            Review.Status.MANAGER_REVIEW,
            Review.Status.SIGNOFF,
        ):
            raise StateInvalid("The sign-off step is already finished.")
        if data["signoff_id"] in (None, ""):
            review.signoff_by = None
        else:
            new_signoff = _eligible(
                review, inputs.uuid_of(data["signoff_id"], "signoff_id"), "signoff_id"
            )
            review.signoff_by = new_signoff
    if review.manager_id and review.manager_id == review.signoff_by_id:
        raise error("signoff_id", "INVALID", "The manager and the sign-off cannot be one person.")
    if review.status == Review.Status.SIGNOFF and review.signoff_by_id is None:
        raise StateInvalid("Choose a sign-off person; the review waits for one.")
    review.reminded_step = ""
    review.save()
    record(
        module=MODULE,
        action="review.reviewer_change",
        entity_type="performance.review",
        entity_id=review.pk,
        actor=actor_of(user),
        before=before,
        after={
            "manager": str(review.manager_id) if review.manager_id else None,
            "signoff": str(review.signoff_by_id) if review.signoff_by_id else None,
        },
    )
    if new_manager is not None and review.status == Review.Status.MANAGER_REVIEW:
        notices.tell(
            [notices.account_of(new_manager.pk)],
            review,
            kind="performance.manager_turn",
            title=f"Please review {review.employee_name}",
            body=f"HR chose you as the reviewer for {cycle.name}.",
        )
    if new_signoff is not None and review.status == Review.Status.SIGNOFF:
        notices.tell(
            [notices.account_of(new_signoff.pk)],
            review,
            kind="performance.signoff_turn",
            title=f"Sign-off needed for {review.employee_name}",
            body=f"HR chose you for the {cycle.name} sign-off.",
        )
    return review
