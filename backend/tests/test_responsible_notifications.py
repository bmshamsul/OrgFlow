"""Only the responsible person is told (PO 2026-12-21 21:09).

``responsible_holders`` keeps, among the active holders of a permission whose scope reaches the
employee, those at the narrowest level present (own < reports < department < branch <
organization). The call sites that used to tell every holder use it; approvals tell only the
current level's approvers and the requester hears the outcome alone.

World (authz_world): Alice heads Engineering (Backend, Mobile) at HQ; Carol (Backend, Plant) reports
to Alice; Dina (Mobile, HQ) reports to Carol; Bob (HR, HQ); Fin (Finance, Plant); fay is the Owner.
In ZOJE terms: Dina is the sales executive, Carol the line manager, Alice the department head,
Bob the branch manager and fay the Owner.
"""

import uuid
from types import SimpleNamespace
from typing import Any

import pytest

from orgflow.modules.accounts.authorization import forget
from orgflow.modules.accounts.interface import responsible_holders
from orgflow.modules.accounts.models import RolePermission, User
from orgflow.modules.accounts.roles import assign_owner_as_system
from orgflow.modules.approvals import services as approvals
from orgflow.modules.approvals.models import ApprovalRequest
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from orgflow.modules.people import interface as people
from tests.authz_world import give, make_role
from tests.p4_world import P4World, V
from tests.test_requisitions import make_type, submitted

FULFIL = "requisitions.request.fulfil"
VIEW = "requisitions.request.view"


def emails(ids: Any) -> set[str]:
    return set(User.objects.filter(pk__in=list(ids)).values_list("email", flat=True))


def who(*names: str) -> set[str]:
    return {f"{n}@example.invalid" for n in names}


@pytest.fixture
def chain(p4: P4World) -> P4World:
    """Alice (department), Bob (branch HQ) and fay (Owner) can all fulfil and view."""
    p4.enable("finance", "hr")
    for name, scope in (("alice", "department"), ("bob", "branch")):
        p4.grant(name, (FULFIL, scope), (VIEW, scope))
    assign_owner_as_system("fay@example.invalid")
    return p4


def holders(p4: P4World, code: str, employee: str, **kw: Any) -> set[str]:
    return emails(responsible_holders(code, p4.w.employees[employee], **kw))


# --- the helper -----------------------------------------------------------------------------


def test_the_department_head_is_told_before_the_branch_manager_and_the_owner(
    chain: P4World,
) -> None:
    assert holders(chain, FULFIL, "dina") == who("alice")


def test_the_branch_manager_when_no_department_holder_reaches_the_employee(
    chain: P4World,
) -> None:
    # Gina works in HR at HQ: not in Alice's department, but in Bob's branch.
    gina = people.create_employee(
        {
            "employee_code": "E9",
            "first_name": "Gina",
            "department_id": chain.w.departments["HR"].pk,
            "branch_id": chain.w.branches["HQ"].pk,
        }
    )
    assert emails(responsible_holders(FULFIL, gina)) == who("bob")


def test_organization_holders_and_the_owner_only_when_nobody_narrower_holds_it(
    chain: P4World,
) -> None:
    chain.grant("carol", (FULFIL, "organization"), (VIEW, "organization"))
    # Fin (Finance, Plant): Alice's department and Bob's branch do not reach Fin.
    assert holders(chain, FULFIL, "fin") == who("carol", "fay")


def test_two_holders_at_the_same_level_are_both_told(chain: P4World) -> None:
    second = make_role("second-head", (FULFIL, "department"), (VIEW, "department"))
    give(chain.w.users["bob"], second, ("department", chain.w.departments["Engineering"], True))
    assert holders(chain, FULFIL, "dina") == who("alice", "bob")


def test_the_requester_is_never_returned(chain: P4World) -> None:
    # Alice is the employee: the next narrowest holder, Bob (branch HQ), is told instead.
    assert holders(chain, FULFIL, "alice") == who("bob")
    assert holders(chain, FULFIL, "alice", exclude=[chain.user("bob").pk]) == who("fay")


def test_the_narrowest_grant_of_a_holder_counts(chain: P4World) -> None:
    # Alice also holds the right organization-wide through a second role: she is still the
    # department head for Dina, so the level is department.
    chain.grant("alice", (FULFIL, "organization"))
    assert holders(chain, FULFIL, "dina") == who("alice")


def test_the_view_permission_filters_before_the_level_is_chosen(chain: P4World) -> None:
    RolePermission.objects.filter(
        role__assignments__user=chain.w.users["alice"], permission__code=VIEW
    ).delete()
    forget(chain.w.users["alice"])
    assert holders(chain, FULFIL, "dina", view_code=VIEW) == who("bob")
    assert holders(chain, FULFIL, "dina") == who("alice")


def test_no_employee_means_organization_holders_only(chain: P4World) -> None:
    assert emails(responsible_holders(FULFIL, None)) == who("fay")


def test_a_disabled_module_has_no_responsible_holders(chain: P4World) -> None:
    module_services.set_module("requisitions", False, actor=SYSTEM_ACTOR)
    assert holders(chain, FULFIL, "dina") == set()


# --- requisitions: the chain of the example -------------------------------------------------


def kinds_for(p4: P4World, name: str) -> list[str]:
    return list(
        Notification.objects.filter(recipient=p4.w.users[name])
        .order_by("created_at")
        .values_list("kind", flat=True)
    )


def decide(p4: P4World, verb: str, **body: Any) -> None:
    inbox = p4.client("carol").get(f"{V}approvals/inbox").json()["results"][0]["id"]
    done = p4.client("carol").post(f"{V}approvals/requests/{inbox}/{verb}", body, format="json")
    assert done.status_code == 200


def test_a_requisition_tells_each_person_only_what_is_theirs(chain: P4World) -> None:
    submitted(chain, make_type())
    # Submitted: only the line manager (the level's approver) hears "Approval needed".
    assert kinds_for(chain, "carol") == ["approval.requested"]
    assert Notification.objects.get(recipient=chain.w.users["carol"]).title == "Approval needed"
    for name in ("alice", "bob", "fay", "dina"):
        assert kinds_for(chain, name) == [], name
    decide(chain, "approve")
    # Approved: the requester hears the decision; the department head alone is asked to fulfil.
    assert kinds_for(chain, "dina") == ["approval.approved"]
    assert Notification.objects.get(recipient=chain.w.users["dina"]).title == "Request approved"
    assert kinds_for(chain, "alice") == ["requisitions.to_fulfil"]
    assert (
        Notification.objects.get(recipient=chain.w.users["alice"]).title
        == "A requisition is approved and waits to be fulfilled"
    )
    assert kinds_for(chain, "carol") == ["approval.requested"]
    for name in ("bob", "fay"):
        assert kinds_for(chain, name) == [], name


def test_a_rejection_tells_only_the_requester(chain: P4World) -> None:
    submitted(chain, make_type())
    decide(chain, "reject", comment="No")
    assert kinds_for(chain, "dina") == ["approval.rejected"]
    for name in ("alice", "bob", "fay"):
        assert kinds_for(chain, name) == [], name
    assert kinds_for(chain, "carol") == ["approval.requested"]


def test_the_approvers_told_are_the_current_levels_only(chain: P4World) -> None:
    submitted(chain, make_type())
    request = ApprovalRequest.objects.get()
    waiting = set(
        request.steps.filter(level_order=request.current_level).values_list(
            "approver__email", flat=True
        )
    )
    assert waiting == who("carol")
    sent_to = set(
        Notification.objects.filter(kind="approval.requested").values_list(
            "recipient__email", flat=True
        )
    )
    assert sent_to == waiting  # Alice, a superior of Dina who did not decide, is not told


def test_a_blocked_request_tells_workflow_managers_but_not_the_requester(
    chain: P4World,
) -> None:
    chain.staff("fin")
    submitted(chain, make_type(), who="fin")  # Fin has no line manager
    assert kinds_for(chain, "fin") == ["approval.waiting"]
    blocked = set(
        Notification.objects.filter(kind="approval.blocked").values_list(
            "recipient__email", flat=True
        )
    )
    assert blocked == who("dan", "fay")


# --- the other call sites -------------------------------------------------------------------


def told(kind: str) -> set[str]:
    return set(Notification.objects.filter(kind=kind).values_list("recipient__email", flat=True))


def test_finance_payers_are_the_responsible_ones(chain: P4World) -> None:
    from orgflow.modules.finance import advances, claims

    for name, scope in (("alice", "department"), ("bob", "branch")):
        chain.grant(
            name,
            ("finance.reimbursement.manage", scope),
            ("finance.advance.manage", scope),
            ("finance.advance.view", scope),
        )
    claim: Any = SimpleNamespace(employee_id=chain.emp("dina"))
    assert emails(claims._users_who_may_pay(claim)) == who("alice")  # noqa: SLF001
    advance: Any = SimpleNamespace(
        pk=uuid.uuid4(),
        employee_id=chain.emp("dina"),
        number="ADV-1",
        purpose="Travel",
        amount=100,
        currency="BDT",
    )
    advances._tell_payers(advance)  # noqa: SLF001
    assert told("finance.advance_to_pay") == who("alice")


def test_leave_notice_goes_to_the_line_manager_and_the_responsible_manager_only(
    chain: P4World,
) -> None:
    from orgflow.modules.leave import services as leave

    for name, scope in (("alice", "department"), ("bob", "branch")):
        chain.grant(name, ("leave.application.manage", scope), ("leave.application.view", scope))
    application = chain.lw.apply("dina", 1)
    with_link, without_link = leave._notice_recipients(application)  # noqa: SLF001
    assert emails([*with_link, *without_link]) == who("carol", "alice")


def test_hr_onboarding_and_documents_go_to_the_responsible_holders(chain: P4World) -> None:
    from orgflow.modules.hr import onboarding, reminders

    for name, scope in (("alice", "department"), ("bob", "branch")):
        chain.grant(
            name,
            ("hr.onboarding.manage", scope),
            ("hr.document.view", scope),
            ("hr.document_private.view", scope),
        )
    employee = chain.w.employees["dina"]
    assert emails(onboarding.managers_of(employee)) == who("alice")
    ordinary: Any = SimpleNamespace(employee=employee, document_type=SimpleNamespace(private=False))
    private: Any = SimpleNamespace(employee=employee, document_type=SimpleNamespace(private=True))
    assert emails(reminders._viewers(ordinary)) == who("alice")  # noqa: SLF001
    assert emails(reminders._viewers(private)) == who("alice")  # noqa: SLF001


def test_workflow_managers_are_organization_wide_and_exclude_the_requester(
    chain: P4World,
) -> None:
    def request_of(name: str) -> Any:
        user = chain.w.users[name]
        return SimpleNamespace(requested_by=user, requested_by_id=user.pk)

    assert emails(approvals._workflow_managers(request_of("dina"))) == who("dan", "fay")  # noqa: SLF001
    assert emails(approvals._workflow_managers(request_of("fay"))) == who("dan")  # noqa: SLF001
