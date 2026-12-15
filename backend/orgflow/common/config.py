"""Environment-driven configuration with fail-fast validation (coding-standards.md 8).

``load_config`` reads ``ORGFLOW_*`` variables, collects every problem and raises one
``ImproperlyConfigured`` listing them, so the process refuses to start with a bad environment.
Messages name the variable but never include its value.
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from urllib.parse import urlsplit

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
FILE_TYPES = ("pdf", "png", "jpeg", "webp", "docx", "xlsx", "txt")
DEFAULT_FILES_MAX_BYTES = 10 * 1024 * 1024
MAX_FILES_MAX_BYTES = 100 * 1024 * 1024
DEFAULT_UNATTACHED_COUNT = 20
DEFAULT_UNATTACHED_BYTES = 100 * 1024 * 1024
DEFAULT_EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"


def _positive_int(
    env: Mapping[str, str], name: str, default: int, maximum: int, problems: list[str]
) -> int:
    raw = env.get(name, "").strip()
    if not raw:
        return default
    if not raw.isdigit() or not 1 <= int(raw) <= maximum:
        problems.append(f"{name} must be a number between 1 and {maximum}")
        return default
    return int(raw)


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
    public_url: str
    email_host: str
    email_port: int
    email_user: str
    email_password: str
    email_use_tls: bool
    email_from: str
    module_state_ttl: float
    files_dir: str
    files_max_bytes: int
    files_accel_prefix: str
    files_allowed_types: tuple[str, ...]
    files_unattached_max_count: int
    files_unattached_max_bytes: int
    # Push delivery through the Expo push service (DR-07). The access token is optional and secret.
    push_enabled: bool = True
    expo_push_url: str = DEFAULT_EXPO_PUSH_URL
    expo_access_token: str = field(default="", repr=False)

    @property
    def email_configured(self) -> bool:
        return bool(self.email_host)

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

    default_url = "" if production else "http://localhost:5173"
    public_url = env.get("ORGFLOW_PUBLIC_URL", default_url).strip().rstrip("/")
    if not public_url:
        problems.append("ORGFLOW_PUBLIC_URL is required when ORGFLOW_ENV is production")
    else:
        parts = urlsplit(public_url)
        if parts.scheme not in ("http", "https") or not parts.hostname or parts.path or parts.query:
            problems.append(
                "ORGFLOW_PUBLIC_URL must be a base URL such as https://orgflow.example.org"
            )
        elif production and parts.scheme != "https":
            problems.append("ORGFLOW_PUBLIC_URL must use https when ORGFLOW_ENV is production")
        elif parts.username or parts.password:
            problems.append("ORGFLOW_PUBLIC_URL must not contain credentials")

    email_host = env.get("ORGFLOW_EMAIL_HOST", "").strip()
    raw_port = env.get("ORGFLOW_EMAIL_PORT", "587").strip() or "587"
    email_port = int(raw_port) if raw_port.isdigit() and 0 < int(raw_port) < 65536 else 0
    if email_host and not email_port:
        problems.append("ORGFLOW_EMAIL_PORT must be a port number")
    email_from = env.get("ORGFLOW_EMAIL_FROM", "").strip()
    if email_host and "@" not in email_from:
        problems.append("ORGFLOW_EMAIL_FROM is required when ORGFLOW_EMAIL_HOST is set")
    email_use_tls = _bool(env, "ORGFLOW_EMAIL_USE_TLS", True, problems)

    raw_ttl = env.get("ORGFLOW_MODULE_STATE_TTL_SECONDS", "2").strip() or "2"
    try:
        module_state_ttl = float(raw_ttl)
    except ValueError:
        module_state_ttl = -1.0
    if not 0 <= module_state_ttl <= 60:
        problems.append("ORGFLOW_MODULE_STATE_TTL_SECONDS must be between 0 and 60")
        module_state_ttl = 2.0

    files_dir = env.get("ORGFLOW_FILES_DIR", "").strip()
    if production and not files_dir:
        problems.append("ORGFLOW_FILES_DIR is required when ORGFLOW_ENV is production")
    elif files_dir and not files_dir.startswith("/"):
        problems.append("ORGFLOW_FILES_DIR must be an absolute path")
    raw_max = env.get("ORGFLOW_FILES_MAX_BYTES", "").strip() or str(DEFAULT_FILES_MAX_BYTES)
    files_max_bytes = int(raw_max) if raw_max.isdigit() else 0
    if not 1024 <= files_max_bytes <= MAX_FILES_MAX_BYTES:
        problems.append(
            f"ORGFLOW_FILES_MAX_BYTES must be a number between 1024 and {MAX_FILES_MAX_BYTES}"
        )
        files_max_bytes = DEFAULT_FILES_MAX_BYTES
    raw_types = env.get("ORGFLOW_FILES_ALLOWED_TYPES", "").strip()
    files_allowed_types = (
        tuple(t.strip().lower() for t in raw_types.split(",") if t.strip())
        if raw_types
        else FILE_TYPES
    )
    unknown_types = sorted(set(files_allowed_types) - set(FILE_TYPES))
    if unknown_types or not files_allowed_types:
        problems.append(f"ORGFLOW_FILES_ALLOWED_TYPES may list only: {', '.join(FILE_TYPES)}")
        files_allowed_types = FILE_TYPES
    files_accel_prefix = env.get("ORGFLOW_FILES_ACCEL_PREFIX", "").strip()
    if files_accel_prefix and not re.fullmatch(
        r"/[A-Za-z0-9_./-]*[A-Za-z0-9_-]", files_accel_prefix
    ):
        problems.append(
            "ORGFLOW_FILES_ACCEL_PREFIX must be an internal nginx location such as /protected-files"
        )

    files_unattached_max_count = _positive_int(
        env, "ORGFLOW_FILES_UNATTACHED_MAX_COUNT", DEFAULT_UNATTACHED_COUNT, 1000, problems
    )
    files_unattached_max_bytes = _positive_int(
        env, "ORGFLOW_FILES_UNATTACHED_MAX_BYTES", DEFAULT_UNATTACHED_BYTES, 10**11, problems
    )

    push_enabled = _bool(env, "ORGFLOW_PUSH_ENABLED", True, problems)
    expo_push_url = env.get("ORGFLOW_EXPO_PUSH_URL", "").strip() or DEFAULT_EXPO_PUSH_URL
    push_parts = urlsplit(expo_push_url)
    if (
        push_parts.scheme not in ("https", "http")
        or not push_parts.hostname
        or push_parts.username
        or not push_parts.path.endswith("/send")
        or (production and push_parts.scheme != "https")
    ):
        problems.append(
            "ORGFLOW_EXPO_PUSH_URL must be an https URL ending in /send"
            " (http is accepted outside production)"
        )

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
        public_url=public_url,
        email_host=email_host,
        email_port=email_port,
        email_user=env.get("ORGFLOW_EMAIL_USER", ""),
        email_password=env.get("ORGFLOW_EMAIL_PASSWORD", ""),
        email_use_tls=email_use_tls,
        email_from=email_from,
        module_state_ttl=module_state_ttl,
        files_dir=files_dir,
        files_max_bytes=files_max_bytes,
        files_accel_prefix=files_accel_prefix,
        files_allowed_types=files_allowed_types,
        files_unattached_max_count=files_unattached_max_count,
        files_unattached_max_bytes=files_unattached_max_bytes,
        push_enabled=push_enabled,
        expo_push_url=expo_push_url,
        expo_access_token=env.get("ORGFLOW_EXPO_ACCESS_TOKEN", "").strip(),
    )
