"""``orgflow_verify_install`` (P1-K): read-only installation checks."""

import io
import os
from pathlib import Path
from typing import Any

import pytest
from django.core.management import CommandError, call_command
from django.db import connection

from orgflow.modules.accounts.models import User
from orgflow.modules.organization import interface as org

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def production_like_mail(settings: Any) -> None:
    """The test settings use the in-memory mail backend, which ``check --deploy`` rejects."""
    settings.MAILERS = {"default": {"BACKEND": "django.core.mail.backends.smtp.EmailBackend"}}


def run(*args: str) -> tuple[str, str | None]:
    out = io.StringIO()
    try:
        call_command("orgflow_verify_install", "--allow-non-production", *args, stdout=out)
    except CommandError as error:
        return out.getvalue(), str(error)
    return out.getvalue(), None


def installed() -> None:
    org.create_organization({"name": "Example"})
    User.objects.create(email="admin@example.invalid", password="x" * 20)


def test_a_complete_installation_passes() -> None:
    installed()
    out, error = run()
    assert error is None, out
    assert "FAIL" not in out
    assert "audit log is append-only for the runtime role" in out
    assert "login history is append-only for the runtime role" in out


def test_an_empty_installation_fails_with_the_next_step() -> None:
    out, error = run()
    assert error is not None and "FAILED" in error
    assert "FAIL  organization exists: run bootstrap_organization" in out


def test_a_non_production_environment_fails_without_the_override() -> None:
    installed()
    out = io.StringIO()
    with pytest.raises(CommandError):
        call_command("orgflow_verify_install", stdout=out)
    assert "FAIL  environment" in out.getvalue()


def test_a_runtime_role_that_can_change_the_audit_log_fails() -> None:
    installed()
    with connection.cursor() as cursor:
        cursor.execute("GRANT UPDATE ON audit_auditentry TO orgflow_app")
    out, error = run()
    assert error is not None
    assert "FAIL  audit log is append-only for the runtime role" in out


def test_web_client_and_file_permission_checks(tmp_path: Path) -> None:
    installed()
    web = tmp_path / "web"
    web.mkdir()
    (web / "index.html").write_text("<html><head></head></html>")
    env = tmp_path / "orgflow.env"
    env.write_text("x")
    env.chmod(0o644)
    backups = tmp_path / "backups"
    backups.mkdir()
    backups.chmod(0o755)
    out, error = run("--web-root", str(web), "--env-file", str(env), "--backup-dir", str(backups))
    assert error is not None
    assert "FAIL  web client carries a CSP" in out
    assert "FAIL  environment file permissions" in out
    assert "FAIL  backup directory permissions" in out
    (web / "index.html").write_text('<meta http-equiv="Content-Security-Policy" content="x">')
    env.chmod(0o600)
    backups.chmod(0o700)
    out, error = run("--web-root", str(web), "--env-file", str(env), "--backup-dir", str(backups))
    assert error is None, out


def test_the_output_never_contains_the_secret_key() -> None:
    installed()
    out, _ = run()
    assert os.environ["ORGFLOW_SECRET_KEY"] not in out


def test_a_runtime_role_that_can_change_login_history_fails() -> None:
    installed()
    with connection.cursor() as cursor:
        cursor.execute("GRANT DELETE ON accounts_loginevent TO orgflow_app")
    out, error = run()
    assert error is not None
    assert "FAIL  login history is append-only for the runtime role" in out


def test_a_stuck_job_queue_is_a_warning_not_a_failure() -> None:
    import datetime as dt

    from orgflow.common import clock
    from orgflow.modules.jobs.models import Job

    installed()
    out, error = run()
    assert error is None and "PASS  job queue" in out
    Job.objects.create(
        task="files.purge_unlinked",
        module="files",
        run_at=clock.now() - dt.timedelta(hours=1),
    )
    out, error = run()
    assert error is None, out  # a warning: the worker may just have been restarted by an upgrade
    assert "WARN  job queue: the oldest due job has waited" in out


def test_push_is_reported_and_never_a_failure(settings: Any) -> None:
    installed()
    settings.ORGFLOW_PUSH_PROVIDER, settings.ORGFLOW_FCM_PROJECT_ID = "fcm", ""
    out, error = run()
    assert error is None and "WARN  push: off: no Firebase key file" in out
    settings.ORGFLOW_FCM_PROJECT_ID = "orgflow-demo"
    out, _ = run()
    assert "PASS  push: through Firebase Cloud Messaging" in out
    settings.ORGFLOW_PUSH_PROVIDER = "expo"
    assert "PASS  push: through the Expo push service" in run()[0]
    settings.ORGFLOW_PUSH_ENABLED = False
    assert "PASS  push: switched off" in run()[0]
