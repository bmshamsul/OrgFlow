"""Writes the permission sets of the demo access levels and the enabled modules with all their
features as JSON (run through ``manage.py shell`` against a test database that has run migrate; the
Android menu test reads the file: mobile/test-support/roleFixtures.json).

    cd backend && ORGFLOW_ENV=test DJANGO_SETTINGS_MODULE=tests.settings_with_dummies \\
      uv run python manage.py shell -v0 -c "exec(open('../scripts/export_role_fixtures.py').read())"
"""

import json
import os

from orgflow.modules.accounts.authorization import sync_permissions
from orgflow.modules.accounts.baseline import ADMINISTRATOR_BASELINE
from orgflow.modules.accounts.management.commands.seed_demo_company import ACCOUNTS, LEVELS
from orgflow.modules.modules import interface as registry

sync_permissions()
ORDER = ("own", "reports", "department", "branch", "organization")


def merge(grants):
    out = {}
    for code, scope in grants:
        scopes = out.setdefault(code, [])
        if scope not in scopes:
            scopes.append(scope)
    return {code: sorted(s, key=ORDER.index) for code, s in out.items()}


roles = {}
for local, person, levels in ACCOUNTS:
    names = ("Employee", *levels) if person else ()
    grants = [g for name in names for g in LEVELS[name][1]]
    if person is None:
        grants = [(code, "organization") for code in ADMINISTRATOR_BASELINE]
    roles[local] = {"employee": bool(person), "permissions": merge(grants)}
modules = [
    {"key": m.key, "features": [f"{m.key}.{f.key}" for f in m.features]}
    for m in registry.current().registry
    if m.available
]
path = os.path.join(os.getcwd(), "..", "mobile", "test-support", "roleFixtures.json")
with open(path, "w") as handle:
    json.dump({"modules": modules, "roles": roles}, handle, indent=1, sort_keys=True)
print("written", len(roles), "roles,", len(modules), "modules")
