"""Verify an installation (deployment-guide.md section 5 and 8). Read-only: nothing is changed.

Prints one PASS/WARN/FAIL line per check and exits non-zero when any check fails. Secrets are never
printed. The privilege checks look at the configured runtime role (``ORGFLOW_DB_APP_ROLE``), not at
the role this command runs as, so the administrator can run it with either role.
"""

import io
import os
import shutil
import stat
import subprocess  # noqa: S404  # nosec B404 (systemctl, fixed arguments, only with --services)
from pathlib import Path
from typing import Any

from django.apps import apps
from django.conf import settings
from django.core.management import BaseCommand, CommandError, CommandParser, call_command
from django.db import connection
from django.db.migrations.executor import MigrationExecutor

from orgflow.modules.accounts.interface import User
from orgflow.modules.jobs.interface import health as job_health
from orgflow.modules.modules import interface as modules
from orgflow.modules.modules.models import ModuleState
from orgflow.modules.organization.interface import organization

SERVICES = ("orgflow-web", "orgflow-worker")
MIN_FREE_BYTES = 1024**3  # warn below 1 GiB free in the files directory
AUDIT_TABLE = "audit_auditentry"
LOGIN_TABLE = "accounts_loginevent"


class Command(BaseCommand):
    help = "Check configuration, database, privileges, migrations and first-run state (read-only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--allow-non-production", action="store_true")
        parser.add_argument("--web-root", help="Directory with the built web client to check.")
        parser.add_argument("--env-file", help="Environment file whose permissions to check.")
        parser.add_argument("--backup-dir", help="Backup directory whose permissions to check.")
        parser.add_argument(
            "--services",
            action="store_true",
            help="Also ask systemd whether orgflow-web and orgflow-worker are active.",
        )

    def handle(self, *args: Any, **options: Any) -> None:
        self.failed = 0
        self.warned = 0
        self.config_checks(options)
        self.database_checks()
        self.state_checks()
        self.module_checks()
        self.queue_checks()
        self.service_checks(options)
        self.push_checks()
        self.files_dir_checks()
        self.file_checks(options)
        summary = f"{self.failed} failed, {self.warned} warnings"
        if self.failed:
            raise CommandError(f"Installation verification FAILED ({summary}).")
        self.stdout.write(self.style.SUCCESS(f"Installation verification passed ({summary})."))

    # --- reporting -----------------------------------------------------------------------------

    def ok(self, name: str, detail: str = "") -> None:
        self.stdout.write(f"PASS  {name}" + (f": {detail}" if detail else ""))

    def warn(self, name: str, detail: str) -> None:
        self.warned += 1
        self.stdout.write(self.style.WARNING(f"WARN  {name}: {detail}"))

    def fail(self, name: str, detail: str) -> None:
        self.failed += 1
        self.stdout.write(self.style.ERROR(f"FAIL  {name}: {detail}"))

    def expect(self, name: str, passed: bool, detail: str = "", *, failure: str = "") -> None:
        if passed:
            self.ok(name, detail)
        else:
            self.fail(name, failure or detail)

    # --- checks --------------------------------------------------------------------------------

    def config_checks(self, options: dict[str, Any]) -> None:
        production = settings.ORGFLOW_ENV == "production"
        if production:
            self.ok("environment", "production")
        elif options["allow_non_production"]:
            self.warn("environment", f"{settings.ORGFLOW_ENV} (allowed by --allow-non-production)")
        else:
            self.fail("environment", f"{settings.ORGFLOW_ENV}; an installation runs in production")
        self.expect("debug is off", not settings.DEBUG)
        self.expect("allowed hosts are explicit", bool(settings.ALLOWED_HOSTS))
        self.expect(
            "public URL", settings.ORGFLOW_PUBLIC_URL.startswith("https://") or not production
        )
        out = io.StringIO()
        try:
            call_command("check", deploy=True, stdout=out, stderr=out, fail_level="ERROR")
            findings = [line for line in out.getvalue().splitlines() if line.startswith("?:")]
            if findings:
                self.warn(
                    "django check --deploy",
                    f"{len(findings)} warning(s): " + "; ".join(findings)[:300],
                )
            else:
                self.ok("django check --deploy")
        except CommandError as error:
            self.fail("django check --deploy", str(error)[:300])

    def database_checks(self) -> None:
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT current_user, version()")
                user, version = cursor.fetchone()
                self.ok("database connection", f"as {user}; {version.split(',')[0]}")
                if user != settings.ORGFLOW_DB_APP_ROLE:
                    detail = (
                        f"connected as {user}, the runtime role is {settings.ORGFLOW_DB_APP_ROLE}"
                    )
                    if settings.ORGFLOW_ENV == "production":
                        self.fail("service connects as the runtime role", detail)
                    else:
                        self.warn("service connects as the runtime role", detail)
                executor = MigrationExecutor(connection)
                pending = executor.migration_plan(executor.loader.graph.leaf_nodes())
                self.expect("migrations applied", not pending, failure=f"{len(pending)} pending")
                role = settings.ORGFLOW_DB_APP_ROLE
                cursor.execute(
                    "SELECT rolsuper, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = %s",
                    [role],
                )
                row = cursor.fetchone()
                if row is None:
                    self.fail("runtime role", f"{role} does not exist")
                    return
                self.expect(
                    "runtime role is not privileged",
                    not any(row),
                    f"{role} (no superuser, createrole or createdb)",
                    failure=f"{role} has superuser, createrole or createdb",
                )
                cursor.execute("SELECT has_schema_privilege(%s, 'public', 'CREATE')", [role])
                self.expect("runtime role cannot create schema objects", not cursor.fetchone()[0])
                cursor.execute(
                    "SELECT bool_or(has_table_privilege(%s, %s, p)) FROM unnest("
                    "ARRAY['UPDATE','DELETE','TRUNCATE']) AS p",
                    [role, AUDIT_TABLE],
                )
                self.expect(
                    "audit log is append-only for the runtime role",
                    not cursor.fetchone()[0],
                    failure=f"{role} can UPDATE, DELETE or TRUNCATE {AUDIT_TABLE}",
                )
                cursor.execute(
                    "SELECT bool_or(has_table_privilege(%s, %s, p)) FROM unnest("
                    "ARRAY['UPDATE','DELETE','TRUNCATE']) AS p",
                    [role, LOGIN_TABLE],
                )
                self.expect(
                    "login history is append-only for the runtime role",
                    not cursor.fetchone()[0],
                    failure=f"{role} can UPDATE, DELETE or TRUNCATE {LOGIN_TABLE}",
                )
                cursor.execute("SELECT has_table_privilege(%s, %s, 'INSERT')", [role, AUDIT_TABLE])
                self.expect("runtime role can write audit entries", cursor.fetchone()[0])
        except Exception as error:  # noqa: BLE001 (report any failure, never a traceback with secrets)
            self.fail("database", f"{type(error).__name__}")

    def state_checks(self) -> None:
        try:
            registry = modules.current().registry
            self.ok("module registry", f"{len(list(registry))} modules")
        except Exception as error:  # noqa: BLE001
            self.fail("module registry", type(error).__name__)
        try:
            org = organization()
            self.expect(
                "organization exists", org is not None, failure="run bootstrap_organization"
            )
            self.expect(
                "an active user exists",
                User.objects.filter(is_active=True).exists(),
                failure="run bootstrap_organization",
            )
        except Exception as error:  # noqa: BLE001
            self.fail("first-run state", type(error).__name__)

    def module_checks(self) -> None:
        """Every module that is on has all of its migrations applied, and the stored switches name
        only modules this release knows."""
        try:
            registry = modules.current().registry
            executor = MigrationExecutor(connection)
            pending = {
                migration.app_label
                for migration, _backwards in executor.migration_plan(
                    executor.loader.graph.leaf_nodes()
                )
            }
            known = {m.key for m in registry}
            unknown = sorted(set(ModuleState.objects.values_list("module_key", flat=True)) - known)
            enabled = [m.key for m in registry if modules.current().state.is_module_enabled(m.key)]
            behind = sorted(k for k in enabled if k in pending)
            not_installed = sorted(k for k in enabled if not apps.is_installed(_app_name(k)))
        except Exception as error:  # noqa: BLE001
            self.fail("module migrations", type(error).__name__)
            return
        self.expect(
            "module migrations",
            not behind and not not_installed,
            f"{len(enabled)} modules on, every migration applied",
            failure=(
                f"modules with pending migrations: {', '.join(behind) or 'none'}; "
                f"on but not installed in this release: {', '.join(not_installed) or 'none'}"
            ),
        )
        if unknown:
            self.warn(
                "module switches",
                f"stored for modules this release does not have: {', '.join(unknown)}",
            )

    def queue_checks(self) -> None:
        """A warning, not a failure: right after an upgrade the worker has only just restarted."""
        try:
            report = job_health()
        except Exception as error:  # noqa: BLE001
            self.fail("job queue", type(error).__name__)
            return
        counts = (
            f"{report['queued']} queued, {report['running']} running, "
            f"{report['failed_24h']} failed in 24 h"
        )
        if report["problems"]:
            for problem in report["problems"]:
                self.warn("job queue", problem)
        else:
            self.ok("job queue", counts)
        if report["worker_problem"]:
            self.warn("jobs worker", report["worker_problem"])
        elif report["periodic_tasks"]:
            ago = report["scheduled_ago_seconds"]
            self.ok(
                "jobs worker",
                f"{report['periodic_tasks']} periodic tasks, last scheduled {ago // 60} min ago",
            )
        else:
            self.ok("jobs worker", "no periodic task is on, nothing to schedule")

    def service_checks(self, options: dict[str, Any]) -> None:
        """Only with --services, and only on a host with systemd: a failure when a unit is down."""
        if not options["services"]:
            return
        systemctl = shutil.which("systemctl")
        if systemctl is None:
            self.warn("services", "systemctl is not available on this host")
            return
        for unit in SERVICES:
            result = subprocess.run(  # noqa: S603  # nosec B603 (fixed arguments, no shell)
                [systemctl, "is-active", unit],
                capture_output=True,
                text=True,
                timeout=10,
                check=False,
            )
            state = result.stdout.strip() or "unknown"
            self.expect(f"service {unit}", state == "active", state, failure=f"{unit} is {state}")

    def push_checks(self) -> None:
        """Push is optional: a warning says what is missing, never a failure."""
        if not settings.ORGFLOW_PUSH_ENABLED:
            self.ok("push", "switched off (ORGFLOW_PUSH_ENABLED=false)")
            return
        if settings.ORGFLOW_PUSH_PROVIDER == "expo":
            self.ok("push", "through the Expo push service")
            return
        path = settings.ORGFLOW_FCM_CREDENTIALS_FILE
        project = settings.ORGFLOW_FCM_PROJECT_ID  # set only when startup accepted the key file
        if not project:
            if path:
                self.warn("push", "off: the Firebase key file is not a usable service-account key")
            else:
                self.warn("push", "off: no Firebase key file (ORGFLOW_FCM_CREDENTIALS_FILE)")
            return
        if path:  # the key may have been loosened since startup
            try:
                mode = os.stat(path).st_mode
            except OSError:
                self.warn("push", "the Firebase key file can no longer be read")
                return
            if mode & 0o077:
                self.warn("push", f"the Firebase key file is {stat.filemode(mode)}; use 600")
                return
        self.ok(
            "push", f"through Firebase Cloud Messaging (project {project}, key file mode checked)"
        )

    def files_dir_checks(self) -> None:
        """The directory of uploaded files and generated payslips exists and the service can write
        to it. Nothing is created or written here."""
        path = Path(settings.ORGFLOW_FILES_DIR)
        production = settings.ORGFLOW_ENV == "production"

        def problem(message: str) -> None:
            if production:
                self.fail("files directory", message)
            else:
                self.warn("files directory", message)

        try:
            exists = path.is_dir()
            mode = path.stat().st_mode if exists else 0
        except OSError as error:
            problem(f"{path} cannot be read by the user running this check ({error.strerror})")
            return
        if not exists:
            problem(f"{path} does not exist (create it, owned by the service user)")
            return
        if os.access(path, os.W_OK | os.X_OK):
            self.ok("files directory is writable", str(path))
        else:
            problem(f"{path} is not writable by the user running this check")
        if mode & 0o007:
            self.warn("files directory", f"{stat.filemode(mode)} lets other users read the files")
        try:
            free = shutil.disk_usage(path).free
        except OSError:
            self.warn("files directory", "free space could not be read")
            return
        if free < MIN_FREE_BYTES:
            self.warn("files directory", f"only {free // 1024**2} MiB free")
        else:
            self.ok("files directory space", f"{free // 1024**3} GiB free")

    def file_checks(self, options: dict[str, Any]) -> None:
        if options["web_root"]:
            index = Path(options["web_root"]) / "index.html"
            text = index.read_text(encoding="utf-8") if index.is_file() else ""
            self.expect("web client present", bool(text), failure=f"{index} is missing")
            if text:
                self.expect(
                    "web client carries a CSP",
                    "Content-Security-Policy" in text,
                    failure="index.html has no Content-Security-Policy meta tag",
                )
        if options["env_file"]:
            self.mode_check(
                "environment file", options["env_file"], forbidden=stat.S_IRWXG | stat.S_IRWXO
            )
        if options["backup_dir"]:
            self.mode_check(
                "backup directory", options["backup_dir"], forbidden=stat.S_IRWXG | stat.S_IRWXO
            )

    def mode_check(self, name: str, path: str, *, forbidden: int) -> None:
        try:
            mode = os.stat(path).st_mode
        except OSError:
            self.fail(name, f"{path} is not readable here")
            return
        self.expect(
            f"{name} permissions",
            not (mode & forbidden),
            f"{stat.filemode(mode)}",
            failure=f"{stat.filemode(mode)} is too open",
        )


def _app_name(key: str) -> str:
    return f"orgflow.modules.{key}"
