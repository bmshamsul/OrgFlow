"""Who employees can find by name: the organization setting narrows the whole-company directory
right (people.directory.view) in every path that uses it (Messaging, Calendar)."""

import pytest

from orgflow.common.errors import ValidationFailed
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.messaging import services as messaging
from orgflow.modules.organization import interface as org
from orgflow.modules.people.models import Employee
from tests.comm_world import CommWorld, V

pytestmark = pytest.mark.django_db
FINDER = ("people.directory.view", "organization")
SEND = ("messaging.message.send", "own")
EVENT = ("calendar.event.create", "own")


def setup(cw: CommWorld, reach: str) -> None:
    for name in ("alice", "bob", "carol", "dina", "fin"):
        cw.grant(name, FINDER, SEND, EVENT)
    org.update_organization({"directory_reach": reach})


def found(cw: CommWorld, who: str, path: str) -> set[str]:
    response = cw.client(who).get(f"{V}{path}")
    assert response.status_code == 200
    return {u["name"] for u in response.json()["results"]}


def both(cw: CommWorld, who: str) -> tuple[set[str], set[str]]:
    return found(cw, who, "messaging/people"), found(cw, who, "calendar/people")


def test_the_whole_company_is_the_default(cw: CommWorld) -> None:
    setup(cw, "company")
    assert both(cw, "alice") == ({"Bob", "Carol", "Dina", "Fin"},) * 2


def test_same_office_finds_only_people_of_the_own_office(cw: CommWorld) -> None:
    setup(cw, "office")
    assert both(cw, "alice") == ({"Bob", "Dina"},) * 2  # HQ
    assert both(cw, "carol") == ({"Fin"},) * 2  # Plant


def test_same_department_finds_only_people_of_the_own_department(cw: CommWorld) -> None:
    setup(cw, "department")
    Employee.objects.filter(pk=cw.emp("bob")).update(department_id=cw.dept("Mobile"))
    assert both(cw, "dina") == ({"Bob"},) * 2
    assert both(cw, "alice") == (set(),) * 2


def test_nobody_leaves_only_the_manager_and_the_reports(cw: CommWorld) -> None:
    setup(cw, "nobody")
    assert both(cw, "carol") == ({"Alice", "Dina"},) * 2
    assert both(cw, "bob") == (set(),) * 2


def test_a_direct_message_obeys_the_setting_too(cw: CommWorld) -> None:
    setup(cw, "office")
    assert messaging.start_direct(cw.user("alice"), cw.user("bob").pk)
    with pytest.raises(ValidationFailed):
        messaging.start_direct(cw.user("alice"), cw.user("carol").pk)  # another office


def test_an_invitation_obeys_the_setting_too(cw: CommWorld) -> None:
    setup(cw, "nobody")
    body = {
        "title": "Meeting",
        "start": "2031-03-05T09:00:00Z",
        "end": "2031-03-05T10:00:00Z",
        "invitee_ids": [str(cw.user("bob").pk)],
    }
    response = cw.client("alice").post(f"{V}calendar/events", body, format="json")
    assert response.status_code == 400


def test_the_employee_view_right_is_not_narrowed(cw: CommWorld) -> None:
    setup(cw, "nobody")
    cw.grant("bob", ("people.employee.view", "organization"))
    assert both(cw, "bob") == ({"Alice", "Carol", "Dina", "Fin"},) * 2


def test_a_change_is_audited_and_checked(cw: CommWorld) -> None:
    with pytest.raises(ValidationFailed):
        org.update_organization({"directory_reach": "everyone"})
    org.update_organization({"directory_reach": "office"})
    entry = AuditEntry.objects.filter(action="organization.update").latest("at")
    assert "office" in str(entry.changes) and "company" in str(entry.changes)
