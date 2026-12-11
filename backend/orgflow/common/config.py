"""Environment-driven configuration with fail-fast validation (coding-standards.md 8).

``load_config`` reads ``ORGFLOW_*`` variables, collects every problem and raises one
``ImproperlyConfigured`` listing them, so the process refuses to start with a bad environment.
Messages name the variable but never include its value.
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass

from django.core.exceptions import ImproperlyConfigured

ENVIRONMENTS = ("development", "test", "production")
LOG_LEVELS = ("DEBUG", "INFO", "WARNING", "ERROR")
MIN_SECRET_KEY_LENGTH = 50
_TRUE = frozenset({"true", "1", "yes"})
_FALSE = frozenset({"false", "0", "no"})
_VERSION = re.compile(r"[0-9]+\.[0-9]+\.[0-9]+")
_HOST = re.compile(
    r"\.?[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*"
)
_IDENTIFIER = re.compile(r"[a-z_][a-z0-9_]{0,62}")
_DEV_DEFAULT_HOSTS = ("localhost", "127.0.0.1")


@dataclass(frozen=True)
class Config:
    environment: str
    secret_key: str
    debug: bool
    allowed_hosts: tuple[str, ...]
    db_name: str
    db_user: str
    db_password: str
    db_host: str
    db_port: str
    db_app_role: str
    log_level: str
    minimum_app_version: str
    behind_proxy: bool

    @property
    def is_production(self) -> bool:
        return self.environment == "production"


def _bool(env: Mapping[str, str], name: str, default: bool, problems: list[str]) -> bool:
    raw = env.get(name)
    if raw is None or raw.strip() == "":
        return default
    value = raw.strip().lower()
    if value in _TRUE:
        return True
    if value in _FALSE:
        return False
    problems.append(f"{name} must be true or false")
    return default


def load_config(env: Mapping[str, str]) -> Config:
    problems: list[str] = []

    environment = env.get("ORGFLOW_ENV", "production").strip() or "production"
    if environment not in ENVIRONMENTS:
        problems.append(f"ORGFLOW_ENV must be one of {', '.join(ENVIRONMENTS)}")
        environment = "production"
    production = environment == "production"

    secret_key = env.get("ORGFLOW_SECRET_KEY", "")
    if not secret_key.strip():
        problems.append("ORGFLOW_SECRET_KEY is required")
    elif len(secret_key) < MIN_SECRET_KEY_LENGTH:
        problems.append(f"ORGFLOW_SECRET_KEY must be at least {MIN_SECRET_KEY_LENGTH} characters")
    elif secret_key.startswith("django-insecure"):
        problems.append("ORGFLOW_SECRET_KEY must not be a Django development key")

    debug = _bool(env, "ORGFLOW_DEBUG", False, problems)
    if debug and production:
        problems.append("ORGFLOW_DEBUG must be false when ORGFLOW_ENV is production")

    raw_hosts = env.get("ORGFLOW_ALLOWED_HOSTS")
    if raw_hosts is None or not raw_hosts.strip():
        hosts: tuple[str, ...] = () if production else _DEV_DEFAULT_HOSTS
        if production:
            problems.append("ORGFLOW_ALLOWED_HOSTS is required when ORGFLOW_ENV is production")
    else:
        hosts = tuple(h.strip() for h in raw_hosts.split(",") if h.strip())
        for host in hosts:
            if host == "*":
                problems.append("ORGFLOW_ALLOWED_HOSTS must not contain '*'")
            elif not _HOST.fullmatch(host):
                problems.append("ORGFLOW_ALLOWED_HOSTS contains an invalid host name")

    db_name = env.get("ORGFLOW_DB_NAME", "" if production else "orgflow_dev").strip()
    default_user = {"development": "orgflow_app", "test": "orgflow_migrator"}.get(environment, "")
    db_user = env.get("ORGFLOW_DB_USER", default_user).strip()
    if production and not db_name:
        problems.append("ORGFLOW_DB_NAME is required when ORGFLOW_ENV is production")
    if production and not db_user:
        problems.append("ORGFLOW_DB_USER is required when ORGFLOW_ENV is production")
    db_port = env.get("ORGFLOW_DB_PORT", "").strip()
    if db_port and not (db_port.isdigit() and 0 < int(db_port) < 65536):
        problems.append("ORGFLOW_DB_PORT must be a port number")
    db_app_role = env.get("ORGFLOW_DB_APP_ROLE", "orgflow_app").strip()
    if not _IDENTIFIER.fullmatch(db_app_role):
        problems.append("ORGFLOW_DB_APP_ROLE must be a lowercase PostgreSQL role name")

    log_level = env.get("ORGFLOW_LOG_LEVEL", "INFO").strip().upper()
    if log_level not in LOG_LEVELS:
        problems.append(f"ORGFLOW_LOG_LEVEL must be one of {', '.join(LOG_LEVELS)}")
        log_level = "INFO"

    minimum_app_version = env.get("ORGFLOW_MIN_APP_VERSION", "0.0.0").strip()
    if not _VERSION.fullmatch(minimum_app_version):
        problems.append("ORGFLOW_MIN_APP_VERSION must look like 1.2.3")

    behind_proxy = _bool(env, "ORGFLOW_BEHIND_PROXY", production, problems)

    if problems:
        raise ImproperlyConfigured(
            "OrgFlow refuses to start; fix the environment:\n- " + "\n- ".join(problems)
        )
    return Config(
        environment=environment,
        secret_key=secret_key,
        debug=debug,
        allowed_hosts=hosts,
        db_name=db_name,
        db_user=db_user,
        db_password=env.get("ORGFLOW_DB_PASSWORD", ""),
        db_host=env.get("ORGFLOW_DB_HOST", "").strip(),
        db_port=db_port,
        db_app_role=db_app_role,
        log_level=log_level,
        minimum_app_version=minimum_app_version,
        behind_proxy=behind_proxy,
    )
