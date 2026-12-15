"""Test settings whose registry includes the dummy modules (cross-process cache test, demos)."""

from tests.settings import *  # noqa: F403
from tests.settings import REST_FRAMEWORK as _BASE_REST_FRAMEWORK

ORGFLOW_MODULE_MANIFESTS = [  # noqa: F405
    *ORGFLOW_MODULE_MANIFESTS,  # noqa: F405
    *(f"tests.dummy_modules.manifest_{k}" for k in ("platform", "a", "b", "c", "pay")),
]
ROOT_URLCONF = "tests.urls_dummy_app"

# The browser journeys sign in from one address many times a minute; the production limit
# (30 per minute per address for the auth endpoints) would turn that into 429s.
_rates: dict[str, str] = dict(_BASE_REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"])  # type: ignore[arg-type]
_rates["auth"] = "1000/min"
REST_FRAMEWORK = {**_BASE_REST_FRAMEWORK, "DEFAULT_THROTTLE_RATES": _rates}

# The journeys run against a threaded development server where every request gets its own thread;
# persistent connections would pile up on a shared local PostgreSQL (max_connections is 100).
DATABASES = {  # noqa: F405
    "default": {**DATABASES["default"], "CONN_MAX_AGE": 0},  # noqa: F405
}
