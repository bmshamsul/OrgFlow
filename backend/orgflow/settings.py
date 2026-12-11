"""Minimal P1-A settings. Environment-driven; full validation arrives in P1-B.

Deliberately NOT installed: django.contrib.auth. The custom user model is created in
P1-E; installing the default auth app now would create tables that must never exist.
"""

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

# Required. No default: the process must not start without a deployment-provided key.
SECRET_KEY = os.environ["ORGFLOW_SECRET_KEY"]
DEBUG = os.environ.get("ORGFLOW_DEBUG", "false").lower() == "true"
ALLOWED_HOSTS = [
    h for h in os.environ.get("ORGFLOW_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",") if h
]

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "rest_framework",
    "drf_spectacular",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
]

ROOT_URLCONF = "orgflow.urls"
WSGI_APPLICATION = "orgflow.wsgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": os.environ.get("ORGFLOW_DB_NAME", "orgflow_dev"),
        "USER": os.environ.get("ORGFLOW_DB_USER", "orgflow_migrator"),
        "PASSWORD": os.environ.get("ORGFLOW_DB_PASSWORD", ""),
        "HOST": os.environ.get("ORGFLOW_DB_HOST", ""),
        "PORT": os.environ.get("ORGFLOW_DB_PORT", ""),
    }
}

PASSWORD_HASHERS = ["django.contrib.auth.hashers.Argon2PasswordHasher"]

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "UNAUTHENTICATED_USER": None,
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
}

SPECTACULAR_SETTINGS = {
    "TITLE": "OrgFlow API",
    "VERSION": "0.0.0",
    "SERVE_INCLUDE_SCHEMA": False,
}

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
USE_TZ = True
TIME_ZONE = "UTC"
