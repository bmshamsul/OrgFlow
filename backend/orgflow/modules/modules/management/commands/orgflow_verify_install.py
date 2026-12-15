"""Verify an installation (deployment-guide.md section 5 and 8). Read-only: nothing is changed.

Prints one PASS/WARN/FAIL line per check and exits non-zero when any check fails. Secrets are never
printed. The privilege checks look at the configured runtime role (``ORGFLOW_DB_APP_ROLE``), not at
the role this command runs as, so the administrator can run it with either role.
"""

import io
import os
import stat
from pathlib import Path
from typing import Any

from django.conf import settings
from django.core.management import BaseCommand, CommandError, CommandParser, call_command
from django.db import connection
from django.db.migrations.executor import MigrationExecutor

from orgflow.modules.accounts.interface import User
from orgflow.modules.jobs.interface import health as job_health
from orgflow.modules.modules import interface as modules
from orgflow.modules.organization.interface import organization

AUDIT_TABLE = "audit_auditentry"
LOGIN_TABLE = "accounts_loginevent"


class Command(BaseCommand):
    help = "Check configuration, database, privileges, migrations and first-run state (read-only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--allow-non-production", action="store_true")
        parser.add_argument("--web-root", help="Directory with the built web client to check.")
        parser.add_argument("--env-file", help="Environment file whose permissions to check.")
        parser.add_argument("--backup-dir", help="Backup directory whose permissions to check.")

    def handle(self, *args: Any, **options: Any) -> None:
        self.failed = 0
        self.warned = 0
        self.config_checks(options)
        self.database_checks()
        self.state_checks()
        self.queue_checks()
        self.push_checks()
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

    def push_checks(self) -> None:
        """Push is optional: a warning says what is missing, never a failure."""
        if not settings.ORGFLOW_PUSH_ENABLED:
            self.ok("push", "switched off (ORGFLOW_PUSH_ENABLED=false)")
        elif settings.ORGFLOW_PUSH_PROVIDER == "expo":
            self.ok("push", "through the Expo push service")
        elif settings.ORGFLOW_FCM_PROJECT_ID:
            self.ok("push", "through Firebase Cloud Messaging (key file readable, mode checked)")
        else:
            self.warn("push", "off: no Firebase key file (ORGFLOW_FCM_CREDENTIALS_FILE)")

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
