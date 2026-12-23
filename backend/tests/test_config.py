"""Fail-fast configuration (P1-B: missing secret, DEBUG in production, bad values)."""

import os
import secrets
import subprocess
import sys
from pathlib import Path

import pytest
from django.core.exceptions import ImproperlyConfigured

from orgflow.common.config import load_config

BACKEND = Path(__file__).resolve().parents[1]
KEY = secrets.token_urlsafe(50)
PRODUCTION = {
    "ORGFLOW_ENV": "production",
    "ORGFLOW_SECRET_KEY": KEY,
    "ORGFLOW_ALLOWED_HOSTS": "orgflow.example.org",
    "ORGFLOW_DB_NAME": "orgflow",
    "ORGFLOW_DB_USER": "orgflow_app",
    "ORGFLOW_PUBLIC_URL": "https://orgflow.example.org",
    "ORGFLOW_FILES_DIR": "/var/lib/orgflow/files",
}


def problems(env: dict[str, str]) -> str:
    with pytest.raises(ImproperlyConfigured) as info:
        load_config(env)
    return str(info.value)


def test_email_is_optional_and_validated() -> None:
    assert not load_config(PRODUCTION).email_configured
    config = load_config(
        {
            **PRODUCTION,
            "ORGFLOW_EMAIL_HOST": "smtp.example.org",
            "ORGFLOW_EMAIL_FROM": "no-reply@x.org",
        }
    )
    assert config.email_configured and config.email_port == 587 and config.email_use_tls


def test_push_settings_default_on_and_are_validated() -> None:
    config = load_config(PRODUCTION)
    assert config.push_enabled and config.expo_push_url.endswith("/--/api/v2/push/send")
    assert config.expo_access_token == "" and "secret-value" not in repr(config)
    custom = load_config(
        {**PRODUCTION, "ORGFLOW_PUSH_ENABLED": "false", "ORGFLOW_EXPO_ACCESS_TOKEN": "secret-value"}
    )
    assert not custom.push_enabled and custom.expo_access_token == "secret-value"
    assert "secret-value" not in repr(custom)  # never printed with the rest of the config
    for bad in (
        "http://exp.host/send",
        "https://exp.host/other",
        "ftp://x/send",
        "https://u:p@x/send",
    ):
        text = problems({**PRODUCTION, "ORGFLOW_EXPO_PUSH_URL": bad})
        assert "ORGFLOW_EXPO_PUSH_URL" in text and "p@x" not in text
    assert "ORGFLOW_PUSH_ENABLED" in problems({**PRODUCTION, "ORGFLOW_PUSH_ENABLED": "maybe"})


def test_valid_production_config() -> None:
    config = load_config(PRODUCTION)
    assert config.is_production and not config.debug
    assert config.allowed_hosts == ("orgflow.example.org",)
    assert config.behind_proxy is True


def test_environment_defaults_to_production() -> None:
    message = problems({"ORGFLOW_SECRET_KEY": KEY})
    assert "ORGFLOW_ALLOWED_HOSTS is required" in message


def test_missing_secret_key_is_rejected() -> None:
    assert "ORGFLOW_SECRET_KEY is required" in problems({**PRODUCTION, "ORGFLOW_SECRET_KEY": ""})


def test_short_or_development_secret_key_is_rejected() -> None:
    assert "at least 50" in problems({**PRODUCTION, "ORGFLOW_SECRET_KEY": "short"})
    insecure = "django-insecure-" + "x" * 50
    assert "development key" in problems({**PRODUCTION, "ORGFLOW_SECRET_KEY": insecure})


def test_debug_true_in_production_is_rejected() -> None:
    assert "ORGFLOW_DEBUG must be false" in problems({**PRODUCTION, "ORGFLOW_DEBUG": "true"})


def test_debug_allowed_in_development() -> None:
    config = load_config(
        {"ORGFLOW_ENV": "development", "ORGFLOW_SECRET_KEY": KEY, "ORGFLOW_DEBUG": "1"}
    )
    assert config.debug and config.allowed_hosts == ("localhost", "127.0.0.1")
    assert config.db_user == "orgflow_app"


@pytest.mark.parametrize(
    ("name", "value", "fragment"),
    [
        ("ORGFLOW_ENV", "staging", "ORGFLOW_ENV must be one of"),
        ("ORGFLOW_DEBUG", "maybe", "ORGFLOW_DEBUG must be true or false"),
        ("ORGFLOW_ALLOWED_HOSTS", "*", "must not contain '*'"),
        ("ORGFLOW_ALLOWED_HOSTS", "bad host!", "invalid host name"),
        ("ORGFLOW_DB_PORT", "99999", "ORGFLOW_DB_PORT must be a port number"),
        ("ORGFLOW_DB_APP_ROLE", "App; DROP", "ORGFLOW_DB_APP_ROLE"),
        ("ORGFLOW_LOG_LEVEL", "LOUD", "ORGFLOW_LOG_LEVEL must be one of"),
        ("ORGFLOW_MIN_APP_VERSION", "v1", "ORGFLOW_MIN_APP_VERSION"),
        ("ORGFLOW_DB_USER", "", "ORGFLOW_DB_USER is required"),
        ("ORGFLOW_PUBLIC_URL", "", "ORGFLOW_PUBLIC_URL is required"),
        ("ORGFLOW_PUBLIC_URL", "http://orgflow.example.org", "must use https"),
        ("ORGFLOW_PUBLIC_URL", "https://orgflow.example.org/app", "must be a base URL"),
        ("ORGFLOW_PUBLIC_URL", "https://u:p@orgflow.example.org", "must not contain credentials"),
        ("ORGFLOW_EMAIL_HOST", "smtp.example.org", "ORGFLOW_EMAIL_FROM is required"),
    ],
)
def test_invalid_values_are_rejected(name: str, value: str, fragment: str) -> None:
    assert fragment in problems({**PRODUCTION, name: value})


def test_all_problems_are_reported_together_without_values() -> None:
    secret = "s" * 60
    message = problems(
        {"ORGFLOW_ENV": "production", "ORGFLOW_SECRET_KEY": secret, "ORGFLOW_DEBUG": "true"}
    )
    assert "ORGFLOW_DEBUG" in message and "ORGFLOW_ALLOWED_HOSTS" in message
    assert "ORGFLOW_DB_NAME" in message
    assert secret not in message


def _start(
    env: dict[str, str], settings_module: str = "orgflow.settings"
) -> subprocess.CompletedProcess[str]:
    clean = {k: v for k, v in os.environ.items() if not k.startswith("ORGFLOW_")}
    return subprocess.run(  # noqa: S603
        [sys.executable, "manage.py", "check"],
        cwd=BACKEND,
        env={**clean, **env, "DJANGO_SETTINGS_MODULE": settings_module},
        capture_output=True,
        text=True,
        check=False,
    )


def test_process_refuses_to_start_with_bad_environment() -> None:
    result = _start({**PRODUCTION, "ORGFLOW_DEBUG": "true"})
    assert result.returncode != 0
    assert "OrgFlow refuses to start" in result.stderr
    assert KEY not in result.stderr + result.stdout


def test_process_refuses_to_start_without_secret_key() -> None:
    result = _start({"ORGFLOW_ENV": "development"})
    assert result.returncode != 0
    assert "ORGFLOW_SECRET_KEY is required" in result.stderr


def test_process_starts_with_valid_environment() -> None:
    result = _start({"ORGFLOW_ENV": "development", "ORGFLOW_SECRET_KEY": KEY})
    assert result.returncode == 0, result.stderr


def test_process_refuses_to_start_with_invalid_module_registry() -> None:
    result = _start(
        {"ORGFLOW_ENV": "development", "ORGFLOW_SECRET_KEY": KEY}, "tests.settings_bad_registry"
    )
    assert result.returncode != 0
    assert "Invalid module registry" in result.stderr
    assert "names platform service 'audit' in requires" in result.stderr
    assert "requires unknown module 'missing'" in result.stderr


# --- files (P2-A) -------------------------------------------------------------------------------


def test_files_dir_is_required_in_production_and_must_be_absolute() -> None:
    env = {k: v for k, v in PRODUCTION.items() if k != "ORGFLOW_FILES_DIR"}
    assert "ORGFLOW_FILES_DIR is required" in problems(env)
    assert "must be an absolute path" in problems({**PRODUCTION, "ORGFLOW_FILES_DIR": "files"})
    config = load_config(PRODUCTION)
    assert config.files_dir == "/var/lib/orgflow/files" and config.files_max_bytes == 100 * 1024**2
    assert config.files_accel_prefix == "" and "pdf" in config.files_allowed_types


def test_files_dir_is_optional_outside_production() -> None:
    config = load_config({"ORGFLOW_ENV": "development", "ORGFLOW_SECRET_KEY": KEY})
    assert config.files_dir == ""  # settings falls back to backend/var/files


@pytest.mark.parametrize("value", ["0", "-5", "abc", "100", str(500 * 1024**2 + 1), str(10**12)])
def test_files_max_bytes_is_validated(value: str) -> None:
    assert "ORGFLOW_FILES_MAX_BYTES" in problems({**PRODUCTION, "ORGFLOW_FILES_MAX_BYTES": value})


def test_files_allowed_types_and_accel_prefix_are_validated() -> None:
    assert "ORGFLOW_FILES_ALLOWED_TYPES" in problems(
        {**PRODUCTION, "ORGFLOW_FILES_ALLOWED_TYPES": "pdf,exe"}
    )
    config = load_config({**PRODUCTION, "ORGFLOW_FILES_ALLOWED_TYPES": "pdf, PNG"})
    assert config.files_allowed_types == ("pdf", "png")
    assert "ORGFLOW_FILES_ACCEL_PREFIX" in problems(
        {**PRODUCTION, "ORGFLOW_FILES_ACCEL_PREFIX": "http://evil/"}
    )
    assert (
        load_config(
            {**PRODUCTION, "ORGFLOW_FILES_ACCEL_PREFIX": "/protected-files"}
        ).files_accel_prefix
        == "/protected-files"
    )


def test_files_limit_defaults_to_100_mb_and_may_be_raised_to_500_mb() -> None:
    assert load_config(PRODUCTION).files_unattached_max_bytes == 500 * 1024**2
    raised = {**PRODUCTION, "ORGFLOW_FILES_MAX_BYTES": str(500 * 1024**2)}
    assert load_config(raised).files_max_bytes == 500 * 1024**2


def test_nginx_hsts_covers_subdomains_without_preload() -> None:
    root = Path(__file__).resolve().parents[2] / "deploy" / "nginx"
    for name in ("orgflow-security-headers.conf", "orgflow.conf.template"):
        lines = [
            line
            for line in (root / name).read_text().splitlines()
            if "Strict-Transport-Security" in line
        ]
        assert lines, name
        for line in lines:
            assert "max-age=31536000; includeSubDomains" in line
            assert "preload" not in line
