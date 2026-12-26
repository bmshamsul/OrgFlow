"""Phase 8 security sweep over every route of the authorization matrix.

1. The Administrator gets no business data (authorization-model.md 6a): every route that needs a
   permission outside the Administrator baseline answers 403, writes included; routes it may read
   show no personal contact data, pay or private HR values.
2. An Employee-only account (the demo "Employee" access level: everything at scope ``own``) sees
   only its own data: no response contains the id or sign-in address of anybody else, except on
   routes that are a documented directory (``DIRECTORY``).
3. Audit masking: no module writes a canary secret into the audit log.
4. Every file purpose: a stranger and the Administrator cannot read or attach files.
5. Every CSV export neutralizes formulas (OWASP CSV injection) in one parametrised test.
"""

import csv
import datetime as dt
import io
import json
import re
import uuid
from typing import Any

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection, models, transaction
from django.db.models.functions import Cast, Concat

from orgflow.modules.accounts.baseline import ADMINISTRATOR_BASELINE
from orgflow.modules.accounts.management.commands.seed_demo_company import LEVELS
from orgflow.modules.accounts.models import Permission, Role, RolePermission, User, UserRole
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.files.policies import registered_purposes
from tests.test_authz_matrix import (
    MATRIX,
    Ctx,
    Spec,
    _call,
    _client,
    _ctx,
    _holder,
)

pytestmark = pytest.mark.django_db
V = "/api/v1/"

RUNNABLE = sorted(k for k, s in MATRIX.items() if s.kind not in ("skip", "public"))

# Routes that are a directory on purpose: they name other people to everybody who may use the
# feature (picking an assignee, a recipient, an approver, the reporting line). Each one says why.
DIRECTORY = {
    "api/v1/messaging/people": "recipient picker: every employee holds the narrow "
    "people.directory.view right so that colleagues can be messaged (F9); names only",
    "api/v1/calendar/people": "invitee picker over the same finder right; names only",
    "api/v1/departments": "organization structure with department heads",
    "api/v1/departments/<str:department_id>": "organization structure with the head",
    "api/v1/branches": "organization structure with branch heads",
    "api/v1/branches/<str:branch_id>": "organization structure with the head",
    "api/v1/me": "the person's own bootstrap, names the line manager",
}


# Pickers that name people to anyone holding a directory right (which the Administrator holds).
# Only the Administrator test skips them; the Employee-only scan still checks them.
ADMIN_DIRECTORY = {
    "api/v1/projects/people": "owner and member picker; includes the people.employee.view "
    "directory reach, which the Administrator holds",
}


def _all_ids(c: Ctx, own_employee: Any, own_user: Any) -> dict[str, str]:
    """What must never appear in the answer to somebody else: ids and sign-in addresses."""
    found: dict[str, str] = {}
    from orgflow.modules.people.models import Employee

    others = Employee.objects.all()
    if own_employee is not None:
        others = others.exclude(pk=own_employee.pk)
    for employee in others:
        found[str(employee.pk)] = f"employee {employee.first_name} {employee.last_name}"
    for user in User.objects.exclude(pk=own_user.pk):
        found[str(user.pk)] = f"user {user.email}"
        if user.email:
            found[user.email] = f"address of {user.email}"
    return found


def _json_text(response: Any) -> str:
    try:
        return str(json.dumps(response.json()))
    except Exception:  # noqa: BLE001 (a download: scan the raw bytes)
        return str(response.content.decode("utf-8", "replace"))


PRIVATE_KEYS = (
    "personal_email",
    "personal_phone",
    "national_id",
    "date_of_birth",
    "bank_account",
    "basic_salary",
)


def _keys(value: Any) -> set[str]:
    if isinstance(value, dict):
        out = set(value)
        for item in value.values():
            out |= _keys(item)
        return out
    if isinstance(value, list):
        found: set[str] = set()
        for item in value:
            found |= _keys(item)
        return found
    return set()


# --- 1. the Administrator ----------------------------------------------------------------------


def test_administrator_gets_no_business_data_on_any_route() -> None:
    c = _ctx()
    admin = User.objects.get(pk=c.w.users["dan"].pk)
    client = _client(admin)
    leaks: list[str] = []
    checked = 0
    for key in RUNNABLE:
        spec = MATRIX[key]
        if not spec.permission or spec.permission in ADMINISTRATOR_BASELINE:
            continue
        for inside in (True, False):
            response = _call(client, spec, c, inside)
            checked += 1
            if response.status_code not in (403, 404):
                leaks.append(f"{key[0]} {key[1]} -> {response.status_code}")
    assert checked > 300, checked
    assert not leaks, leaks


def test_administrator_reads_the_directory_without_personal_or_pay_data() -> None:
    c = _ctx()
    admin = User.objects.get(pk=c.w.users["dan"].pk)
    client = _client(admin)
    seen = 0
    for key in RUNNABLE:
        method, route = key
        spec = MATRIX[key]
        # Baseline routes and "authenticated" routes (no permission: the answer is the caller's
        # own data, which the Administrator's own record may fill) must show no private keys.
        if method != "GET" or not (
            spec.permission in ADMINISTRATOR_BASELINE or spec.kind == "authenticated"
        ):
            continue
        response = _call(client, spec, c, True)
        if response.status_code != 200 or "json" not in response.get("Content-Type", ""):
            continue
        seen += 1
        names = _keys(response.json())
        assert not names & set(PRIVATE_KEYS), (route, names & set(PRIVATE_KEYS))
    assert seen > 40, seen


def test_administrator_sees_no_other_person_on_routes_without_a_permission() -> None:
    """Routes that need no permission answer with the caller's own data. For the Administrator
    that must not name any other person, whatever the module (the 38 "authenticated" routes)."""
    c = _ctx()
    admin = User.objects.get(pk=c.w.users["dan"].pk)
    forbidden = _all_ids(c, admin.employee, admin)
    client = _client(admin)
    problems: list[str] = []
    answered = 0
    for key in RUNNABLE:
        method, route = key
        spec = MATRIX[key]
        skipped = route in DIRECTORY or route in ADMIN_DIRECTORY
        if method != "GET" or spec.kind != "authenticated" or skipped:
            continue
        for inside in (True, False):
            response = _call(client, spec, c, inside)
            if response.status_code >= 500:
                problems.append(f"{route}: server error {response.status_code}")
            if response.status_code != 200:
                continue
            answered += 1
            text = _json_text(response)
            problems += [
                f"{route} (inside={inside}) shows {label}"
                for token, label in forbidden.items()
                if token in text
            ]
    assert answered > 20, answered
    assert not problems, problems


def test_the_administrator_role_holds_no_business_permission() -> None:
    business = Permission.objects.exclude(code__in=ADMINISTRATOR_BASELINE)
    from orgflow.modules.accounts.authorization import administrator_role

    held = set(
        RolePermission.objects.filter(role=administrator_role()).values_list(
            "permission__code", flat=True
        )
    )
    assert held == set(ADMINISTRATOR_BASELINE)
    assert business.count() > 80


# --- 2. an Employee-only account ---------------------------------------------------------------


def _employee_account(c: Ctx) -> User:
    role = Role.objects.create(name="Employee (sweep)")
    for code, scope in LEVELS["Employee"][1]:
        RolePermission.objects.create(
            role=role, permission=Permission.objects.get(code=code), scope=scope
        )
    user = c.target["hana_user"]
    UserRole.objects.create(user=user, role=role)
    return User.objects.get(pk=user.pk)


def _leaks(c: Ctx, user: User) -> tuple[list[str], int]:
    forbidden = _all_ids(c, user.employee, user)
    client = _client(user)
    problems: list[str] = []
    answered = 0
    for key in RUNNABLE:
        method, route = key
        if method != "GET" or route in DIRECTORY:
            continue
        spec = MATRIX[key]
        for inside in (True, False):
            response = _call(client, spec, c, inside)
            if response.status_code >= 500:
                problems.append(f"{route}: server error {response.status_code}")
                continue
            if response.status_code != 200:
                continue
            answered += 1
            text = _json_text(response)
            for token, label in forbidden.items():
                if token in text:
                    problems.append(f"{route} (inside={inside}) shows {label}")
                    break
    return problems, answered


def test_an_employee_only_account_sees_only_its_own_data() -> None:
    c = _ctx()
    problems, answered = _leaks(c, _employee_account(c))
    assert answered > 40, answered
    assert not problems, problems


def test_the_leak_scan_catches_a_leak() -> None:
    """Not vacuous: the same scan finds other people once the account may see the organization."""
    c = _ctx()
    user = _employee_account(c)
    RolePermission.objects.filter(
        role__name="Employee (sweep)", permission__code="people.employee.view"
    ).update(scope="organization")
    problems, _ = _leaks(c, User.objects.get(pk=user.pk))
    assert any(p.startswith("api/v1/employees") for p in problems), problems


def test_an_employee_only_account_cannot_use_any_write_route_outside_its_own_data() -> None:
    """Writes need a permission the Employee level does not hold, except the few own-data ones."""
    c = _ctx()
    user = _employee_account(c)
    # The level holds nothing wider than the person's own records, except the narrow finder that
    # lets colleagues be found to message (F9): it has no write route of its own.
    own = {
        code
        for code, scope in LEVELS["Employee"][1]
        if scope == "own" or code == "people.directory.view"
    }
    assert {s for c, s in LEVELS["Employee"][1] if c != "people.directory.view"} == {"own"}
    client = _client(user)
    allowed_unexpectedly: list[str] = []
    for key in RUNNABLE:
        method, route = key
        spec = MATRIX[key]
        if method == "GET" or spec.kind not in ("org",):
            continue  # organization-wide writes only: an own-scope holder must never pass
        if spec.permission in own:
            continue
        response = _call(client, spec, c, True)
        if response.status_code < 400:
            allowed_unexpectedly.append(f"{method} {route} -> {response.status_code}")
    assert not allowed_unexpectedly, allowed_unexpectedly


# --- 3. audit masking --------------------------------------------------------------------------

CANARY = "CANARY-7f3a9c"
PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"


def _audit_text() -> str:
    return "\n".join(
        json.dumps([e.changes, e.context, e.entity_id, e.action], default=str)
        for e in AuditEntry.objects.all()
    )


def _everything_role(name: str) -> Role:
    role = Role.objects.create(name=name)
    RolePermission.objects.bulk_create(
        [
            RolePermission(role=role, permission=p, scope="organization")
            for p in Permission.objects.all()
        ]
    )
    return role


def test_no_module_writes_a_secret_into_the_audit_log() -> None:
    """Canary values go through the services and routes that handle sensitive data (personal
    contact, private HR values and documents, pay, passwords, message text); none may reach the
    audit log in clear text."""
    from orgflow.modules.hr import config as hr_config
    from orgflow.modules.messaging import services as messaging
    from orgflow.modules.payroll import runs as pay_runs

    c = _ctx()
    operator = User.objects.create(email="operator@example.invalid")
    UserRole.objects.create(user=operator, role=_everything_role("Everything (sweep)"))
    client = _client(User.objects.get(pk=operator.pk))
    hana = c.target["hana"]
    secrets: dict[str, str] = {}

    # People: personal contact data.
    r = client.patch(
        f"{V}employees/{hana.pk}",
        {"personal_email": f"{CANARY}@example.invalid", "personal_phone": "+8801700099123"},
        format="json",
    )
    assert r.status_code == 200, r.content
    secrets["personal e-mail"] = f"{CANARY}@example.invalid"
    secrets["personal phone"] = "+8801700099123"

    # HR: a private field value, and a private document type with a title.
    field = hr_config.create_field(
        {
            "label": "Private note",
            "key": "private_note",
            "field_type": "text",
            "section_id": str(c.target["hr_section"].pk),
            "private": True,
        }
    )
    r = client.put(
        f"{V}hr/employees/{hana.pk}/values",
        {"values": {field.key: f"{CANARY}-hr-value"}},
        format="json",
    )
    assert r.status_code == 200, r.content
    secrets["private HR value"] = f"{CANARY}-hr-value"
    private_type = hr_config.create_document_type({"name": "Contract", "private": True})
    uploaded = client.post(
        f"{V}files",
        {"file": SimpleUploadedFile("c.pdf", PDF, "application/pdf"), "purpose": "hr.document"},
        format="multipart",
    )
    assert uploaded.status_code == 201, uploaded.content
    r = client.post(
        f"{V}hr/employees/{hana.pk}/documents",
        {
            "document_type_id": str(private_type.pk),
            "title": f"{CANARY}-contract",
            "file_id": uploaded.json()["id"],
        },
        format="json",
    )
    assert r.status_code == 201, r.content
    secrets["private document title"] = f"{CANARY}-contract"

    # Payroll: salary, an adjustment, attendance inputs.
    r = client.post(
        f"{V}payroll/employees/{hana.pk}/salary",
        {
            "structure_id": str(c.target["pay_structure"].pk),
            "basic": "7777777.77",
            "effective_from": "2033-01-01",
            "reason": "Review",
        },
        format="json",
    )
    assert r.status_code == 202, r.content
    secrets["basic salary"] = "7777777.77"
    run = pay_runs.create_run(2031, 4)
    pay_runs.add_adjustment(
        run.pk,
        {
            "employee_id": str(hana.pk),
            "kind": "earning",
            "label": f"{CANARY}-label",
            "amount": "4321.12",
            "note": f"{CANARY}-note",
        },
    )
    secrets["adjustment amount"] = "4321.12"
    secrets["adjustment note"] = f"{CANARY}-note"
    r = client.put(
        f"{V}payroll/periods/2031-04/inputs",
        {"rows": [{"employee_id": str(hana.pk), "absent_days": "3.5", "overtime_hours": "11.25"}]},
        format="json",
    )
    assert r.status_code == 200, r.content
    secrets["overtime hours"] = "11.25"

    # Accounts: the one-time password a new account and a reset hand out.
    r = client.post(
        f"{V}users", {"email": "new-person@example.invalid", "display_name": "New"}, format="json"
    )
    assert r.status_code == 201, r.content
    created = r.json()
    secrets["one-time password"] = created["temporary_password"]
    r = client.post(f"{V}users/{created['user']['id']}/reset-password", {}, format="json")
    assert r.status_code == 200, r.content
    secrets["reset password"] = r.json()["temporary_password"]

    # Messaging: the text of a message, its edit and its deletion.
    alice, bob = c.w.users["alice"], c.w.users["bob"]
    for person in (alice, bob):
        UserRole.objects.create(user=person, role=Role.objects.get(name="Everything (sweep)"))
    alice, bob = User.objects.get(pk=alice.pk), User.objects.get(pk=bob.pk)
    conversation = messaging.start_direct(alice, bob.pk)
    sent = messaging.send(alice, conversation.pk, {"body": f"{CANARY}-message"})
    messaging.edit(alice, sent.pk, {"body": f"{CANARY}-edited"})
    secrets["message text"] = f"{CANARY}-message"
    secrets["edited message text"] = f"{CANARY}-edited"

    text = _audit_text()
    leaked = {name: value for name, value in secrets.items() if value in text}
    assert not leaked, leaked
    assert len(secrets) >= 9, secrets
    assert AuditEntry.objects.count() > 10  # the actions themselves are recorded


def test_the_audit_scan_sees_a_value_that_is_stored() -> None:
    """Not vacuous: an ordinary field is stored and found; a secret-looking key is not."""
    from orgflow.modules.audit.interface import record

    record(
        module="people",
        action="employee.update",
        entity_type="people.employee",
        entity_id="x",
        after={"memo": f"{CANARY}-plain", "salary_note": f"{CANARY}-salary"},
    )
    text = _audit_text()
    assert f"{CANARY}-plain" in text
    assert f"{CANARY}-salary" not in text


def _unmasked(value: Any, where: str) -> list[str]:
    """Entries whose key says secret but whose value is stored."""
    from orgflow.modules.audit.services import _NOT_SECRET, ALWAYS_MASKED, MASKED

    problems: list[str] = []
    if isinstance(value, dict):
        for key, inner in value.items():
            if ALWAYS_MASKED.search(str(key)) and not _NOT_SECRET.search(str(key)):
                shown = (
                    [inner.get("old"), inner.get("new")]
                    if isinstance(inner, dict) and "masked" in inner
                    else [inner]
                )
                if any(v not in (None, MASKED) for v in shown):
                    problems.append(f"{where}.{key}")
            else:
                problems += _unmasked(inner, f"{where}.{key}")
    elif isinstance(value, list):
        for index, inner in enumerate(value):
            problems += _unmasked(inner, f"{where}[{index}]")
    return problems


def test_every_audit_entry_of_every_write_route_masks_secret_looking_keys() -> None:
    """Every write route of the matrix is called by a holder of its permission; then every audit
    entry is checked: a key that names a secret (password, token, salary, bank, ...) holds only
    the mask."""
    c = _ctx()
    bob = c.w.users["bob"]
    UserRole.objects.create(user=bob, role=_everything_role("Everything (writes)"))
    client = _client(User.objects.get(pk=bob.pk))
    for key in RUNNABLE:
        method, _route = key
        spec = MATRIX[key]
        if method == "GET" or not spec.permission:
            continue
        _call(client, spec, c, True)
    entries = list(AuditEntry.objects.all())
    assert len(entries) > 100, len(entries)
    modules = {e.module for e in entries}
    assert len(modules) >= 12, sorted(modules)
    problems = []
    for entry in entries:
        problems += _unmasked(entry.changes, f"{entry.module}:{entry.action}.changes")
        problems += _unmasked(entry.context, f"{entry.module}:{entry.action}.context")
    assert not problems, sorted(set(problems))[:20]


# --- 4. file purposes --------------------------------------------------------------------------

PURPOSES = sorted(
    {
        "announcements.attachment",
        "attendance.explanation_attachment",
        "documents.file",
        "finance.receipt",
        "forms.attachment",
        "hr.document",
        "hr.field_file",
        "leave.attachment",
        "messaging.attachment",
        "payroll.import",
        "payroll.payment_file",
        "payroll.payslip",
        "recruitment.cv",
        "requisitions.attachment",
        "sales.invoice_document",
        "sales.party_document",
        "sales.quotation_document",
        "tasks.attachment",
        "training.certificate",
    }
)


# Purposes with no permission to hold: ``hr.request_document`` is open to a person while a request
# from HR is open for them; ``hr.onboarding_evidence`` to a person who has onboarding tasks to do or
# manages onboarding. Each is refused to everybody else (tests below).
SELF_SERVICE_PURPOSES = frozenset({"hr.request_document", "hr.onboarding_evidence"})


# The company logo belongs to installation-style configuration (``printing.design.manage`` is in the
# Administrator baseline, ADR-012); it holds no business data, so the Administrator may upload it.
MANAGEMENT_PURPOSES = frozenset({"printing.logo"})


def test_the_list_of_purposes_is_complete() -> None:
    assert set(PURPOSES) | SELF_SERVICE_PURPOSES | MANAGEMENT_PURPOSES == set(registered_purposes())


@pytest.mark.parametrize("purpose", sorted(MANAGEMENT_PURPOSES))
def test_a_management_purpose_is_closed_without_the_management_right(purpose: str) -> None:
    from orgflow.modules.files.policies import policy_for

    c = _ctx()
    policy = policy_for(purpose)
    assert policy is not None and policy.attach_permission in ADMINISTRATOR_BASELINE
    stranger = User.objects.create(email="stranger@example.invalid")
    employee = User.objects.get(pk=c.w.users["bob"].pk)  # an ordinary employee
    for who in (stranger, employee):
        response = _client(who).post(
            f"{V}files",
            {"file": SimpleUploadedFile("a.pdf", PDF, "application/pdf"), "purpose": purpose},
            format="multipart",
        )
        assert response.status_code == 403, (who.email, response.status_code)
    for owner_type in ("x", "printing.design"):
        assert not policy.can_read(stranger, owner_type, str(uuid.uuid4()))
        assert not policy.can_read(employee, owner_type, str(uuid.uuid4()))


@pytest.mark.parametrize("purpose", sorted(SELF_SERVICE_PURPOSES))
def test_a_self_service_purpose_is_closed_without_an_open_request(purpose: str) -> None:
    from orgflow.modules.files.policies import policy_for

    c = _ctx()
    policy = policy_for(purpose)
    assert policy is not None and policy.attach_permission is None and policy.can_upload
    stranger = User.objects.create(email="stranger@example.invalid")
    admin = User.objects.get(pk=c.w.users["dan"].pk)
    employee = User.objects.get(pk=c.w.users["bob"].pk)  # has an employee record, no request
    for who in (stranger, admin, employee):
        response = _client(who).post(
            f"{V}files",
            {"file": SimpleUploadedFile("a.pdf", PDF, "application/pdf"), "purpose": purpose},
            format="multipart",
        )
        assert response.status_code == 403, (who.email, response.status_code)
    for owner_type in ("x", "hr.document"):
        assert not policy.can_read(stranger, owner_type, str(uuid.uuid4()))
        assert not policy.can_attach_to(employee, owner_type, str(uuid.uuid4()))


@pytest.mark.parametrize("purpose", PURPOSES)
def test_a_file_purpose_is_closed_to_strangers_and_the_administrator(purpose: str) -> None:
    from orgflow.modules.files.policies import policy_for

    c = _ctx()
    policy = policy_for(purpose)
    assert policy is not None and callable(policy.can_read) and callable(policy.can_attach_to)
    assert Permission.objects.filter(code=policy.attach_permission).exists()
    # Attaching business files is never an installation-management right.
    assert policy.attach_permission not in ADMINISTRATOR_BASELINE
    stranger = User.objects.create(email="stranger@example.invalid")
    admin = User.objects.get(pk=c.w.users["dan"].pk)
    for who in (stranger, admin):
        response = _client(who).post(
            f"{V}files",
            {"file": SimpleUploadedFile("a.pdf", PDF, "application/pdf"), "purpose": purpose},
            format="multipart",
        )
        assert response.status_code == 403, (who.email, response.status_code)
    # A holder uploads; nobody else can open it, whether or not it is attached.
    holder = User.objects.get(pk=c.w.users["bob"].pk)
    role = Role.objects.create(name=f"Uploader {purpose}")
    RolePermission.objects.create(
        role=role,
        permission=Permission.objects.get(code=policy.attach_permission),
        scope="organization" if policy.attach_permission != "leave.application.apply" else "own",
    )
    UserRole.objects.create(user=holder, role=role)
    response = _client(User.objects.get(pk=holder.pk)).post(
        f"{V}files",
        {"file": SimpleUploadedFile("a.pdf", PDF, "application/pdf"), "purpose": purpose},
        format="multipart",
    )
    # No purpose is skipped: every one must reach the read-path checks below.
    assert response.status_code == 201, (purpose, response.status_code, response.content[:200])
    file_id = response.json()["id"]
    assert _client(None).get(f"{V}files/{file_id}").status_code == 401
    for who in (stranger, admin):
        assert _client(who).get(f"{V}files/{file_id}").status_code == 404, who.email
    assert _client(User.objects.get(pk=holder.pk)).get(f"{V}files/{file_id}").status_code == 200
    # Owner records that do not exist grant nothing.
    for owner_type in ("x", "leave.application", "hr.document", "sales.invoice"):
        assert not policy.can_read(stranger, owner_type, str(uuid.uuid4()))
        assert not policy.can_read(admin, owner_type, str(uuid.uuid4()))


# --- 5. CSV formula safety ---------------------------------------------------------------------

EXPORTS = sorted(k for k in RUNNABLE if k[0] == "GET" and "export" in k[1] and "ics" not in k[1])
_DANGEROUS = ("=", "+", "-", "@", "\t", "\r")
_NUMBER = re.compile(r"^-?\d+([.,]\d+)*%?$")
_TEXT_FIELDS = (
    "name",
    "title",
    "first_name",
    "last_name",
    "job_title",
    "label",
    "description",
    "reference",
    "note",
    "reason",
    "legal_name",
    "body",
    "employee_name",
    "department_name",
    "branch_name",
    "component_name",
)


def _plant_formulas() -> int:
    """Give every free-text column of every record a value that starts like a formula. Columns
    that a constraint, a trigger or a short length protects are left alone."""
    from django.apps import apps

    done = 0
    for model in apps.get_models():
        if not model.__module__.startswith("orgflow.modules."):
            continue
        for field in model._meta.concrete_fields:
            if field.name not in _TEXT_FIELDS or field.primary_key or field.unique:
                continue
            if not isinstance(field, (models.CharField, models.TextField)):
                continue
            if isinstance(field, models.CharField) and (field.max_length or 0) < 60:
                continue
            try:
                with transaction.atomic():
                    done += model._default_manager.update(
                        **{
                            field.name: Concat(
                                models.Value(f"=cmd|'{CANARY}'!A0 "),
                                Cast("id", models.CharField()),
                                output_field=models.CharField(),
                            )
                        }
                    )
            except Exception:  # noqa: BLE001, S112 (constraint or trigger: not a free-text column)
                continue
    return done


def _add_payroll_formulas(c: Ctx) -> None:
    """Formulas in the lines of the open payroll run (a finished run is frozen by the database)."""
    from orgflow.modules.payroll.models import RunLine, RunLineItem

    run = c.target["pay_run"]
    value = Concat(
        models.Value(f"=cmd|'{CANARY}'!A0 "),
        Cast("id", models.CharField()),
        output_field=models.CharField(),
    )
    RunLine.objects.filter(run=run).update(employee_name=value, department_name=value)
    RunLineItem.objects.filter(line__run=run).update(name=value)


def _add_records_the_matrix_world_lacks(c: Ctx) -> None:
    """A project with a task: the projects report is empty otherwise."""
    from orgflow.modules.projects import services as project_services
    from orgflow.modules.projects.models import Project
    from orgflow.modules.tasks.models import Task

    project = Project.objects.create(
        code="PRJ-1", name="Launch", owner=c.target["hana"], created_by=c.w.users["alice"]
    )
    Task.objects.create(
        title="Ship it",
        assignee=c.target["hana"],
        created_by=c.w.users["alice"],
        context_type=project_services.CONTEXT,
        context_id=str(project.pk),
    )


def _dangerous_cells(content: str) -> tuple[list[str], int]:
    bad, canaries = [], 0
    for row in csv.reader(io.StringIO(content)):
        for cell in row:
            if CANARY in cell:
                canaries += 1
            if cell.startswith(_DANGEROUS) and not _NUMBER.match(cell):
                bad.append(cell[:60])
    return bad, canaries


# One route can export several reports; each one is exercised. ``{run}`` is the payroll run.
VARIANTS: dict[str, tuple[str, ...]] = {
    "api/v1/finance/reports/export": (
        "report=expenses&group=employee",
        "report=expenses&group=department",
        "report=unpaid",
        "report=budgets",
        "report=advances",
    ),
    "api/v1/sales/reports/export": (
        "report=quotations&group=owner",
        "report=invoices&group=customer",
        "report=invoices&group=owner",
        "report=aging",
        "report=sales&group=item",
    ),
    "api/v1/payroll/reports/export": (
        "report=lines&run={run}",
        "report=run-summary&group=department&run={run}",
        "report=components&run={run}",
        "report=month-over-month",
    ),
    # The default is the approved applications of the current year; the matrix world's applications
    # are pending and a week ahead (next year near New Year). Two whole years and every status keep
    # the test independent of the date.
    "api/v1/leave/reports/summary/export": ("status=all&from={year}-01-01&to={next_year}-12-30",),
    "api/v1/projects/reports/summary/export": ("report=projects", "report=workload"),
    "api/v1/reports/employees/export": (
        "group=department",
        "group=branch",
        "group=job_title",
    ),
    "api/v1/attendance/reports/monthly/export": ("group=employee", "group=department"),
    "api/v1/tasks/reports/summary/export": ("group=assignee", "group=department"),
    "api/v1/requisitions/reports/summary/export": ("group=type", "group=department"),
    "api/v1/training/reports/summary/export": ("group=employee", "group=department"),
}
CASES = [(key, variant) for key in EXPORTS for variant in VARIANTS.get(key[1], ("",))]


def test_every_export_is_listed() -> None:
    routes = {r.removeprefix("api/v1/") for _, r in EXPORTS}
    # A new export route must be added to VARIANTS and the planted-text setup, so a missing one
    # fails here instead of going untested.
    assert routes == {
        "attendance/reports/monthly/export",
        "finance/reports/export",
        "leave/reports/summary/export",
        "payroll/reports/export",
        "projects/reports/summary/export",
        "reports/departments/<str:department_id>/export",
        "reports/employees/export",
        "requisitions/reports/summary/export",
        "sales/reports/export",
        "tasks/reports/summary/export",
        "forms/submissions/export",
        "training/reports/summary/export",
    }, sorted(routes)
    assert len(CASES) >= 28, len(CASES)


@pytest.mark.parametrize(
    "key,variant", CASES, ids=[f"{k[1].removeprefix('api/v1/')}?{v}" for k, v in CASES]
)
def test_csv_exports_neutralize_formulas(key: tuple[str, str], variant: str) -> None:
    spec: Spec = MATRIX[key]
    c = _ctx()
    holder = _holder(c, spec)
    # The planted text is in the database before the holder exports.
    _add_records_the_matrix_world_lacks(c)
    assert _plant_formulas() > 0
    _add_payroll_formulas(c)
    path = spec.path(c, True)
    year = dt.date.today().year
    if variant:
        query = variant.format(run=c.target["pay_run"].pk, year=year, next_year=year + 1)
        path = path.split("?")[0] + "?" + query
    response = _client(holder).get(path)
    assert response.status_code == 200, (path, response.content[:300])
    assert "csv" in response["Content-Type"]
    content = response.content.decode("utf-8")
    bad, canaries = _dangerous_cells(content)
    assert not bad, bad[:5]
    if "month-over-month" not in path:  # figures only; every other export carries free text
        assert canaries > 0, f"{path}: the planted text never reached the export (test is vacuous)"
    if canaries:
        assert "'=cmd|" in content, "planted text arrived without the neutralizing quote"


def test_the_cell_check_itself_flags_a_formula() -> None:
    assert _dangerous_cells("a,=1+1\n")[0] == ["=1+1"]
    assert _dangerous_cells("a,'=1+1\n,-12.50\n")[0] == []


def test_connection_is_not_left_in_a_failed_state() -> None:
    assert not connection.needs_rollback
