"""Settings with a manifest whose management permission is not on the reviewed list."""

from tests.settings import *  # noqa: F403

ORGFLOW_MODULE_MANIFESTS = [*ORGFLOW_MODULE_MANIFESTS, "tests.bad_management_manifest"]  # noqa: F405
