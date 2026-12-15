"""Audit foundation (P1-C): entries, transactions, masking, truncation, severity, append-only."""

import threading
import uuid
from decimal import Decimal
from typing import Any

import psycopg
import pytest
from django.conf import settings
from django.db import connection, connections, transaction
from rest_framework.test import APIClient

from orgflow.common.request_context import (
    reset_client_ip,
    reset_request_id,
    set_client_ip,
    set_request_id,
)
from orgflow.modules.audit.interface import (
    KNOWN_ACTIONS,
    MASKED,
    Actor,
    AppendOnlyError,
    compute_changes,
    entries_for,
    record,
    security_entries,
)
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.audit.services import MAX_FIELDS, MAX_VALUE_LENGTH, TRUNCATED_SUFFIX
from orgflow.modules.modules.interface import ConsumerNotDeclared

USER = uuid.UUID("01a26692-0000-7000-8000-000000000001")


INSERT = (
    "INSERT INTO audit_auditentry (id, at, actor_type, actor_user_id, module, action, entity_type,"
    " entity_id, changes, context, severity, request_id)"
    " VALUES (gen_random_uuid(), now(), %s, %s, 'organization', %s, 'organization.department',"
    " %s, '{}', '{}', %s, NULL)"
)


def _record(**kwargs: Any) -> AuditEntry:
    params: dict[str, Any] = {
        "module": "organization",
        "action": "department.update",
        "entity_type": "organization.department",
        "entity_id": "d1",
    }
    params.update(kwargs)
    return record(**params)


@pytest.mark.django_db
def test_entry_has_actor_time_request_id_and_ip() -> None:
    rid, ip = set_request_id("req-audit-0001"), set_client_ip("203.0.113.7")
    try:
        entry = _record(actor=Actor(user_id=USER), before={"name": "A"}, after={"name": "B"})
    finally:
        reset_client_ip(ip)
        reset_request_id(rid)
    stored = AuditEntry.objects.get(pk=entry.pk)
    assert stored.actor_type == "user" and stored.actor_user_id == USER
    assert stored.request_id == "req-audit-0001" and stored.ip == "203.0.113.7"
    assert stored.at is not None and stored.id.version == 7
    assert stored.module == "organization" and stored.severity == "info"
    assert stored.changes == {"name": {"old": "A", "new": "B"}}


@pytest.mark.django_db
def test_system_actor_without_request_context() -> None:
    entry = _record()
    assert (entry.actor_type, entry.actor_user_id, entry.request_id, entry.ip) == (
        "system",
        None,
        None,
        None,
    )


@pytest.mark.django_db
def test_request_id_and_ip_come_from_the_http_middleware(settings: Any) -> None:
    from django.urls import path

    from orgflow.modules.modules.interface import PUBLIC, SYSTEM, DeclaredAPIView

    captured: list[AuditEntry] = []

    class Probe(DeclaredAPIView):
        module = SYSTEM
        access = PUBLIC

        def post(self, request: Any) -> Any:
            from rest_framework.response import Response

            captured.append(_record())
            return Response(status=204)

    import types

    urlconf = types.ModuleType("probe_urls")
    urlconf.urlpatterns = [path("probe", Probe.as_view())]  # type: ignore[attr-defined]
    settings.ROOT_URLCONF = urlconf
    response = APIClient().post(
        "/probe", REMOTE_ADDR="198.51.100.4", HTTP_X_REQUEST_ID="probe-req-1"
    )
    assert response.status_code == 204
    assert captured[0].request_id == "probe-req-1" and captured[0].ip == "198.51.100.4"


@pytest.mark.django_db
def test_forwarded_for_is_used_only_behind_the_proxy(settings: Any) -> None:
    from django.test import RequestFactory

    from orgflow.common.middleware import client_ip

    request = RequestFactory().get(
        "/", REMOTE_ADDR="127.0.0.1", HTTP_X_FORWARDED_FOR="1.2.3.4, 203.0.113.9"
    )
    settings.ORGFLOW_BEHIND_PROXY = False
    assert client_ip(request) == "127.0.0.1"
    settings.ORGFLOW_BEHIND_PROXY = True
    assert client_ip(request) == "203.0.113.9"  # rightmost: the address nginx saw
    assert client_ip(RequestFactory().get("/", REMOTE_ADDR="garbage")) is None
    # gunicorn on a unix socket (the deployed layout) leaves REMOTE_ADDR empty: that is the proxy.
    socket_request = RequestFactory().get("/", REMOTE_ADDR="", HTTP_X_FORWARDED_FOR="203.0.113.9")
    assert client_ip(socket_request) == "203.0.113.9"
    settings.ORGFLOW_BEHIND_PROXY = False
    assert client_ip(socket_request) is None


@pytest.mark.django_db(transaction=True)
def test_rolled_back_transaction_leaves_no_entry() -> None:
    with pytest.raises(RuntimeError), transaction.atomic():
        _record(entity_id="rolled-back")
        raise RuntimeError("change failed")
    assert not AuditEntry.objects.filter(entity_id="rolled-back").exists()
    with transaction.atomic():
        _record(entity_id="committed")
    assert AuditEntry.objects.filter(entity_id="committed").count() == 1


def test_diff_contains_only_changed_fields_including_added_and_removed() -> None:
    changes = compute_changes(
        {"name": "A", "code": "X", "removed": 1, "amount": Decimal("1.50")},
        {"name": "A", "code": "Y", "added": True, "amount": Decimal("1.50")},
    )
    assert changes == {
        "added": {"old": None, "new": True},
        "code": {"old": "X", "new": "Y"},
        "removed": {"old": 1, "new": None},
    }


def test_creation_and_deletion_diffs() -> None:
    assert compute_changes(None, {"name": "A"}) == {"name": {"old": None, "new": "A"}}
    assert compute_changes({"name": "A"}, None) == {"name": {"old": "A", "new": None}}


def test_values_are_json_safe() -> None:
    import datetime as dt

    changes = compute_changes(
        {},
        {
            "id": uuid.UUID(int=1),
            "on": dt.date(2026, 12, 12),
            "at": dt.datetime(2026, 12, 12, 1, 2, 3, tzinfo=dt.UTC),
            "tags": {"b", "a"},
            "nested": {"k": Decimal("2")},
        },
    )
    assert changes["id"]["new"] == str(uuid.UUID(int=1))
    assert changes["on"]["new"] == "2026-12-12"
    assert changes["at"]["new"] == "2026-12-12T01:02:03+00:00"
    assert changes["tags"]["new"] == ["a", "b"]
    assert changes["nested"]["new"] == {"k": "2"}


@pytest.mark.django_db
def test_sensitive_values_are_masked_and_never_stored() -> None:
    entry = _record(
        before={"bank_account": "DE89370400440532013000", "basic_pay": "4500.00", "note": "x"},
        after={
            "bank_account": "DE02120300000000202051",
            "basic_pay": "5000.00",
            "note": "y",
            "password": "hunter2",
        },
        sensitive_fields={"basic_pay"},
        context={"api_token": "s3cr3t-value", "affected_users": 3},
    )
    stored = AuditEntry.objects.get(pk=entry.pk)
    assert stored.changes["bank_account"] == {"old": MASKED, "new": MASKED, "masked": True}
    assert stored.changes["basic_pay"] == {"old": MASKED, "new": MASKED, "masked": True}
    assert stored.changes["password"] == {"old": None, "new": MASKED, "masked": True}
    assert stored.changes["note"] == {"old": "x", "new": "y"}
    assert stored.context == {"affected_users": 3, "api_token": MASKED}
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT changes::text || context::text FROM audit_auditentry WHERE id = %s", [entry.pk]
        )
        raw = cursor.fetchone()[0]
    for secret in (
        "DE89370400440532013000",
        "DE02120300000000202051",
        "4500.00",
        "5000.00",
        "hunter2",
        "s3cr3t-value",
    ):
        assert secret not in raw


def test_flags_and_timestamps_are_not_masked_by_name() -> None:
    changes = compute_changes(
        {"must_change_password": False, "password_changed_at": None, "password": "a"},
        {"must_change_password": True, "password_changed_at": "2026-12-12", "password": "b"},
    )
    assert changes["must_change_password"] == {"old": False, "new": True}
    assert changes["password_changed_at"]["new"] == "2026-12-12"
    assert changes["password"]["masked"] is True
    assert compute_changes({}, {"is_active": True}, {"is_active"})["is_active"]["masked"] is True


def test_unchanged_sensitive_field_is_not_reported() -> None:
    assert compute_changes({"password": "a"}, {"password": "a"}) == {}


def test_long_values_are_truncated() -> None:
    changes = compute_changes({}, {"description": "x" * (MAX_VALUE_LENGTH + 50)})
    value = changes["description"]["new"]
    assert value == "x" * MAX_VALUE_LENGTH + TRUNCATED_SUFFIX


def test_large_changes_keep_the_first_fields_and_count_the_rest() -> None:
    after = {f"field_{i:03d}": i for i in range(MAX_FIELDS + 20)}
    changes = compute_changes({}, after)
    assert len(changes) == MAX_FIELDS + 1
    assert changes["_truncated"] == {"omitted_fields": 20}
    assert "field_000" in changes and f"field_{MAX_FIELDS + 19:03d}" not in changes


@pytest.mark.django_db
def test_large_context_is_truncated() -> None:
    entry = _record(context={f"k{i:03d}": i for i in range(60)})
    assert entry.context["_truncated"] == {"omitted_keys": 10}


@pytest.mark.django_db
def test_security_severity_tag_and_filter() -> None:
    _record(action="role.update", entity_type="accounts.role", security=True)
    _record()
    assert [e.action for e in security_entries()] == ["role.update"]
    assert entries_for("organization.department", "d1").count() == 1


@pytest.mark.django_db
@pytest.mark.parametrize(
    "kwargs",
    [
        {"action": "Department.Update"},
        {"action": "nodot"},
        {"entity_type": "Bad Type"},
        {"after": {"bad name": 1}},
    ],
)
def test_invalid_codes_and_fields_are_rejected(kwargs: dict[str, Any]) -> None:
    from orgflow.common.errors import ValidationFailed

    with pytest.raises(ValidationFailed):
        _record(**kwargs)
    assert AuditEntry.objects.count() == 0


@pytest.mark.django_db
def test_module_must_declare_that_it_consumes_audit() -> None:
    with pytest.raises(ConsumerNotDeclared):
        _record(module="notifications")  # notifications does not consume audit
    with pytest.raises(ConsumerNotDeclared):
        _record(module="unknown")


def test_known_action_codes_are_well_formed() -> None:
    from orgflow.modules.audit.actions import ACTION_CODE

    assert all(ACTION_CODE.fullmatch(code) for code in KNOWN_ACTIONS)
    assert {"module.enable", "role_assignment.add", "user.deactivate", "session.revoke_all"} <= set(
        KNOWN_ACTIONS
    )


@pytest.mark.django_db
def test_code_refuses_updates_and_deletes() -> None:
    entry = _record()
    entry.action = "department.create"
    with pytest.raises(AppendOnlyError):
        entry.save()
    with pytest.raises(AppendOnlyError):
        entry.delete()
    with pytest.raises(AppendOnlyError):
        AuditEntry.objects.filter(pk=entry.pk).update(action="x.y")
    with pytest.raises(AppendOnlyError):
        AuditEntry.objects.all().delete()
    assert AuditEntry.objects.get(pk=entry.pk).action == "department.update"


@pytest.mark.django_db
def test_database_check_constraints() -> None:
    from django.db import IntegrityError

    with pytest.raises(IntegrityError), transaction.atomic(), connection.cursor() as cursor:
        cursor.execute(INSERT, ["user", None, "a.b", "1", "info"])
    with pytest.raises(IntegrityError), transaction.atomic(), connection.cursor() as cursor:
        cursor.execute(INSERT, ["system", None, "a.b", "1", "critical"])


@pytest.mark.django_db(transaction=True)
def test_update_delete_and_truncate_as_the_app_role_fail_at_the_database() -> None:
    entry = _record(entity_id="immutable")
    dbname = connection.settings_dict["NAME"]
    role = settings.ORGFLOW_DB_APP_ROLE
    with psycopg.connect(dbname=dbname, user=role, autocommit=True) as conn:
        row = conn.execute(
            "SELECT action FROM audit_auditentry WHERE id = %s", [entry.pk]
        ).fetchone()
        assert row == ("department.update",)
        conn.execute(INSERT, ["system", None, "department.create", "by-app-role", "info"])
        for statement in (
            "UPDATE audit_auditentry SET action = 'tampered.value'",
            "DELETE FROM audit_auditentry",
            "TRUNCATE audit_auditentry",
        ):
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                conn.execute(statement)
    assert AuditEntry.objects.get(pk=entry.pk).action == "department.update"
    assert AuditEntry.objects.filter(entity_id="by-app-role").count() == 1


@pytest.mark.django_db(transaction=True)
def test_concurrent_writes_are_all_recorded() -> None:
    threads, errors = 8, []
    per_thread = 25

    def worker(index: int) -> None:
        try:
            for n in range(per_thread):
                with transaction.atomic():
                    _record(entity_id=f"t{index}-{n}")
        except Exception as exc:  # noqa: BLE001 - surfaced through the errors list
            errors.append(exc)
        finally:
            connections.close_all()

    pool = [threading.Thread(target=worker, args=(i,)) for i in range(threads)]
    for t in pool:
        t.start()
    for t in pool:
        t.join()
    assert errors == []
    ids = list(AuditEntry.objects.filter(entity_id__startswith="t").values_list("id", flat=True))
    assert len(ids) == threads * per_thread == len(set(ids))


@pytest.mark.django_db(transaction=True)
def test_login_history_is_append_only_for_the_app_role() -> None:
    """Z-13: the runtime role can add login events but never change or remove them."""
    dbname = connection.settings_dict["NAME"]
    role = settings.ORGFLOW_DB_APP_ROLE
    with psycopg.connect(dbname=dbname, user=role, autocommit=True) as conn:
        conn.execute(
            "INSERT INTO accounts_loginevent (at, identifier_hash, channel, outcome, reason, "
            "user_agent) VALUES (now(), %s, 'web', 'failure', 'test', '')",
            ["h" * 64],
        )
        for statement in (
            "UPDATE accounts_loginevent SET outcome = 'success'",
            "DELETE FROM accounts_loginevent",
            "TRUNCATE accounts_loginevent",
        ):
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                conn.execute(statement)
