"""P1-A spike S1 and S8 checks: stack compatibility and repo tooling."""

import json
import subprocess
import sys
from pathlib import Path

import django
import psycopg
import pytest
from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.core.management import call_command
from django.db import connection
from rest_framework.test import APIClient

REPO = Path(__file__).resolve().parents[2]
BACKEND = REPO / "backend"


def test_django_version_is_6_1() -> None:
    assert django.VERSION[:2] == (6, 1)


def test_health_is_public_and_ok(client: object) -> None:
    response = APIClient().get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_django_test_client_fixture(client) -> None:  # type: ignore[no-untyped-def]
    assert client.get("/api/v1/health").status_code == 200


def test_request_factory_fixture(rf) -> None:  # type: ignore[no-untyped-def]
    assert rf.get("/api/v1/health").path == "/api/v1/health"


def test_settings_fixture_override(settings) -> None:  # type: ignore[no-untyped-def]
    settings.TIME_ZONE = "Asia/Dhaka"
    assert settings.TIME_ZONE == "Asia/Dhaka"


@pytest.mark.django_db
def test_database_is_postgres_with_migrator_role() -> None:
    with connection.cursor() as cursor:
        cursor.execute("select current_user, current_setting('server_version_num')::int")
        user, version = cursor.fetchone()
    assert user == "orgflow_migrator"
    assert version >= 180000  # PostgreSQL 18


@pytest.mark.django_db(transaction=True)
def test_transactional_database_marker() -> None:
    with connection.cursor() as cursor:
        cursor.execute("select count(*) from django_content_type")
        assert cursor.fetchone() is not None


@pytest.mark.django_db
def test_app_role_cannot_run_ddl() -> None:
    """Role split: the runtime role has no DDL rights in the migrated database."""
    db = settings.DATABASES["default"]
    with psycopg.connect(dbname=connection.settings_dict["NAME"], user="orgflow_app") as conn:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            conn.execute("create table p1a_should_not_exist (x int)")
    assert db["USER"] == "orgflow_migrator"


def test_argon2_hasher_roundtrip() -> None:
    encoded = make_password("correct horse battery staple")
    assert encoded.startswith("argon2$")
    assert check_password("correct horse battery staple", encoded)
    assert not check_password("wrong", encoded)


def test_openapi_schema_valid_without_warnings(tmp_path: Path) -> None:
    target = tmp_path / "schema.json"
    call_command(
        "spectacular",
        "--validate",
        "--fail-on-warn",
        "--format",
        "openapi-json",
        "--file",
        str(target),
    )
    schema = json.loads(target.read_text())
    assert "/api/v1/health" in schema["paths"]


def test_committed_schema_is_current(tmp_path: Path) -> None:
    target = tmp_path / "schema.json"
    call_command("spectacular", "--format", "openapi-json", "--file", str(target))
    committed = REPO / "packages" / "api-client" / "openapi.json"
    assert json.loads(committed.read_text()) == json.loads(target.read_text()), (
        "run `make schema` and commit the result"
    )


LINT_IMPORTS = str(Path(sys.executable).parent / "lint-imports")


def _run(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(args, capture_output=True, text=True, check=False, cwd=BACKEND)


def test_import_linter_passes_on_real_config() -> None:
    result = _run(LINT_IMPORTS, ".importlinter")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "KEPT" in result.stdout  # the contract was really evaluated


def test_import_linter_fails_on_violating_fixture() -> None:
    result = _run(LINT_IMPORTS, "boundary_fixture/.importlinter")
    assert result.returncode != 0
    assert "BROKEN" in result.stdout


def test_module_interface_contract_fails_on_internal_import() -> None:
    result = _run(LINT_IMPORTS, "--config", "boundary_fixture/.importlinter-interfaces")
    assert result.returncode != 0
    assert "boundary_fixture.pkg_a.bad imports boundary_fixture.pkg_b.models" in result.stdout
    assert "pkg_a.good" not in result.stdout  # importing an interface is allowed


@pytest.mark.django_db
def test_app_role_gets_dml_by_default_privileges_but_no_ddl() -> None:
    role = settings.ORGFLOW_DB_APP_ROLE
    with connection.cursor() as cursor:
        cursor.execute("CREATE TABLE p1b_grant_probe (id int)")
        cursor.execute(
            "SELECT has_table_privilege(%s, 'p1b_grant_probe', 'SELECT, INSERT, UPDATE, DELETE'),"
            " has_table_privilege(%s, 'django_content_type', 'SELECT'),"
            " has_schema_privilege(%s, 'public', 'CREATE')",
            [role, role, role],
        )
        assert cursor.fetchone() == (True, True, False)


def test_secret_scanner_blocks_planted_secret(tmp_path: Path) -> None:
    planted = tmp_path / "leak.py"
    planted.write_text('db_password = "' + "x9Kd8sLq2" + 'Pw0aZ1"\n')  # fake value
    result = subprocess.run(
        [sys.executable, str(REPO / "scripts" / "secret_scan.py"), str(planted)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 1
    assert "possible assigned credential" in result.stdout


def test_secret_scanner_passes_clean_file(tmp_path: Path) -> None:
    clean = tmp_path / "ok.py"
    clean.write_text("password = os.environ['ORGFLOW_DB_PASSWORD']\n")
    result = subprocess.run(
        [sys.executable, str(REPO / "scripts" / "secret_scan.py"), str(clean)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0
