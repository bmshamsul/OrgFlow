"""Permission audit 2026-12-26, F7: ``performance.review.conduct`` is enforced by its scope when a
reviewer is chosen, and the reviewer is checked again when they write their step."""

import pytest

from orgflow.modules.people import interface as people
from tests.perf_world import PerfWorld, V

pytestmark = pytest.mark.django_db


def error_code(response: object) -> str:
    return str(response.json()["error"]["details"][0]["code"])  # type: ignore[attr-defined]


def test_the_right_to_review_reaches_only_the_people_in_its_scope(pf: PerfWorld) -> None:
    pf.cycle()
    review = pf.review("alice")
    url = f"{V}performance/reviews/{review.pk}/reviewer"
    hr = pf.client("bob")
    pf.grant("fin", ("performance.review.conduct", "reports"))  # Fin has nobody reporting to them
    refused = hr.post(url, {"manager_id": str(pf.emp("fin").pk)}, format="json")
    assert refused.status_code == 400 and error_code(refused) == "NOT_ALLOWED"
    assert pf.review("alice").manager_id is None


def test_a_wider_right_is_accepted_and_the_choice_list_follows_the_person_reviewed(
    pf: PerfWorld,
) -> None:
    pf.cycle()
    review = pf.review("alice")
    pf.grant("fin", ("performance.review.conduct", "organization"))
    pf.grant("carol", ("performance.review.conduct", "reports"))  # reaches Dina, not Alice
    hr = pf.client("bob")
    everyone = {r["name"] for r in hr.get(f"{V}performance/reviewers").json()["results"]}
    assert everyone == {"Fin", "Carol"}
    for_alice = hr.get(f"{V}performance/reviewers?review_id={review.pk}").json()["results"]
    assert [r["name"] for r in for_alice] == ["Fin"]
    ok = hr.post(
        f"{V}performance/reviews/{review.pk}/reviewer",
        {"manager_id": str(pf.emp("fin").pk)},
        format="json",
    )
    assert ok.status_code == 200


def test_a_reviewer_who_is_no_longer_above_the_person_cannot_write_the_step(
    pf: PerfWorld,
) -> None:
    pf.cycle()
    assert pf.self_review("dina").status_code == 200
    review = pf.review("dina")
    assert review.manager_id == pf.emp("carol").pk
    # Dina moves to Bob's team: Carol is not above her any more.
    people.update_employee(pf.emp("dina").pk, {"manager_id": str(pf.emp("bob").pk)})
    refused = pf.manager_review("carol", "dina")
    assert refused.status_code == 403, refused.content
    assert pf.review("dina").status == "manager_review"
    # HR picks the new line manager; Bob is above her.
    hr = pf.client("bob")
    chosen = hr.post(
        f"{V}performance/reviews/{review.pk}/reviewer",
        {"manager_id": str(pf.emp("bob").pk)},
        format="json",
    )
    assert chosen.status_code == 200, chosen.content
    assert pf.manager_review("bob", "dina").status_code == 200
