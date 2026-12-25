"""Recruitment for signed-in people: position requests on the approval engine, openings, the
pipeline and its history, interviews and scorecards, offers, hiring and the retention job."""

import datetime as dt
from typing import Any

import pytest
from django.core.cache import cache

from orgflow.modules.approvals import services as engine
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.files.models import FileObject
from orgflow.modules.hr import onboarding
from orgflow.modules.hr.models import OnboardingChecklist
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from orgflow.modules.people.models import Employee
from orgflow.modules.recruitment import candidates, interviews, jobs, openings
from orgflow.modules.recruitment.config import settings_row
from orgflow.modules.recruitment.models import Candidate, PositionRequest
from tests.recr_world import RecruitWorld, V, cv

pytestmark = pytest.mark.django_db
PAST = dt.datetime(2029, 1, 1, tzinfo=dt.UTC)


@pytest.fixture(autouse=True)
def _fresh_throttles() -> None:
    cache.clear()


def kinds(*prefixes: str) -> list[tuple[str, Any]]:
    rows = Notification.objects.filter(kind__startswith=prefixes[0] if prefixes else "")
    return [(n.kind, n.recipient_id) for n in rows]


def request_position(rw: RecruitWorld, who: str = "carol", **extra: Any) -> Any:
    rw.grant("carol", ("recruitment.position.request", "department"))
    data = {
        "title": "Senior Backend Engineer",
        "department_id": str(rw.w.departments["Backend"].pk),
        "headcount": 2,
        "employment_type": "full_time",
        "salary_min": "70000",
        "salary_max": "90000",
        "currency": "BDT",
        "reason": "Growth",
        "wanted_start": "2031-05-01",
        **extra,
    }
    return rw.client(who).post(f"{V}recruitment/positions", data, format="json")


def add_candidate(rw: RecruitWorld, opening: Any, **extra: Any) -> Any:
    data = {"name": "Karim Uddin", "email": "karim@example.invalid", "source": "referral", **extra}
    found = rw.client("bob").post(
        f"{V}recruitment/openings/{opening.pk}/candidates", data, format="json"
    )
    assert found.status_code == 201, found.content
    return found.json()


def stage(opening: Any, kind: str) -> str:
    return str(opening.stages.filter(kind=kind).first().pk)


def move(rw: RecruitWorld, candidate: dict[str, Any], to: str, **extra: Any) -> Any:
    opening = openings.get_opening(candidate["opening"]["id"])
    return rw.client("bob").post(
        f"{V}recruitment/candidates/{candidate['id']}/move",
        {"stage_id": stage(opening, to), **extra},
        format="json",
    )


# --- position requests ------------------------------------------------------------------------


def test_a_position_request_goes_for_approval_and_becomes_a_draft_opening(rw: RecruitWorld) -> None:
    made = request_position(rw)
    assert made.status_code == 201, made.content
    body = made.json()
    assert body["status"] == "submitted" and body["can_cancel"] is True
    assert body["salary_min"] is None  # the requester may not see salary figures without manage
    row = PositionRequest.objects.get()
    assert row.approval_request_id is not None
    # The approver (Carol's line manager Alice) is told by the engine; nobody else is.
    waiting = Notification.objects.filter(kind="approval.requested")
    assert {n.recipient_id for n in waiting} <= {rw.user("alice").pk}
    # Bob (HR) sees the range; Carol's line manager Alice may open it as the approver.
    assert (
        rw.client("bob").get(f"{V}recruitment/positions/{row.pk}").json()["salary_min"]
        == "70000.00"
    )
    assert rw.client("alice").get(f"{V}recruitment/positions/{row.pk}").status_code == 200
    engine.decide(str(row.approval_request_id), rw.user("alice"), "approved")
    row.refresh_from_db()
    assert row.status == "approved"
    opening = row.opening
    assert opening.status == "draft" and opening.title == "Senior Backend Engineer"
    assert opening.hiring_manager_id == rw.w.employees["carol"].pk
    assert opening.headcount == 2 and [s.kind for s in opening.stages.all()][:1] == ["applied"]
    # The requester is told that the request was approved (by the engine).
    assert [n.recipient_id for n in Notification.objects.filter(kind="approval.approved")] == [
        rw.user("carol").pk
    ]
    # Only HR (the responsible person) is told that a draft is waiting.
    told = Notification.objects.filter(kind="recruitment.position_approved")
    assert [n.recipient_id for n in told] == [rw.user("bob").pk]


def test_a_rejected_request_makes_no_opening(rw: RecruitWorld) -> None:
    request_position(rw)
    row = PositionRequest.objects.get()
    engine.decide(str(row.approval_request_id), rw.user("alice"), "rejected", "Not now")
    row.refresh_from_db()
    assert row.status == "rejected" and not hasattr(row, "opening")


def test_a_requester_withdraws_their_own_request_only(rw: RecruitWorld) -> None:
    request_position(rw)
    row = PositionRequest.objects.get()
    assert rw.client("bob").post(f"{V}recruitment/positions/{row.pk}/cancel").status_code == 404
    assert rw.client("carol").post(f"{V}recruitment/positions/{row.pk}/cancel").status_code == 200
    row.refresh_from_db()
    assert row.status == "cancelled"
    assert rw.client("carol").post(f"{V}recruitment/positions/{row.pk}/cancel").status_code == 409


def test_position_requests_follow_the_department_scope(rw: RecruitWorld) -> None:
    # Carol reaches Backend only: she cannot ask for Finance.
    assert (
        request_position(rw, department_id=str(rw.w.departments["Finance"].pk)).status_code == 400
    )
    ok = request_position(rw)
    assert ok.status_code == 201
    # Alice (Engineering and below) sees the Backend request; Fin and an Administrator do not.
    row = PositionRequest.objects.get()
    assert rw.client("alice").get(f"{V}recruitment/positions").json()["count"] == 1
    assert rw.client("fin").get(f"{V}recruitment/positions").status_code == 403
    assert rw.client("fin").post(f"{V}recruitment/positions", {}, format="json").status_code == 403
    admin = rw.client("dan")
    assert admin.get(f"{V}recruitment/positions").status_code == 403
    assert admin.get(f"{V}recruitment/positions/{row.pk}").status_code == 404
    # Another department head cannot open it: outside the scope it is 404.
    rw.grant("fin", ("recruitment.position.request", "department"))
    assert rw.client("fin").get(f"{V}recruitment/positions/{row.pk}").status_code == 404
    assert rw.client("fin").get(f"{V}recruitment/positions").json()["count"] == 0


def test_a_request_needs_an_employee_and_valid_fields(rw: RecruitWorld) -> None:
    bad = request_position(rw, headcount=0)
    assert bad.status_code == 400
    assert request_position(rw, salary_min="90000", salary_max="1").status_code == 400
    assert request_position(rw, reason="").status_code == 400
    assert request_position(rw, employment_type="slave").status_code == 400


# --- openings ---------------------------------------------------------------------------------


def test_openings_are_for_hr_only(rw: RecruitWorld) -> None:
    opening = rw.opening()
    for who in ("alice", "carol", "fin", "dan"):
        client = rw.client(who)
        assert client.get(f"{V}recruitment/openings").status_code == 403, who
        assert client.get(f"{V}recruitment/openings/{opening.pk}").status_code == 403, who
        assert client.get(f"{V}recruitment/settings").status_code == 403, who
    found = rw.client("bob").get(f"{V}recruitment/openings").json()
    assert found["count"] == 1 and found["results"][0]["salary_min"] == "50000.00"


def test_publishing_needs_a_description_and_an_open_date(rw: RecruitWorld) -> None:
    bob = rw.client("bob")
    made = rw.opening(publish=False, description="")
    assert bob.post(f"{V}recruitment/openings/{made.pk}/publish").status_code == 400
    bob.patch(f"{V}recruitment/openings/{made.pk}", {"description": "Hello"}, format="json")
    assert bob.post(f"{V}recruitment/openings/{made.pk}/publish").status_code == 200
    bob.post(f"{V}recruitment/openings/{made.pk}/unpublish")
    bob.patch(f"{V}recruitment/openings/{made.pk}", {"closing_date": "2031-03-01"}, format="json")
    assert bob.post(f"{V}recruitment/openings/{made.pk}/publish").status_code == 400
    assert bob.delete(f"{V}recruitment/openings/{made.pk}").status_code == 204


def test_a_draft_with_candidates_cannot_be_deleted(rw: RecruitWorld) -> None:
    opening = rw.opening(publish=False)
    add_candidate(rw, opening)
    assert rw.client("bob").delete(f"{V}recruitment/openings/{opening.pk}").status_code == 409


def test_the_pipeline_can_be_renamed_and_extended(rw: RecruitWorld) -> None:
    opening = rw.opening()
    bob = rw.client("bob")
    current = [
        {"id": str(s.pk), "name": s.name} for s in opening.stages.all() if s.kind != "screening"
    ]
    current.insert(1, {"name": "Test task"})
    current[0]["name"] = "New"
    found = bob.put(
        f"{V}recruitment/openings/{opening.pk}/stages", {"stages": current}, format="json"
    )
    assert found.status_code == 200, found.content
    names = [s["name"] for s in found.json()["stages"]]
    assert names[:2] == ["New", "Test task"] and "Screening" not in names
    without_hired = [s for s in current if s["name"] != "Hired"]
    assert (
        bob.put(
            f"{V}recruitment/openings/{opening.pk}/stages",
            {"stages": without_hired},
            format="json",
        ).status_code
        == 400
    )


def test_a_stage_with_candidates_cannot_be_removed(rw: RecruitWorld) -> None:
    opening = rw.opening()
    candidate = add_candidate(rw, opening)
    move(rw, candidate, "screening")
    keep = [{"id": str(s.pk), "name": s.name} for s in opening.stages.exclude(kind="screening")]
    found = rw.client("bob").put(
        f"{V}recruitment/openings/{opening.pk}/stages", {"stages": keep}, format="json"
    )
    assert found.status_code == 409


# --- candidates and the pipeline -----------------------------------------------------------------


def test_moves_are_recorded_and_a_rejection_needs_a_private_reason(rw: RecruitWorld) -> None:
    opening = rw.opening()
    candidate = add_candidate(rw, opening)
    assert move(rw, candidate, "screening", note="Looks good").status_code == 200
    assert move(rw, candidate, "interview").status_code == 200
    assert move(rw, candidate, "rejected").status_code == 400  # a reason is needed
    done = move(rw, candidate, "rejected", reason="Salary too high")
    assert done.status_code == 200
    body = done.json()
    assert body["rejection_reason"] == "Salary too high"
    steps = [(h["from_stage"], h["to_stage"], h["by_name"]) for h in body["history"]]
    assert [s[1] for s in steps] == ["Applied", "Screening", "Interview", "Rejected"]
    assert steps[1][2] and body["history"][1]["note"] == "Looks good"
    # Moving out of Rejected clears the reason and the closing time.
    back = move(rw, candidate, "screening").json()
    assert back["rejection_reason"] == ""
    assert Candidate.objects.get().closed_at is None


def test_hired_is_only_reached_through_hire_and_stages_stay_inside_the_opening(
    rw: RecruitWorld,
) -> None:
    one, two = rw.opening(), rw.opening(title="Other")
    candidate = add_candidate(rw, one)
    found = move(rw, candidate, "hired")
    assert found.status_code == 400 and found.json()["error"]["details"][0]["code"] == "USE_HIRE"
    foreign = rw.client("bob").post(
        f"{V}recruitment/candidates/{candidate['id']}/move",
        {"stage_id": stage(two, "screening")},
        format="json",
    )
    assert foreign.status_code == 400


def test_a_manual_candidate_with_a_cv_file(rw: RecruitWorld) -> None:
    opening = rw.opening()
    bob = rw.client("bob")
    sent = bob.post(f"{V}files", {"file": cv(), "purpose": "recruitment.cv"}, format="multipart")
    assert sent.status_code == 201, sent.content
    candidate = add_candidate(rw, opening, cv_file_id=sent.json()["id"])
    detail = bob.get(f"{V}recruitment/candidates/{candidate['id']}").json()
    assert [f["name"] for f in detail["cv"]] == ["cv.pdf"]
    shown = bob.get(f"{V}files/{sent.json()['id']}/view")
    assert shown.status_code == 200
    # Nobody without a right to the candidate can open the CV.
    assert rw.client("fin").get(f"{V}files/{sent.json()['id']}/view").status_code == 404
    assert rw.client("dan").get(f"{V}files/{sent.json()['id']}/view").status_code == 404


def test_a_duplicate_address_for_one_opening_is_refused_by_hand(rw: RecruitWorld) -> None:
    opening = rw.opening()
    add_candidate(rw, opening)
    again = rw.client("bob").post(
        f"{V}recruitment/openings/{opening.pk}/candidates",
        {"name": "Karim", "email": "KARIM@example.invalid"},
        format="json",
    )
    assert again.status_code == 409


def test_cv_upload_needs_the_manage_right(rw: RecruitWorld) -> None:
    for who in ("carol", "fin", "dan"):
        found = rw.client(who).post(
            f"{V}files", {"file": cv(), "purpose": "recruitment.cv"}, format="multipart"
        )
        assert found.status_code == 403, who


# --- interviews and scorecards ----------------------------------------------------------------


def schedule(rw: RecruitWorld, candidate: dict[str, Any], *who: str) -> dict[str, Any]:
    found = rw.client("bob").post(
        f"{V}recruitment/candidates/{candidate['id']}/interviews",
        {
            "scheduled_at": "2031-03-10T09:00:00+06:00",
            "duration_minutes": 45,
            "place": "Room 2",
            "interviewer_ids": [str(rw.user(w).pk) for w in who],
        },
        format="json",
    )
    assert found.status_code == 201, found.content
    body: dict[str, Any] = found.json()
    return body


def ratings(value: int = 4) -> dict[str, int]:
    return {c: value for c in ("Experience", "Skills", "Communication", "Culture fit")}


def test_only_the_interviewers_are_told_and_they_see_only_their_candidates(
    rw: RecruitWorld,
) -> None:
    opening = rw.opening()
    candidate = add_candidate(rw, opening)
    other = add_candidate(rw, opening, name="Other", email="other@example.invalid")
    interview = schedule(rw, candidate, "carol", "dina")
    told = Notification.objects.filter(kind="recruitment.interview")
    assert {n.recipient_id for n in told} == {rw.user("carol").pk, rw.user("dina").pk}
    carol = rw.client("carol")
    found = carol.get(f"{V}recruitment/candidates").json()
    assert [c["id"] for c in found["results"]] == [candidate["id"]]
    detail = carol.get(f"{V}recruitment/candidates/{candidate['id']}")
    assert detail.status_code == 200
    body = detail.json()
    assert body["email"] == "" and body["phone"] == "" and body["history"] == []
    assert body["offer"] is None and body["rejection_reason"] == "" and body["source"] == ""
    assert carol.get(f"{V}recruitment/candidates/{other['id']}").status_code == 404
    assert carol.get(f"{V}recruitment/interviews/mine").json()[0]["id"] == interview["id"]
    # A holder of the interview right who is not on it sees nothing.
    rw.grant("alice", ("recruitment.interview.conduct", "own"))
    alice = rw.client("alice")
    assert alice.get(f"{V}recruitment/candidates").json()["count"] == 0
    assert alice.get(f"{V}recruitment/candidates/{candidate['id']}").status_code == 404
    assert alice.get(f"{V}recruitment/interviews/{interview['id']}").status_code == 404
    assert (
        alice.put(
            f"{V}recruitment/interviews/{interview['id']}/scorecard", {}, format="json"
        ).status_code
        == 404
    )
    for who in ("fin", "dan"):
        assert rw.client(who).get(f"{V}recruitment/candidates").status_code == 403


def test_scorecards_are_private_until_the_interviewer_submits(rw: RecruitWorld) -> None:
    opening = rw.opening()
    candidate = add_candidate(rw, opening)
    interview = schedule(rw, candidate, "carol", "dina")
    url = f"{V}recruitment/interviews/{interview['id']}/scorecard"
    carol, dina, bob = rw.client("carol"), rw.client("dina"), rw.client("bob")
    saved = carol.put(
        url, {"ratings": {"Skills": 5}, "note": "Strong", "recommendation": "hire"}, format="json"
    )
    assert saved.status_code == 200
    # Submitting needs every criterion rated.
    assert carol.put(url, {"submit": True}, format="json").status_code == 400
    assert carol.put(url, {"ratings": {"Nope": 3}}, format="json").status_code == 400
    assert carol.put(url, {"ratings": {"Skills": 6}}, format="json").status_code == 400
    done = carol.put(url, {"ratings": ratings(5), "submit": True}, format="json")
    assert done.status_code == 200
    mine = next(c for c in done.json()["scorecards"] if c["mine"])
    assert mine["submitted_at"] and mine["ratings"]["Skills"] == 5
    assert carol.put(url, {"note": "late"}, format="json").status_code == 409
    # Dina has not submitted: she sees that Carol did, but not what she wrote.
    seen = dina.get(f"{V}recruitment/interviews/{interview['id']}").json()["scorecards"]
    theirs = next(c for c in seen if not c["mine"])
    assert theirs["submitted_at"] and theirs["ratings"] is None and theirs["note"] is None
    # HR sees submitted scorecards in full and an unsubmitted one only as pending.
    hr = bob.get(f"{V}recruitment/candidates/{candidate['id']}").json()["interviews"][0][
        "scorecards"
    ]
    by_name = {c["interviewer"]["id"]: c for c in hr}
    assert by_name[str(rw.user("carol").pk)]["ratings"]["Skills"] == 5
    assert by_name[str(rw.user("dina").pk)]["ratings"] is None
    dina.put(url, {"ratings": ratings(3), "recommendation": "maybe", "submit": True}, format="json")
    seen = dina.get(f"{V}recruitment/interviews/{interview['id']}").json()["scorecards"]
    assert next(c for c in seen if not c["mine"])["ratings"]["Skills"] == 5
    # HR (the owner of the opening) was told once per submitted scorecard, nobody else.
    told = Notification.objects.filter(kind="recruitment.scorecard")
    assert [n.recipient_id for n in told] == [rw.user("bob").pk, rw.user("bob").pk]


def test_interviewers_need_the_right_and_a_cancelled_interview_closes_the_card(
    rw: RecruitWorld,
) -> None:
    opening = rw.opening()
    candidate = add_candidate(rw, opening)
    refused = rw.client("bob").post(
        f"{V}recruitment/candidates/{candidate['id']}/interviews",
        {
            "scheduled_at": "2031-03-10T09:00:00+06:00",
            "interviewer_ids": [str(rw.user("fin").pk)],
        },
        format="json",
    )
    assert refused.status_code == 400
    interview = schedule(rw, candidate, "carol")
    assert (
        rw.client("bob").delete(f"{V}recruitment/interviews/{interview['id']}").status_code == 200
    )
    url = f"{V}recruitment/interviews/{interview['id']}/scorecard"
    assert rw.client("carol").put(url, {}, format="json").status_code == 404
    assert rw.client("carol").get(f"{V}recruitment/candidates").json()["count"] == 0


def test_the_hiring_manager_who_may_interview_sees_the_candidates_of_their_opening(
    rw: RecruitWorld,
) -> None:
    opening = rw.opening(hiring_manager_id=str(rw.w.employees["dina"].pk))
    candidate = add_candidate(rw, opening)
    assert rw.client("dina").get(f"{V}recruitment/candidates/{candidate['id']}").status_code == 200
    assert rw.client("carol").get(f"{V}recruitment/candidates/{candidate['id']}").status_code == 404


# --- offers and hiring ------------------------------------------------------------------------


def offer(rw: RecruitWorld, candidate: dict[str, Any], **extra: Any) -> Any:
    return rw.client("bob").put(
        f"{V}recruitment/candidates/{candidate['id']}/offer",
        {
            "salary": "65000",
            "currency": "BDT",
            "start_date": "2031-04-01",
            "notes": "3 months probation",
            **extra,
        },
        format="json",
    )


def test_the_offer_is_private_to_hr_and_prints(rw: RecruitWorld) -> None:
    opening = rw.opening()
    candidate = add_candidate(rw, opening)
    assert offer(rw, candidate).status_code == 200
    pdf = rw.client("bob").get(f"{V}recruitment/candidates/{candidate['id']}/offer/pdf")
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
    interview = schedule(rw, candidate, "carol")
    assert interview
    for who in ("carol", "fin", "dan"):
        assert (
            rw.client(who).get(f"{V}recruitment/candidates/{candidate['id']}/offer/pdf").status_code
            == 403
        )
        assert (
            rw.client(who)
            .put(f"{V}recruitment/candidates/{candidate['id']}/offer", {}, format="json")
            .status_code
            == 403
        )
    # The offer's figures are masked in the audit log.
    text = " ".join(
        str(e.changes)
        for e in AuditEntry.objects.filter(action__in=("offer.create", "offer.update"))
    )
    assert "65000" not in text and "probation" not in text
    assert offer(rw, candidate, start_date="2031-01-01").status_code == 400


def test_hiring_creates_the_employee_and_starts_onboarding(rw: RecruitWorld) -> None:
    onboarding.create_template(
        {
            "name": "Welcome",
            "is_default": True,
            "tasks": [{"title": "Prepare laptop", "assignee_rule": "hr", "due_offset_days": 0}],
        }
    )
    opening = rw.opening(hiring_manager_id=str(rw.w.employees["carol"].pk))
    candidate = add_candidate(rw, opening, name="Karim Abdul Uddin", phone="+8801712345678")
    bob = rw.client("bob")
    assert (
        bob.post(f"{V}recruitment/candidates/{candidate['id']}/hire", {}, format="json").status_code
        == 400
    )
    offer(rw, candidate)
    hired = bob.post(f"{V}recruitment/candidates/{candidate['id']}/hire", {}, format="json")
    assert hired.status_code == 200, hired.content
    body = hired.json()
    assert body["stage"]["kind"] == "hired" and body["employee"]["created"] is True
    employee = Employee.objects.get(pk=body["employee"]["id"])
    assert (employee.first_name, employee.last_name) == ("Karim", "Abdul Uddin")
    assert employee.job_title == "Backend Engineer"
    assert employee.personal_email == "karim@example.invalid"
    assert employee.personal_phone == "+8801712345678"
    assert employee.department_id == rw.w.departments["Engineering"].pk
    assert employee.branch_id == rw.w.branches["HQ"].pk
    assert employee.joined_on == dt.date(2031, 4, 1)
    assert employee.manager_id == rw.w.employees["carol"].pk
    assert Candidate.objects.get().employee_id == employee.pk
    checklists = OnboardingChecklist.objects.filter(employee=employee)
    first = checklists.first()
    assert checklists.count() == 1 and first is not None and first.tasks.count() == 1
    # Hiring twice, or moving a hired candidate, is refused.
    assert (
        bob.post(f"{V}recruitment/candidates/{candidate['id']}/hire", {}, format="json").status_code
        == 409
    )
    assert move(rw, candidate, "screening").status_code == 409
    assert offer(rw, candidate).status_code == 409


def test_hiring_works_without_hr_and_without_a_default_template(
    rw: RecruitWorld,
) -> None:
    module_services.set_module("hr", False, actor=SYSTEM_ACTOR)
    opening = rw.opening()
    candidate = add_candidate(rw, opening)
    offer(rw, candidate)
    hired = rw.client("bob").post(
        f"{V}recruitment/candidates/{candidate['id']}/hire", {}, format="json"
    )
    assert hired.status_code == 200
    assert OnboardingChecklist.objects.count() == 0


def test_an_existing_employee_with_the_same_email_is_not_duplicated(rw: RecruitWorld) -> None:
    existing = rw.w.employees["dina"]
    existing.work_email = "karim@example.invalid"
    existing.save()
    opening = rw.opening()
    candidate = add_candidate(rw, opening)
    offer(rw, candidate)
    before = Employee.objects.count()
    bob = rw.client("bob")
    refused = bob.post(f"{V}recruitment/candidates/{candidate['id']}/hire", {}, format="json")
    assert refused.status_code == 409 and "Link that record" in refused.json()["error"]["message"]
    assert Employee.objects.count() == before
    linked = bob.post(
        f"{V}recruitment/candidates/{candidate['id']}/hire",
        {"link_employee_id": str(existing.pk)},
        format="json",
    )
    assert linked.status_code == 200 and linked.json()["employee"]["created"] is False
    assert Employee.objects.count() == before
    assert Candidate.objects.get().employee_id == existing.pk


def test_hiring_needs_the_right_to_create_employees(rw: RecruitWorld) -> None:
    rw.grant("alice", ("recruitment.hiring.manage", "organization"))
    opening = rw.opening()
    candidate = add_candidate(rw, opening)
    offer(rw, candidate)
    found = rw.client("alice").post(
        f"{V}recruitment/candidates/{candidate['id']}/hire", {}, format="json"
    )
    assert found.status_code == 403
    assert Employee.objects.filter(personal_email="karim@example.invalid").count() == 0


def test_a_declined_offer_cannot_be_used_to_hire(rw: RecruitWorld) -> None:
    candidate = add_candidate(rw, rw.opening())
    offer(rw, candidate, status="declined")
    found = rw.client("bob").post(
        f"{V}recruitment/candidates/{candidate['id']}/hire", {}, format="json"
    )
    assert found.status_code == 400


# --- retention --------------------------------------------------------------------------------


def test_the_retention_job_removes_old_rejected_data_and_keeps_the_count(rw: RecruitWorld) -> None:
    opening = rw.opening()
    bob = rw.client("bob")
    sent = bob.post(f"{V}files", {"file": cv(), "purpose": "recruitment.cv"}, format="multipart")
    old = add_candidate(rw, opening, cv_file_id=sent.json()["id"])
    recent = add_candidate(rw, opening, name="Recent", email="recent@example.invalid")
    active = add_candidate(rw, opening, name="Active", email="active@example.invalid")
    for item in (old, recent):
        assert move(rw, item, "rejected", reason="No").status_code == 200
    Candidate.objects.filter(pk=old["id"]).update(closed_at=dt.datetime(2029, 1, 1, tzinfo=dt.UTC))
    assert jobs.remove_expired() == 1
    gone = Candidate.objects.get(pk=old["id"])
    assert (gone.name, gone.email, gone.phone, gone.rejection_reason) == ("", "", "", "")
    assert gone.anonymized_at is not None
    assert FileObject.objects.get(pk=sent.json()["id"]).status == "purged"
    assert Candidate.objects.get(pk=recent["id"]).name == "Recent"
    assert Candidate.objects.get(pk=active["id"]).name == "Active"
    assert settings_row().removed_total == 1
    assert AuditEntry.objects.filter(action="candidate.remove_data").count() == 1
    assert jobs.remove_expired() == 0
    # The anonymous row is invisible to interviewers and cannot be changed.
    assert (
        bob.patch(
            f"{V}recruitment/candidates/{old['id']}", {"name": "X"}, format="json"
        ).status_code
        == 409
    )
    # The same address may apply again (the unique rule covers only people still in the system).
    again = candidates.get_candidate(old["id"])
    assert again is not None and again.email == ""


def test_the_retention_period_is_a_setting(rw: RecruitWorld) -> None:
    bob = rw.client("bob")
    assert bob.get(f"{V}recruitment/settings").json()["retention_months"] == 12
    assert (
        bob.put(f"{V}recruitment/settings", {"retention_months": 0}, format="json").status_code
        == 400
    )
    assert (
        bob.put(f"{V}recruitment/settings", {"retention_months": 6}, format="json").status_code
        == 200
    )
    opening = rw.opening()
    item = add_candidate(rw, opening)
    move(rw, item, "rejected", reason="No")
    closed = dt.datetime(2031, 3, 3, 8, 0, tzinfo=dt.UTC) - dt.timedelta(days=200)
    Candidate.objects.update(closed_at=closed)
    assert candidates.remove_expired() == 1


def test_the_settings_keep_the_required_stages_and_criteria(rw: RecruitWorld) -> None:
    bob = rw.client("bob")
    stages = [
        {"name": "Applied", "kind": "applied"},
        {"name": "Hired", "kind": "hired"},
    ]
    assert bob.put(f"{V}recruitment/settings", {"stages": stages}, format="json").status_code == 400
    full = [
        *stages[:1],
        {"name": "Chat", "kind": "interview"},
        stages[1],
        {"name": "No", "kind": "rejected"},
    ]
    assert bob.put(f"{V}recruitment/settings", {"stages": full}, format="json").status_code == 200
    assert bob.put(f"{V}recruitment/settings", {"criteria": []}, format="json").status_code == 400
    assert (
        bob.put(f"{V}recruitment/settings", {"criteria": ["A", "a"]}, format="json").status_code
        == 400
    )
    new = rw.opening(publish=False)
    assert [s.name for s in new.stages.all()] == ["Applied", "Chat", "Hired", "No"]


def test_the_module_gate_blocks_every_route(rw: RecruitWorld) -> None:
    module_services.set_module("recruitment", False, actor=SYSTEM_ACTOR)
    for url in ("openings", "candidates", "positions", "settings", "interviews/mine"):
        assert rw.client("bob").get(f"{V}recruitment/{url}").status_code == 403, url
    _ = interviews
