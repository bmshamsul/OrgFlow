"""Test settings: the test environment, run as the migrator role (pytest-django creates the test
database), with a throwaway secret key. Values already in the environment win."""

import atexit
import os
import secrets
import shutil
import tempfile

os.environ.setdefault("ORGFLOW_SECRET_KEY", secrets.token_urlsafe(50))
os.environ.setdefault("ORGFLOW_ENV", "test")
os.environ.setdefault("ORGFLOW_DB_USER", "orgflow_migrator")
# Stored files go to a temporary folder for this run, removed at the end (never backend/var).
if not os.environ.get("ORGFLOW_FILES_DIR"):
    _files = tempfile.mkdtemp(prefix="orgflow-test-files-")
    os.environ["ORGFLOW_FILES_DIR"] = _files
    atexit.register(shutil.rmtree, _files, True)
# Tests read module state on every call (no cross-test staleness).
os.environ.setdefault("ORGFLOW_MODULE_STATE_TTL_SECONDS", "0")

from orgflow.settings import *  # noqa: E402, F403

# Faster Argon2 in tests; the production parameters are asserted in test_accounts_passwords.
PASSWORD_HASHERS = ["tests.hashers.FastArgon2Hasher"]
MAILERS = {"default": {"BACKEND": "django.core.mail.backends.locmem.EmailBackend"}}

# Production uses the shared database cache (orgflow.settings.CACHES); tests keep a per-process
# cache for speed. tests/test_config.py proves the production value and the cache table.
CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
