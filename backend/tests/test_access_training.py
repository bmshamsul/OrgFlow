"""Permission audit 2026-12-26, F13: a holder of the enrolment right closes only sessions whose
participants are all in their scope, and the enrolment answer says nothing about people out of
reach."""

import pytest

from tests.test_training import started
from tests.train_world import TrainWorld, V

pytestmark = pytest.mark.django_db


def test_a_department_scoped_hr_user_cannot_complete_another_departments_session(
    tw: TrainWorld,
) -> None:
    session = tw.session()
    tw.enrol(session, "carol", "fin")  # Alice's scope is Engineering: Fin is not in it
    started(tw, session)
    url = f"{V}training/sessions/{session.pk}/complete"
    assert tw.client("alice").post(url).status_code == 404
    assert tw.client("bob").post(url).status_code == 200  # organization-wide HR


def test_the_same_user_completes_a_session_of_their_own_department(tw: TrainWorld) -> None:
    session = tw.session()
    tw.enrol(session, "carol", "dina")
    started(tw, session)
    assert tw.client("alice").post(f"{V}training/sessions/{session.pk}/complete").status_code == 200


def test_enrolment_does_not_tell_whether_somebody_out_of_reach_is_already_in(
    tw: TrainWorld,
) -> None:
    session = tw.session()
    tw.enrol(session, "fin")  # enrolled by HR with the whole organization in reach
    result = tw.enrol(session, "fin", "bob", by="alice")  # Alice reaches Engineering only
    assert {s["reason"] for s in result["skipped"]} == {"OUT_OF_REACH"}
    assert len(result["skipped"]) == 2
