"""Writes {permission code: {org_only, sensitive}} for the permission audit.

    cd backend && ORGFLOW_ENV=test ORGFLOW_SECRET_KEY=<50+ chars> \
        DJANGO_SETTINGS_MODULE=tests.settings \
        uv run --no-sync python ../scripts/permission_audit_scopes.py /tmp/perm-scopes.json

Reads the module registry only (no database).
"""

import json
import sys

import django

django.setup()
from orgflow.modules.accounts.baseline import ORGANIZATION_ONLY  # noqa: E402
from orgflow.modules.modules import interface as registry  # noqa: E402

perms = {}
for module in registry.current().registry:
    for p in getattr(module, "permissions", ()):
        perms[p.code] = {
            "org_only": p.code in ORGANIZATION_ONLY,
            "sensitive": bool(getattr(p, "sensitive", False)),
        }
out = sys.argv[1] if len(sys.argv) > 1 else "perm-scopes.json"
with open(out, "w") as handle:
    json.dump(perms, handle, indent=1)
print(len(perms), "permissions")
