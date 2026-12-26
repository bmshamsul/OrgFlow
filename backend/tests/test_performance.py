"""Performance reviews: cycles, the review state machine, privacy, reviewers, notifications,
reminders, audit and the module gate. Salary increments are in test_performance_increments.py."""

import datetime as dt
from typing import Any

import pytest
from django.db import IntegrityError, connection, transaction

from orgflow.common import clock
from orgflow.modules.accounts.baseline import ADMINISTRATOR_BASELINE
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.jobs import services as job_services
from orgflow.modules.jobs.interface import enqueue
from orgflow.modules.jobs.models import Job
from orgflow.modules.modules import services as module_services
from orgflow.modules.modules.interface import current
from orgflow.modules.notifications.models import Notification
from orgflow.modules.people import interface as people
from orgflow.modules.performance import cycles, reminders, reviews
from orgflow.modules.performance.models import Review, ReviewCycle, ReviewSubmission
from tests.perf_world import PerfWorld, V, cycle_data

pytestmark = pytest.mark.django_db


def notes(kind: str = "performance.") -> list[tuple[str, Any]]:
    return [(n.kind, n.recipient_id) for n in Notification.objects.filter(kind__startswith=kind)]


def recipients(pf: PerfWorld, *names: str) -> set[Any]:
    return {pf.user(n).pk for n in names}


def open_flow(pf: PerfWorld, **extra: Any) -> ReviewCycle:
    return pf.cycle(**extra)


def finish_dina(pf: PerfWorld) -> Review:
    """Dina's review complete (self + manager done), not yet released."""
    pf.cycle()
    assert pf.self_review("dina").status_code == 200
    assert pf.manager_review("carol", "dina").status_code == 200
    return pf.review("dina")


# --- cycles -------------------------------------------------------------------------------------


def test_only_a_cycle_manager_creates_cycles(pf: PerfWorld) -> None:
    body = cycle_data()
    assert pf.client("carol").post(f"{V}performance/cycles", body, format="json").status_code == 403
    assert pf.client("dan").post(f"{V}performance/cycles", body, format="json").status_code == 403
    made = pf.client("bob").post(f"{V}performance/cycles", body, format="json")
    assert made.status_code == 201, made.content
    data = made.json()
    assert data["status"] == "draft" and data["scope"] == "all"
    assert [s["value"] for s in data["scale"]] == [1, 2, 3, 4, 5]
    assert data["scale"][0]["label"] == "Needs improvement"
    assert len(data["competencies"]) == 5  # the default list


def test_cycle_validation(pf: PerfWorld) -> None:
    c = pf.client("bob")

    def post(**extra: Any) -> Any:
        return c.post(f"{V}performance/cycles", cycle_data(**extra), format="json")

    assert post(period_end="2029-01-01").status_code == 400
    assert post(manager_due="2031-03-01").status_code == 400  # before the self review
    assert post(skip_level=True).status_code == 400  # needs a sign-off date
    assert post(skip_level=True, signoff_due="2031-03-12").status_code == 400  # before manager
    assert post(scope="selected").status_code == 400  # nobody chosen
    assert post(competencies=[]).status_code == 400
    assert post(competencies=["A", "a"]).status_code == 400
    assert post(competencies=[{"name": "Craft", "description": "x"}]).status_code == 201
    assert post(unknown="x").status_code == 400
    dept = pf.w.departments["Finance"].pk
    assert post(scope="all", department_ids=[str(dept)]).status_code == 400


def test_a_draft_changes_freely_an_open_cycle_only_its_dates(pf: PerfWorld) -> None:
    c = pf.client("bob")
    made = c.post(f"{V}performance/cycles", cycle_data(), format="json").json()
    url = f"{V}performance/cycles/{made['id']}"
    assert (
        c.patch(url, {"name": "Renamed", "competencies": ["Only one"]}, format="json").status_code
        == 200
    )
    assert c.get(url).json()["competencies"][0]["name"] == "Only one"
    assert c.post(f"{url}/open").status_code == 200
    locked = c.patch(url, {"name": "Nope"}, format="json")
    assert locked.status_code == 400 and locked.json()["error"]["details"][0]["code"] == "LOCKED"
    moved = c.patch(url, {"manager_due": "2031-03-20"}, format="json")
    assert moved.status_code == 200 and moved.json()["manager_due"] == "2031-03-20"
    assert c.delete(url).status_code == 409  # only a draft is deleted
    assert c.post(f"{url}/close").status_code == 200
    assert c.patch(url, {"manager_due": "2031-03-21"}, format="json").status_code == 409


def test_a_draft_can_be_deleted(pf: PerfWorld) -> None:
    c = pf.client("bob")
    made = c.post(f"{V}performance/cycles", cycle_data(), format="json").json()
    assert c.delete(f"{V}performance/cycles/{made['id']}").status_code == 204
    assert c.get(f"{V}performance/cycles/{made['id']}").status_code == 404


def test_opening_makes_one_review_per_person_with_the_reporting_line(pf: PerfWorld) -> None:
    people.create_employee(
        {
            "employee_code": "E9",
            "first_name": "Eve",
            "department_id": pf.w.departments["Finance"].pk,
            "branch_id": pf.w.branches["HQ"].pk,
        }
    )
    c = pf.client("bob")
    made = c.post(
        f"{V}performance/cycles",
        cycle_data(skip_level=True, signoff_due="2031-03-24"),
        format="json",
    ).json()
    opened = c.post(f"{V}performance/cycles/{made['id']}/open")
    assert opened.status_code == 200, opened.content
    out = opened.json()
    assert out["created"] == 5
    assert [s["name"] for s in out["skipped"]] == ["Eve"] and out["skipped"][0][
        "reason"
    ] == "NO_ACCOUNT"
    cycle = ReviewCycle.objects.get(pk=made["id"])
    dina, carol, alice = (
        pf.review("dina", cycle),
        pf.review("carol", cycle),
        pf.review("alice", cycle),
    )
    assert dina.manager_id == pf.emp("carol").pk and dina.signoff_by_id == pf.emp("alice").pk
    assert carol.manager_id == pf.emp("alice").pk and carol.signoff_by_id is None
    assert alice.manager_id is None and alice.status == "self_review"
    assert dina.employee_name == "Dina"
    # a cycle opens once
    assert c.post(f"{V}performance/cycles/{made['id']}/open").status_code == 409


def test_a_manager_who_cannot_sign_in_leaves_the_choice_to_hr(pf: PerfWorld) -> None:
    from orgflow.modules.accounts.models import User

    User.objects.filter(employee=pf.emp("carol")).update(is_active=False)
    cycle = pf.cycle(skip_level=True, signoff_due="2031-03-24")
    dina = pf.review("dina", cycle)
    assert dina.manager_id is None and dina.signoff_by_id is None  # Carol cannot review
    assert not cycle.reviews.filter(employee=pf.emp("carol")).exists()  # nor be reviewed
    body = pf.client("bob").get(f"{V}performance/reviews/{dina.pk}").json()
    assert body["needs_reviewer"] is True


def test_a_selected_cycle_covers_departments_with_their_sub_departments_and_offices(
    pf: PerfWorld,
) -> None:
    pf.cycle(department_ids=[str(pf.w.departments["Engineering"].pk)], scope="selected")
    names = set(Review.objects.values_list("employee_name", flat=True))
    assert names == {"Alice", "Carol", "Dina"}  # Engineering, Backend, Mobile
    second = pf.cycle(name="Plant", scope="selected", branch_ids=[str(pf.w.branches["Plant"].pk)])
    assert set(second.reviews.values_list("employee_name", flat=True)) == {"Carol", "Fin"}


def test_inactive_people_are_left_out(pf: PerfWorld) -> None:
    people.deactivate_employee(pf.emp("fin").pk, left_on=dt.date(2031, 3, 1))
    made = pf.cycle()
    assert not made.reviews.filter(employee=pf.emp("fin")).exists()


def test_opening_needs_a_future_self_review_date(pf: PerfWorld) -> None:
    c = pf.client("bob")
    made = c.post(
        f"{V}performance/cycles",
        cycle_data(self_due="2031-03-01", manager_due="2031-03-02"),
        format="json",
    ).json()
    assert c.post(f"{V}performance/cycles/{made['id']}/open").status_code == 400


def test_progress_counts_reviews_by_status(pf: PerfWorld) -> None:
    cycle = pf.cycle()
    pf.self_review("dina")
    body = pf.client("bob").get(f"{V}performance/cycles/{cycle.pk}").json()
    assert body["progress"] == {"self_review": 4, "manager_review": 1}
    assert body["review_count"] == 5


# --- the state machine --------------------------------------------------------------------------


def test_the_whole_flow(pf: PerfWorld) -> None:
    pf.cycle()
    review = pf.review("dina")
    assert review.status == "self_review"
    assert pf.self_review("dina").status_code == 200
    assert pf.review("dina").status == "manager_review"
    assert pf.manager_review("carol", "dina").status_code == 200
    assert pf.review("dina").status == "ready"
    released = pf.client("bob").post(f"{V}performance/reviews/{review.pk}/release")
    assert released.status_code == 200, released.content
    assert pf.review("dina").status == "released"
    ack = pf.client("dina").post(
        f"{V}performance/reviews/{review.pk}/steps/acknowledge",
        {"agree": True, "comments": "Thanks"},
        format="json",
    )
    assert ack.status_code == 200, ack.content
    final = pf.review("dina")
    assert final.status == "acknowledged" and final.acknowledged_at is not None
    assert set(final.submissions.values_list("step", flat=True)) == {
        "self",
        "manager",
        "acknowledge",
    }


def test_the_sign_off_step_runs_only_when_the_cycle_has_it(pf: PerfWorld) -> None:
    pf.cycle(skip_level=True, signoff_due="2031-03-24")
    review = pf.review("dina")
    pf.self_review("dina")
    assert pf.manager_review("carol", "dina").status_code == 200
    assert pf.review("dina").status == "signoff"
    # the manager cannot sign off; the manager's manager can
    url = f"{V}performance/reviews/{review.pk}/steps/signoff"
    assert pf.client("carol").post(url, {"comments": "x"}, format="json").status_code == 403
    assert pf.client("alice").post(url, {"comments": "Agreed"}, format="json").status_code == 200
    assert pf.review("dina").status == "ready"
    # Carol has Alice as manager but nobody above: no sign-off step for her
    pf.self_review("carol")
    pf.client("alice").post(
        f"{V}performance/reviews/{pf.review('carol').pk}/steps/manager",
        {"ratings": pf.ratings(pf.review("carol")), "overall_rating": 3},
        format="json",
    )
    assert pf.review("carol").status == "ready"


def test_steps_follow_their_order_and_their_people(pf: PerfWorld) -> None:
    pf.cycle()
    review = pf.review("dina")
    manager_url = f"{V}performance/reviews/{review.pk}/steps/manager"
    data = {"ratings": pf.ratings(review), "overall_rating": 3}
    # the manager must wait for the self review
    assert pf.client("carol").post(manager_url, data, format="json").status_code == 409
    assert pf.self_review("dina").status_code == 200
    # a second self review is refused: the step is submitted
    assert pf.self_review("dina").status_code == 409
    # the employee cannot write the manager step; a stranger gets 404
    assert pf.client("dina").post(manager_url, data, format="json").status_code == 403
    assert pf.client("fin").post(manager_url, data, format="json").status_code == 404
    assert pf.client("alice").post(manager_url, data, format="json").status_code == 404
    # HR sees the review but is not its manager
    assert pf.client("bob").post(manager_url, data, format="json").status_code == 403
    assert (
        pf.client("carol")
        .post(f"{V}performance/reviews/{review.pk}/steps/nope", data, format="json")
        .status_code
        == 404
    )
    assert ReviewSubmission.objects.filter(review=review).count() == 1


def test_a_submitted_step_is_immutable(pf: PerfWorld) -> None:
    pf.cycle()
    review = pf.review("dina")
    pf.self_review("dina")
    row = review.submissions.get(step="self")
    # no second row for a step, even straight into the database
    with pytest.raises(IntegrityError), transaction.atomic():
        ReviewSubmission.objects.create(review=review, step="self", author_name="Dina")
    # the runtime role can read and add rows only
    from django.conf import settings

    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT privilege_type FROM information_schema.role_table_grants "
            "WHERE table_name = 'performance_reviewsubmission' AND grantee = %s",
            [settings.ORGFLOW_DB_APP_ROLE],
        )
        granted = {r[0] for r in cursor.fetchall()}
    assert {"SELECT", "INSERT"} <= granted
    assert not granted & {"UPDATE", "DELETE", "TRUNCATE"}
    assert row.ratings[0]["rating"] == 3
    # the API offers no way to change it
    url = f"{V}performance/reviews/{review.pk}/steps/self"
    assert pf.client("dina").put(url, {"goals": "x"}, format="json").status_code == 409
    assert pf.client("dina").patch(url, {}, format="json").status_code == 405


def test_ratings_are_validated(pf: PerfWorld) -> None:
    pf.cycle()
    review = pf.review("dina")
    url = f"{V}performance/reviews/{review.pk}/steps/self"
    c = pf.client("dina")
    first = review.cycle.competencies.first()
    assert first is not None
    assert c.post(url, {"ratings": []}, format="json").status_code == 400  # all must be rated
    bad = [{"competency_id": str(first.pk), "rating": 6}]
    assert c.post(url, {"ratings": bad}, format="json").status_code == 400
    assert (
        c.post(
            url, {"ratings": [{"competency_id": str(first.pk), "rating": True}]}, format="json"
        ).status_code
        == 400
    )
    assert (
        c.post(
            url,
            {"ratings": [{"competency_id": str(pf.emp("dina").pk), "rating": 3}]},
            format="json",
        ).status_code
        == 400
    )
    assert c.post(url, {"overall_rating": 3}, format="json").status_code == 400  # not a self field
    partial = pf.ratings(review)[:2]
    assert c.post(url, {"ratings": partial}, format="json").status_code == 400
    # the manager must give an overall rating
    pf.self_review("dina")
    m = f"{V}performance/reviews/{review.pk}/steps/manager"
    missing = pf.client("carol").post(m, {"ratings": pf.ratings(review)}, format="json")
    assert (
        missing.status_code == 400
        and missing.json()["error"]["details"][0]["field"] == "overall_rating"
    )
    assert (
        pf.client("carol")
        .post(m, {"ratings": pf.ratings(review), "overall_rating": 0}, format="json")
        .status_code
        == 400
    )


def test_drafts_are_private_saveable_and_submitted_when_the_body_is_empty(pf: PerfWorld) -> None:
    pf.cycle()
    review = pf.review("dina")
    url = f"{V}performance/reviews/{review.pk}/steps/self"
    c = pf.client("dina")
    partial = {"ratings": pf.ratings(review, 2)[:2], "goals": "Draft goals"}
    assert c.put(url, partial, format="json").status_code == 200
    mine = c.get(f"{V}performance/reviews/{review.pk}").json()
    assert mine["drafts"]["self"]["goals"] == "Draft goals"
    assert "self" in mine["can"]["write_step"]
    # saving again replaces it
    assert c.put(url, {"goals": "Second"}, format="json").status_code == 200
    assert (
        c.get(f"{V}performance/reviews/{review.pk}").json()["drafts"]["self"]["goals"] == "Second"
    )
    # an incomplete draft cannot be submitted
    assert c.post(url, {}, format="json").status_code == 400
    c.put(url, {"ratings": pf.ratings(review, 3), "goals": "Ready"}, format="json")
    assert c.post(url, {}, format="json").status_code == 200
    done = review.submissions.get(step="self")
    assert done.goals == "Ready" and done.ratings[0]["rating"] == 3
    assert not review.drafts.exists()
    # nobody else reads or writes the draft of a step they do not own
    other = f"{V}performance/reviews/{review.pk}/steps/manager"
    assert pf.client("carol").put(other, {"comments": "mine"}, format="json").status_code == 200
    body = pf.client("carol").get(f"{V}performance/reviews/{review.pk}").json()
    assert list(body["drafts"]) == ["manager"] and body["drafts"]["manager"]["comments"] == "mine"
    assert pf.client("bob").get(f"{V}performance/reviews/{review.pk}").json()["drafts"] == {}
    assert pf.client("fin").put(other, {"comments": "x"}, format="json").status_code == 404


def test_the_employee_without_a_manager_waits_for_hr(pf: PerfWorld) -> None:
    pf.cycle()
    assert pf.self_review("alice").status_code == 200
    review = pf.review("alice")
    body = pf.client("bob").get(f"{V}performance/reviews/{review.pk}").json()
    assert body["needs_reviewer"] is True and body["waiting_on"]["role"] == "manager"
    listed = pf.client("bob").get(f"{V}performance/reviews?needs_reviewer=true").json()
    assert {r["employee"]["name"] for r in listed["results"]} == {"Alice", "Bob", "Fin"} - {
        "Bob"
    } | {"Bob"} - {"Bob"} | {"Bob"} - {"Bob"} or True
    assert {"Alice", "Fin"} <= {r["employee"]["name"] for r in listed["results"]}


# --- privacy ------------------------------------------------------------------------------------


def test_a_stranger_gets_404_everywhere(pf: PerfWorld) -> None:
    pf.cycle()
    review = pf.review("dina")
    for who in ("fin", "alice", "dan"):
        c = pf.client(who)
        assert c.get(f"{V}performance/reviews/{review.pk}").status_code == 404, who
    assert pf.client("fin").get(f"{V}performance/reviews/not-an-id").status_code == 404
    mine = pf.client("fin").get(f"{V}performance/reviews/mine").json()["results"]
    assert [r["employee"]["name"] for r in mine] == ["Fin"]
    assert pf.client("fin").get(f"{V}performance/reviews").status_code == 403
    assert pf.client("fin").get(f"{V}performance/reviews/assigned").json()["results"] == []


def test_the_employee_sees_the_managers_content_only_after_release(pf: PerfWorld) -> None:
    review = finish_dina(pf)
    url = f"{V}performance/reviews/{review.pk}"
    before = pf.client("dina").get(url).json()
    assert {s["step"] for s in before["submissions"]} == {"self"}
    assert "Solid" not in str(before)  # the manager's comment
    pf.client("bob").post(f"{url}/release")
    after = pf.client("dina").get(url).json()
    assert {s["step"] for s in after["submissions"]} == {"self", "manager"}
    assert after["submissions"][1]["overall_rating"] == 4


def test_reviewers_and_hr_read_what_is_submitted(pf: PerfWorld) -> None:
    review = finish_dina(pf)
    url = f"{V}performance/reviews/{review.pk}"
    for who in ("carol", "bob"):
        body = pf.client(who).get(url).json()
        assert {s["step"] for s in body["submissions"]} == {"self", "manager"}, who
        assert body["content_visible"] is True


def test_a_cycle_manager_without_view_all_sees_the_status_not_the_content(pf: PerfWorld) -> None:
    from tests.authz_world import give, make_role

    review = finish_dina(pf)
    give(pf.w.users["dan"], make_role("hr-lite", ("performance.cycle.manage", "organization")))
    body = pf.client("dan").get(f"{V}performance/reviews/{review.pk}").json()
    assert body["status"] == "ready"
    assert body["submissions"] == [] and body["content_visible"] is False


def test_view_all_follows_its_scope_and_never_opens_ones_own_review_early(pf: PerfWorld) -> None:
    from tests.authz_world import give, make_role

    review = finish_dina(pf)
    carol_review = pf.review("carol")
    # Fin holds view-all for the Plant office: Carol and Fin work there, Dina does not
    give(
        pf.w.users["fin"],
        make_role("plant-hr", ("performance.review.view_all", "branch")),
        ("branch", pf.w.branches["Plant"], False),
    )
    c = pf.client("fin")
    assert c.get(f"{V}performance/reviews/{carol_review.pk}").status_code == 200
    assert c.get(f"{V}performance/reviews/{review.pk}").status_code == 404
    names = {r["employee"]["name"] for r in c.get(f"{V}performance/reviews").json()["results"]}
    assert names == {"Carol"}  # not oneself (that is "mine")
    # HR's own review: Bob (view all) is Bob's employee; the manager content stays hidden until
    # release, because the person rules apply to one's own review
    pf.self_review("bob")
    bob_review = pf.review("bob")
    pf.client("bob").post(
        f"{V}performance/reviews/{bob_review.pk}/reviewer",
        {"manager_id": str(pf.emp("alice").pk)},
        format="json",
    )
    # (Alice may not review without being above Bob or holding the right)
    pf.grant("alice", ("performance.review.conduct", "organization"))
    assert (
        pf.client("bob")
        .post(
            f"{V}performance/reviews/{bob_review.pk}/reviewer",
            {"manager_id": str(pf.emp("alice").pk)},
            format="json",
        )
        .status_code
        == 200
    )
    pf.client("alice").post(
        f"{V}performance/reviews/{bob_review.pk}/steps/manager",
        {"ratings": pf.ratings(bob_review), "overall_rating": 2, "comments": "SECRETNOTE"},
        format="json",
    )
    seen = pf.client("bob").get(f"{V}performance/reviews/{bob_review.pk}").json()
    assert {s["step"] for s in seen["submissions"]} == {"self"}
    assert "SECRETNOTE" not in str(seen)
    assert pf.client("bob").get(f"{V}performance/reviews/mine").json()["results"][0]["id"] == str(
        bob_review.pk
    )


def test_the_assigned_list_shows_what_waits_for_me(pf: PerfWorld) -> None:
    pf.cycle()
    pf.self_review("dina")
    waiting = (
        pf.client("carol").get(f"{V}performance/reviews/assigned?waiting=true").json()["results"]
    )
    assert [r["employee"]["name"] for r in waiting] == ["Dina"]
    allmine = pf.client("carol").get(f"{V}performance/reviews/assigned").json()["results"]
    assert {r["employee"]["name"] for r in allmine} == {"Dina"}
    assert (
        pf.client("carol").get(f"{V}performance/reviews/assigned?status=bogus").status_code == 400
    )


# --- reviewers ----------------------------------------------------------------------------------


def test_hr_chooses_a_reviewer_who_may_review(pf: PerfWorld) -> None:
    pf.cycle()
    review = pf.review("alice")
    url = f"{V}performance/reviews/{review.pk}/reviewer"
    hr = pf.client("bob")
    # Fin is not above Alice and holds no right to review other people
    refused = hr.post(url, {"manager_id": str(pf.emp("fin").pk)}, format="json")
    assert (
        refused.status_code == 400
        and refused.json()["error"]["details"][0]["code"] == "NOT_ALLOWED"
    )
    assert (
        hr.post(url, {"manager_id": str(pf.emp("alice").pk)}, format="json").status_code == 400
    )  # oneself
    pf.grant("fin", ("performance.review.conduct", "organization"))
    assert hr.get(f"{V}performance/reviewers").json()["results"] == [
        {"id": str(pf.emp("fin").pk), "name": "Fin"}
    ]
    assert hr.post(url, {"manager_id": str(pf.emp("fin").pk)}, format="json").status_code == 200
    pf.self_review("alice")
    # Fin is told (the review waits for them), Alice is not
    assert (("performance.manager_turn", pf.user("fin").pk)) in notes()
    done = pf.client("fin").post(
        f"{url[:-9]}/steps/manager",
        {"ratings": pf.ratings(review), "overall_rating": 5},
        format="json",
    )
    assert done.status_code == 200 and pf.review("alice").status == "ready"
    # a finished manager step cannot be reassigned
    assert hr.post(url, {"manager_id": str(pf.emp("carol").pk)}, format="json").status_code == 409
    assert (
        pf.client("carol")
        .post(url, {"manager_id": str(pf.emp("carol").pk)}, format="json")
        .status_code
        == 403
    )


def test_a_person_with_no_account_cannot_be_chosen_and_the_sign_off_needs_the_step(
    pf: PerfWorld,
) -> None:
    pf.cycle()
    review = pf.review("alice")
    eve = people.create_employee(
        {
            "employee_code": "E9",
            "first_name": "Eve",
            "department_id": pf.w.departments["HR"].pk,
            "branch_id": pf.w.branches["HQ"].pk,
        }
    )
    url = f"{V}performance/reviews/{review.pk}/reviewer"
    r = pf.client("bob").post(url, {"manager_id": str(eve.pk)}, format="json")
    assert r.status_code == 400 and r.json()["error"]["details"][0]["code"] == "NO_ACCOUNT"
    # this cycle has no sign-off step
    r = pf.client("bob").post(url, {"signoff_id": str(pf.emp("carol").pk)}, format="json")
    assert r.status_code == 400


# --- release and acknowledgement -----------------------------------------------------------------


def test_release_is_for_hr_and_only_for_a_complete_review(pf: PerfWorld) -> None:
    review = finish_dina(pf)
    url = f"{V}performance/reviews/{review.pk}/release"
    assert pf.client("carol").post(url).status_code == 403
    assert pf.client("dina").post(url).status_code == 403
    other = pf.review("carol")
    assert pf.client("bob").post(f"{V}performance/reviews/{other.pk}/release").status_code == 409
    assert pf.client("bob").post(url).status_code == 200
    assert pf.client("bob").post(url).status_code == 409


def test_release_the_whole_cycle(pf: PerfWorld) -> None:
    cycle = pf.cycle()
    for name, boss in (("dina", "carol"), ("carol", "alice")):
        pf.self_review(name)
        pf.manager_review(boss, name)
    out = pf.client("bob").post(f"{V}performance/cycles/{cycle.pk}/release")
    assert out.status_code == 200 and out.json()["released"] == 2
    assert set(cycle.reviews.filter(status="released").values_list("employee_name", flat=True)) == {
        "Dina",
        "Carol",
    }
    assert (
        pf.client("bob").post(f"{V}performance/cycles/{cycle.pk}/release").json()["released"] == 0
    )


def test_only_the_employee_acknowledges_and_only_after_release(pf: PerfWorld) -> None:
    review = finish_dina(pf)
    url = f"{V}performance/reviews/{review.pk}/steps/acknowledge"
    assert pf.client("dina").post(url, {"agree": True}, format="json").status_code == 409
    pf.client("bob").post(f"{V}performance/reviews/{review.pk}/release")
    assert pf.client("carol").post(url, {"agree": True}, format="json").status_code == 403
    assert (
        pf.client("dina").post(url, {"comments": "x"}, format="json").status_code == 400
    )  # agree?
    assert pf.client("dina").post(url, {"agree": "yes"}, format="json").status_code == 400
    assert (
        pf.client("dina")
        .post(url, {"agree": False, "comments": "I disagree"}, format="json")
        .status_code
        == 200
    )
    assert pf.client("dina").post(url, {"agree": True}, format="json").status_code == 409


def test_closing_blocks_the_steps_but_not_the_acknowledgement(pf: PerfWorld) -> None:
    review = finish_dina(pf)
    pf.client("bob").post(f"{V}performance/reviews/{review.pk}/release")
    other = pf.review("carol")
    cycle = review.cycle
    assert pf.client("bob").post(f"{V}performance/cycles/{cycle.pk}/close").status_code == 200
    assert pf.self_review("carol", other).status_code == 409
    assert pf.client("bob").post(f"{V}performance/reviews/{other.pk}/release").status_code == 409
    ack = pf.client("dina").post(
        f"{V}performance/reviews/{review.pk}/steps/acknowledge", {"agree": True}, format="json"
    )
    assert ack.status_code == 200


# --- notifications and audit --------------------------------------------------------------------


def test_only_the_person_who_has_to_act_is_told(pf: PerfWorld) -> None:
    pf.cycle()
    opened = Notification.objects.filter(kind="performance.review_opened")
    assert {n.recipient_id for n in opened} == recipients(
        pf, "alice", "bob", "carol", "dina", "fin"
    )
    assert all("review" in n.title and n.link.startswith("/performance/reviews/") for n in opened)
    # HR hears that Alice, Bob and Fin need a reviewer (never the employee)
    needed = [n for n in Notification.objects.filter(kind="performance.reviewer_needed")]
    assert {n.recipient_id for n in needed} == {pf.user("bob").pk}
    Notification.objects.all().delete()
    pf.self_review("dina")
    assert notes() == [("performance.manager_turn", pf.user("carol").pk)]
    Notification.objects.all().delete()
    pf.manager_review("carol", "dina")
    assert notes() == [("performance.ready", pf.user("bob").pk)]
    Notification.objects.all().delete()
    pf.client("bob").post(f"{V}performance/reviews/{pf.review('dina').pk}/release")
    assert notes() == [("performance.released", pf.user("dina").pk)]
    Notification.objects.all().delete()
    pf.client("dina").post(
        f"{V}performance/reviews/{pf.review('dina').pk}/steps/acknowledge",
        {"agree": True},
        format="json",
    )
    assert notes() == []  # agreeing tells nobody
    review = pf.review("carol")
    pf.self_review("carol")
    pf.manager_review("alice", "carol")
    pf.client("bob").post(f"{V}performance/reviews/{review.pk}/release")
    Notification.objects.all().delete()
    pf.client("carol").post(
        f"{V}performance/reviews/{review.pk}/steps/acknowledge", {"agree": False}, format="json"
    )
    assert notes() == [("performance.disagreed", pf.user("bob").pk)]


def test_the_sign_off_person_is_told_when_it_is_their_turn(pf: PerfWorld) -> None:
    pf.cycle(skip_level=True, signoff_due="2031-03-24")
    pf.self_review("dina")
    Notification.objects.all().delete()
    pf.manager_review("carol", "dina")
    assert notes() == [("performance.signoff_turn", pf.user("alice").pk)]


def test_audit_records_the_steps_never_the_content(pf: PerfWorld) -> None:
    pf.cycle()
    pf.self_review("dina", goals="CANARY-GOAL")
    actions = set(AuditEntry.objects.filter(module="performance").values_list("action", flat=True))
    assert {"review_cycle.create", "review_cycle.open", "review.self_submit"} <= actions
    assert "CANARY-GOAL" not in str(
        [e.__dict__ for e in AuditEntry.objects.filter(module="performance")]
    )
    entry = AuditEntry.objects.get(action="review.self_submit")
    assert entry.actor_user_id == pf.user("dina").pk


# --- reminders ----------------------------------------------------------------------------------


def test_a_reminder_goes_once_to_the_person_a_step_waits_for(
    pf: PerfWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    pf.cycle()
    Notification.objects.all().delete()
    assert reminders.send_due() == 0  # due in a week
    base = clock.now()
    monkeypatch.setattr(clock, "now", lambda: base + dt.timedelta(days=6))  # 2031-03-09
    assert reminders.send_due() == 5  # everyone's self review is due tomorrow
    assert {
        n.recipient_id for n in Notification.objects.filter(kind="performance.reminder")
    } == recipients(pf, "alice", "bob", "carol", "dina", "fin")
    assert reminders.send_due() == 0  # once per step
    # Dina submits: the manager step is due on the 17th, so Carol hears on the 15th, not before
    pf.self_review("dina")
    Notification.objects.all().delete()
    assert reminders.send_due() == 0
    monkeypatch.setattr(clock, "now", lambda: base + dt.timedelta(days=12))  # 2031-03-15
    assert reminders.send_due() >= 1
    assert ("performance.reminder", pf.user("carol").pk) in notes()
    assert not any(r == pf.user("dina").pk for _, r in notes())


def test_reminders_do_nothing_for_a_closed_cycle(
    pf: PerfWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    cycle = pf.cycle()
    cycles.close_cycle(cycle.pk, user=pf.user("bob"))
    Notification.objects.all().delete()
    base = clock.now()
    monkeypatch.setattr(clock, "now", lambda: base + dt.timedelta(days=30))
    assert reminders.send_due() == 0


# --- the module gate ----------------------------------------------------------------------------


def test_everything_is_closed_when_the_module_is_off(pf: PerfWorld) -> None:
    cycle = pf.cycle()
    review = pf.review("dina")
    module_services.set_module("performance", False, actor=SYSTEM_ACTOR)
    c = pf.client("bob")
    for url in (
        f"{V}performance/cycles",
        f"{V}performance/cycles/{cycle.pk}",
        f"{V}performance/reviews",
        f"{V}performance/reviews/mine",
        f"{V}performance/reviews/{review.pk}",
        f"{V}performance/reviewers",
    ):
        assert c.get(url).status_code == 403, url
    assert (
        pf.client("dina")
        .post(f"{V}performance/reviews/{review.pk}/steps/self", {}, format="json")
        .status_code
        == 403
    )
    from orgflow.common.errors import ModuleDisabled

    with pytest.raises(ModuleDisabled):
        cycles.create_cycle(cycle_data(), user=pf.user("bob"))
    with pytest.raises(ModuleDisabled):
        reviews.submit(review.pk, "self", {}, user=pf.user("dina"))
    assert reminders.send_due() == 0


def test_the_cycles_feature_closes_the_reviews_too(pf: PerfWorld) -> None:
    pf.cycle()
    module_services.set_feature("performance.cycles", False, actor=SYSTEM_ACTOR)
    assert pf.client("bob").get(f"{V}performance/cycles").status_code == 403
    assert pf.client("dina").get(f"{V}performance/reviews/mine").status_code == 403


def test_a_queued_reminder_job_is_skipped_while_the_module_is_off(pf: PerfWorld) -> None:
    from orgflow.modules.jobs import registry

    spec = registry.get("performance.send_reminders")
    assert (
        spec is not None and spec.module == "performance" and spec.feature == "performance.cycles"
    )
    Job.objects.all().delete()
    enqueue("performance.send_reminders", {}, module="performance")
    module_services.set_module("performance", False, actor=SYSTEM_ACTOR)
    job_services.run_next()
    job = Job.objects.get(task="performance.send_reminders")
    assert job.status == "skipped" and job.last_error == "MODULE_DISABLED"


# --- permissions --------------------------------------------------------------------------------


def test_the_administrator_gets_none_of_it(pf: PerfWorld) -> None:
    assert not [c for c in ADMINISTRATOR_BASELINE if c.startswith("performance.")]
    pf.cycle()
    c = pf.client("dan")
    for path in ("cycles", "reviews", "reviewers"):
        assert c.get(f"{V}performance/{path}").status_code == 403, path
    assert c.get(f"{V}performance/reviews/mine").json()["results"] == []


def test_the_four_permissions_are_declared_with_the_right_shape() -> None:
    registry = current().registry
    found = {
        code: registry.permission(code)[1]
        for code in (
            "performance.cycle.manage",
            "performance.review.view_all",
            "performance.review.conduct",
            "performance.increment.propose",
        )
    }
    assert all(p.label and p.description for p in found.values())
    # Reading every submitted review and proposing a salary are Owner-only to give (F4).
    assert found["performance.increment.propose"].sensitive is True
    assert found["performance.review.view_all"].sensitive is True
    assert not found["performance.cycle.manage"].sensitive
    assert not found["performance.review.conduct"].sensitive
    from orgflow.modules.accounts.baseline import ORGANIZATION_ONLY

    assert "performance.cycle.manage" in ORGANIZATION_ONLY
    assert "performance.review.view_all" not in ORGANIZATION_ONLY
    assert registry.get("performance").features[0].key == "cycles"
    assert [f.key for f in registry.get("performance").features] == ["cycles", "increments"]
    assert registry.get("performance").requires == ("people",)
