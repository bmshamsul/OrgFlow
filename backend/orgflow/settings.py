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

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "rest_framework",
    "drf_spectacular",
    "orgflow.modules.modules",
    "orgflow.modules.audit",
    "orgflow.modules.organization",
    "orgflow.modules.people",
]

# Production registry: platform services and core capabilities (metadata only in P1-B).
ORGFLOW_MODULE_MANIFESTS = [
    f"orgflow.modules.{key}.manifest"
    for key in (
        "modules",
        "audit",
        "files",
        "notifications",
        "approvals",
        "jobs",
        "organization",
        "accounts",
        "people",
    )
]

MIDDLEWARE = [
    "orgflow.common.middleware.RequestIdMiddleware",
    "orgflow.common.middleware.AccessLogMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "orgflow.common.middleware.ApiHeadersMiddleware",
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
        "CONN_MAX_AGE": 60,
    }
}

PASSWORD_HASHERS = ["django.contrib.auth.hashers.Argon2PasswordHasher"]

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [],
    "DEFAULT_PERMISSION_CLASSES": ["orgflow.modules.modules.gates.GatePermission"],
    "UNAUTHENTICATED_USER": None,
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "DEFAULT_PAGINATION_CLASS": "orgflow.common.pagination.PagePagination",
    "PAGE_SIZE": 25,
    "DEFAULT_THROTTLE_RATES": {"system_info": "60/min"},
    "EXCEPTION_HANDLER": "orgflow.common.errors.exception_handler",
    "DEFAULT_SCHEMA_CLASS": "orgflow.modules.modules.schema.DeclaredAutoSchema",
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
SESSION_COOKIE_SECURE = CONFIG.is_production
CSRF_COOKIE_SECURE = CONFIG.is_production
SESSION_COOKIE_HTTPONLY = True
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
