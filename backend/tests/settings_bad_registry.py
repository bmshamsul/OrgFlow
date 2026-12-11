"""Settings whose module registry is invalid: Django setup must fail."""

from tests.settings import *  # noqa: F403

ORGFLOW_MODULE_MANIFESTS = [*ORGFLOW_MODULE_MANIFESTS, "tests.bad_manifest"]  # noqa: F405
