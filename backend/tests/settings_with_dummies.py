"""Test settings whose registry includes the dummy modules (cross-process cache test, demos)."""

from tests.settings import *  # noqa: F403

ORGFLOW_MODULE_MANIFESTS = [  # noqa: F405
    *ORGFLOW_MODULE_MANIFESTS,  # noqa: F405
    *(f"tests.dummy_modules.manifest_{k}" for k in ("platform", "a", "b", "c", "pay")),
]
ROOT_URLCONF = "tests.urls_dummy_app"
