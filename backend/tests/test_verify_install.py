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


def test_the_push_key_file_is_checked_for_its_mode(settings: Any, tmp_path: Path) -> None:
    installed()
    key = tmp_path / "fcm.json"
    key.write_text("{}")
    settings.ORGFLOW_PUSH_PROVIDER, settings.ORGFLOW_PUSH_ENABLED = "fcm", True
    settings.ORGFLOW_FCM_PROJECT_ID, settings.ORGFLOW_FCM_CREDENTIALS_FILE = "p", str(key)
    key.chmod(0o640)
    out, error = run()
    assert error is None and "WARN  push: the Firebase key file is -rw-r-----; use 600" in out
    key.chmod(0o600)
    assert "PASS  push: through Firebase Cloud Messaging (project p" in run()[0]
    key.unlink()
    assert "WARN  push: the Firebase key file can no longer be read" in run()[0]


def test_the_files_directory_must_exist_and_be_writable(settings: Any, tmp_path: Path) -> None:
    installed()
    settings.ORGFLOW_FILES_DIR = str(tmp_path / "missing")
    out, error = run()
    assert error is None and "WARN  files directory:" in out  # a warning outside production
    settings.ORGFLOW_ENV = "production"
    out, error = run("--allow-non-production")
    assert "FAIL  files directory" in out and error is not None
    settings.ORGFLOW_ENV = "test"
    shared = tmp_path / "files"
    shared.mkdir()
    shared.chmod(0o755)
    settings.ORGFLOW_FILES_DIR = str(shared)
    out, error = run()
    assert error is None
    assert "PASS  files directory is writable" in out
    assert "WARN  files directory: drwxr-xr-x lets other users read the files" in out
    assert "PASS  files directory space" in out
    shared.chmod(0o700)
    assert "lets other users read" not in run()[0]


def test_a_files_directory_that_cannot_be_read_is_reported_not_a_traceback(
    settings: Any, tmp_path: Path
) -> None:
    installed()
    outer = tmp_path / "outer"
    (outer / "files").mkdir(parents=True)
    settings.ORGFLOW_FILES_DIR = str(outer / "files")
    outer.chmod(0)
    try:
        out, error = run()
        assert error is None and "WARN  files directory: " in out and "cannot be read" in out
        settings.ORGFLOW_ENV = "production"
        out, error = run()
        assert "FAIL  files directory: " in out and error is not None
    finally:
        outer.chmod(0o700)


def test_a_files_directory_that_is_not_writable_follows_the_environment(
    settings: Any, tmp_path: Path
) -> None:
    installed()
    shared = tmp_path / "files"
    shared.mkdir()
    shared.chmod(0o500)
    settings.ORGFLOW_FILES_DIR = str(shared)
    try:
        out, error = run()
        assert error is None and "WARN  files directory: " in out and "not writable" in out
        settings.ORGFLOW_ENV = "production"
        out, error = run()
        assert "FAIL  files directory: " in out and error is not None
    finally:
        shared.chmod(0o700)


def test_a_module_with_pending_migrations_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    from types import SimpleNamespace

    from django.db.migrations.executor import MigrationExecutor

    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services

    installed()
    module_services.set_module("tasks", True, actor=SYSTEM_ACTOR)
    monkeypatch.setattr(
        MigrationExecutor,
        "migration_plan",
        lambda self, targets, clean_start=False: [(SimpleNamespace(app_label="tasks"), False)],
    )
    out, error = run()
    assert error is not None
    assert "FAIL  module migrations: modules with pending migrations: tasks" in out


def test_a_worker_that_never_scheduled_anything_is_a_warning() -> None:
    import datetime as dt

    from orgflow.common import clock
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.jobs.models import PeriodicRun
    from orgflow.modules.modules import services as module_services

    installed()
    module_services.set_module("tasks", True, actor=SYSTEM_ACTOR)  # has an hourly periodic task
    out, error = run()
    assert error is None and "WARN  jobs worker: the worker has not scheduled" in out
    PeriodicRun.objects.create(task="tasks.reminders", last_enqueued_at=clock.now())
    out, error = run()
    assert error is None and "PASS  jobs worker: " in out and "periodic tasks" in out
    PeriodicRun.objects.all().update(last_enqueued_at=clock.now() - dt.timedelta(hours=5))
    assert (
        "WARN  jobs worker: the worker has not scheduled its periodic tasks for 300 minutes"
        in run()[0]
    )


def test_every_module_that_is_on_has_its_migrations() -> None:
    installed()
    out, error = run()
    assert error is None and "PASS  module migrations: " in out


def test_a_stored_switch_for_an_unknown_module_is_a_warning() -> None:
    from orgflow.modules.modules.models import ModuleState

    installed()
    ModuleState.objects.create(module_key="retired_module", enabled=False)
    out, error = run()
    assert error is None
    assert "WARN  module switches: stored for modules this release does not have: retired" in out


def test_services_are_asked_only_when_requested(monkeypatch: pytest.MonkeyPatch) -> None:
    import subprocess

    installed()
    assert "service orgflow" not in run()[0]
    answers = {"orgflow-web": "active", "orgflow-worker": "inactive"}

    def fake(cmd: list[str], **kwargs: Any) -> Any:
        return subprocess.CompletedProcess(cmd, 0, stdout=answers[cmd[2]] + "\n")

    monkeypatch.setattr("shutil.which", lambda name: "/bin/systemctl")
    monkeypatch.setattr(subprocess, "run", fake)
    out, error = run("--services")
    assert "PASS  service orgflow-web: active" in out
    assert "FAIL  service orgflow-worker: orgflow-worker is inactive" in out
    assert error is not None
