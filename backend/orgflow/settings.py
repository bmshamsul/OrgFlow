"""OrgFlow settings, built from validated environment variables (orgflow.common.config).

Deliberately NOT installed: django.contrib.auth. The custom user model is created in P1-E;
installing the default auth app now would create tables that must never exist.
"""

import os
from pathlib import Path

from orgflow.common.config import load_config
from orgflow.version import __version__

BASE_DIR = Path(__file__).resolve().parent.parent
CONFIG = load_config(os.environ)

ORGFLOW_ENV = CONFIG.environment
SECRET_KEY = CONFIG.secret_key
DEBUG = CONFIG.debug
ALLOWED_HOSTS = list(CONFIG.allowed_hosts)
ORGFLOW_MIN_APP_VERSION = CONFIG.minimum_app_version
ORGFLOW_DB_APP_ROLE = CONFIG.db_app_role
ORGFLOW_BEHIND_PROXY = CONFIG.behind_proxy
ORGFLOW_TRUSTED_PROXIES = CONFIG.trusted_proxies
ORGFLOW_CLIENT_IP_HEADER = CONFIG.client_ip_header

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "rest_framework",
    "drf_spectacular",
    "orgflow.modules.modules",
    "orgflow.modules.audit",
    "orgflow.modules.jobs",
    "orgflow.modules.organization",
    "orgflow.modules.people",
    "orgflow.modules.accounts",
    "orgflow.modules.files",
    "orgflow.modules.notifications",
    "orgflow.modules.printing",
    "orgflow.modules.approvals",
    "orgflow.modules.leave",
    "orgflow.modules.hr",
    "orgflow.modules.attendance",
    "orgflow.modules.payroll",
    "orgflow.modules.requisitions",
    "orgflow.modules.finance",
    "orgflow.modules.sales",
    "orgflow.modules.announcements",
    "orgflow.modules.messaging",
    "orgflow.modules.documents",
    "orgflow.modules.calendar",
    "orgflow.modules.tasks",
    "orgflow.modules.projects",
    "orgflow.modules.forms",
    "orgflow.modules.recruitment",
    "orgflow.modules.performance",
    "orgflow.modules.training",
]

# Production registry: platform services, core capabilities and the optional business modules.
ORGFLOW_MODULE_MANIFESTS = [
    f"orgflow.modules.{key}.manifest"
    for key in (
        "modules",
        "audit",
        "files",
        "notifications",
        "printing",
        "approvals",
        "jobs",
        "organization",
        "accounts",
        "people",
        # Optional business modules: metadata only in Phase 1 (listed, cannot be enabled yet).
        "hr",
        "attendance",
        "leave",
        "payroll",
        "requisitions",
        "tasks",
        "projects",
        "finance",
        "sales",
        "announcements",
        "messaging",
        "documents",
        "calendar",
        "forms",
        "recruitment",
        "performance",
        "training",
    )
]
ORGFLOW_MODULE_STATE_TTL_SECONDS = CONFIG.module_state_ttl

# File storage (platform service `files`): local disk behind the FileStorage interface (DR-15).
# Production requires ORGFLOW_FILES_DIR; development uses backend/var/files (ignored by git).
ORGFLOW_FILES_DIR = CONFIG.files_dir or str(BASE_DIR / "var" / "files")
ORGFLOW_FILES_MAX_BYTES = CONFIG.files_max_bytes
ORGFLOW_FILES_ACCEL_PREFIX = CONFIG.files_accel_prefix
ORGFLOW_FILES_ALLOWED_TYPES = CONFIG.files_allowed_types
ORGFLOW_FILES_UNATTACHED_MAX_COUNT = CONFIG.files_unattached_max_count
ORGFLOW_FILES_UNATTACHED_MAX_BYTES = CONFIG.files_unattached_max_bytes

# Push delivery (platform service `notifications`, feature notifications.push, DR-07).
ORGFLOW_PUSH_ENABLED = CONFIG.push_enabled
ORGFLOW_PUSH_PROVIDER = CONFIG.push_provider
ORGFLOW_FCM_CREDENTIALS_FILE = CONFIG.fcm_credentials_file
ORGFLOW_FCM_PROJECT_ID = CONFIG.fcm_project_id
ORGFLOW_EXPO_PUSH_URL = CONFIG.expo_push_url
ORGFLOW_EXPO_ACCESS_TOKEN = CONFIG.expo_access_token

MIDDLEWARE = [
    "orgflow.common.middleware.RequestIdMiddleware",
    "orgflow.common.middleware.AccessLogMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    # Sets the CSRF cookie for GET /auth/csrf; DRF views are CSRF-exempt at this layer and the
    # session authentication class enforces CSRF itself (security-architecture.md 3a.1).
    "django.middleware.csrf.CsrfViewMiddleware",
    "orgflow.common.middleware.AppVersionMiddleware",
    "orgflow.common.middleware.ApiHeadersMiddleware",
    "orgflow.modules.audit.middleware.ExportAuditMiddleware",
]

ROOT_URLCONF = "orgflow.urls"
WSGI_APPLICATION = "orgflow.wsgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": CONFIG.db_name,
        "USER": CONFIG.db_user,
        "PASSWORD": CONFIG.db_password,
        "HOST": CONFIG.db_host,
        "PORT": CONFIG.db_port,
        # Persistent connections suit gunicorn's long-lived workers. The development server starts a
        # thread per request, so persistent connections there pile up until PostgreSQL runs out.
        "CONN_MAX_AGE": 0 if CONFIG.environment == "development" else 60,
    }
}

# Argon2id with time cost above the library default (3a.8 item 5; benchmarked in P1-K).
PASSWORD_HASHERS = ["orgflow.modules.accounts.passwords.OrgFlowArgon2Hasher"]
AUTH_PASSWORD_VALIDATORS = [
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
        "OPTIONS": {"min_length": 12},
    },
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {
        "NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator",
        "OPTIONS": {"user_attributes": ("email", "display_name")},
    },
]

REST_FRAMEWORK = {
    # Session first: a request presenting both a session cookie and a bearer token is treated as
    # session-authenticated, so CSRF is enforced (3a.1).
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "orgflow.modules.accounts.authentication.SessionCookieAuthentication",
        "orgflow.modules.accounts.authentication.BearerTokenAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": ["orgflow.modules.modules.gates.GatePermission"],
    "UNAUTHENTICATED_USER": None,
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "DEFAULT_PAGINATION_CLASS": "orgflow.common.pagination.PagePagination",
    "PAGE_SIZE": 25,
    "DEFAULT_THROTTLE_RATES": {"system_info": "60/min", "auth": "30/min"},
    "EXCEPTION_HANDLER": "orgflow.common.errors.exception_handler",
    "DEFAULT_SCHEMA_CLASS": "orgflow.modules.modules.schema.DeclaredAutoSchema",
}

# Shared cache (throttle counters are the same in every worker process). Table created by
# migration modules.0002_cache_table; no extra service and no new dependency.
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.db.DatabaseCache",
        "LOCATION": "orgflow_cache",
    }
}

SPECTACULAR_SETTINGS = {
    "TITLE": "OrgFlow API",
    "VERSION": __version__,
    "SERVE_INCLUDE_SCHEMA": False,
}

# Security headers (security-architecture.md; nginx adds TLS and HSTS in production).
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
SECURE_CROSS_ORIGIN_OPENER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"
CSRF_COOKIE_SECURE = CONFIG.is_production
# The web client takes the token from GET auth/csrf and never reads the cookie.
CSRF_COOKIE_HTTPONLY = True
CSRF_COOKIE_SAMESITE = "Lax"
CSRF_TRUSTED_ORIGINS = [CONFIG.public_url]
CSRF_FAILURE_VIEW = "orgflow.common.errors.csrf_failure"

# OrgFlow sessions and tokens (accounts.SessionService; security-architecture.md 3a.1, 3a.2).
ORGFLOW_PUBLIC_URL = CONFIG.public_url
ORGFLOW_SESSION_COOKIE = "__Host-orgflow_session" if CONFIG.is_production else "orgflow_session"
ORGFLOW_SESSION_COOKIE_SECURE = CONFIG.is_production
ORGFLOW_WEB_IDLE_SECONDS = 30 * 60
ORGFLOW_WEB_ABSOLUTE_SECONDS = 12 * 60 * 60
ORGFLOW_ACCESS_TOKEN_SECONDS = 15 * 60
ORGFLOW_REFRESH_TOKEN_SECONDS = 30 * 24 * 60 * 60
ORGFLOW_MOBILE_ABSOLUTE_SECONDS = 90 * 24 * 60 * 60
ORGFLOW_RESET_TOKEN_SECONDS = 30 * 60
# Login throttling from LoginEvent (3a.4): pair limit, per-IP ceiling, window and delays.
ORGFLOW_LOGIN_PAIR_LIMIT = 5
ORGFLOW_LOGIN_IP_LIMIT = 30
ORGFLOW_LOGIN_ACCOUNT_LIMIT = 20
ORGFLOW_LOGIN_WINDOW_SECONDS = 15 * 60
ORGFLOW_LOGIN_DELAYS = (30, 60, 300, 900)
# Two-step sign-in: a challenge lives 5 minutes; wrong codes slow the account after this many.
ORGFLOW_TWO_STEP_CHALLENGE_SECONDS = 5 * 60
ORGFLOW_TWO_STEP_FAILURE_LIMIT = 5
ORGFLOW_TWO_STEP_CHALLENGE_ATTEMPTS = 5

# Optional SMTP (DR-18): self-service password reset is offered only when configured.
ORGFLOW_EMAIL_CONFIGURED = CONFIG.email_configured
MAILERS = {
    "default": {
        "BACKEND": "django.core.mail.backends.smtp.EmailBackend",
        "OPTIONS": {
            "host": CONFIG.email_host,
            "port": CONFIG.email_port,
            "username": CONFIG.email_user,
            "password": CONFIG.email_password,
            "use_tls": CONFIG.email_use_tls,
            "timeout": 10,
        },
    }
}
DEFAULT_FROM_EMAIL = CONFIG.email_from or "no-reply@localhost"
if CONFIG.behind_proxy:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "filters": {
        "request_id": {"()": "orgflow.common.logs.RequestIdFilter"},
        "redact": {"()": "orgflow.common.logs.RedactionFilter"},
    },
    "formatters": {"json": {"()": "orgflow.common.logs.JsonFormatter"}},
    "handlers": {
        "console": {
            "class": "logging.StreamHandler",
            "formatter": "json",
            "filters": ["request_id", "redact"],
        }
    },
    "root": {"handlers": ["console"], "level": CONFIG.log_level},
    "loggers": {"django": {"level": "WARNING", "propagate": True}},
}

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
USE_TZ = True
TIME_ZONE = "UTC"
