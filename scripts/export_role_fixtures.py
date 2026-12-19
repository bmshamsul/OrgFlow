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
from orgflow.modules.accounts.models import Permission
from orgflow.modules.modules import interface as registry

ORDER = ("own", "reports", "department", "branch", "organization")


def merge(grants):
    out = {}
    for code, scope in grants:
        scopes = out.setdefault(code, [])
        if scope not in scopes:
            scopes.append(scope)
    return {code: sorted(s, key=ORDER.index) for code, s in out.items()}


def build():
    """The fixture content (needs a database that has run migrate). The backend test
    test_role_fixtures compares it with the committed file."""
    sync_permissions()
    roles = {}
    for local, person, levels in ACCOUNTS:
        names = ("Employee", *levels) if person else ()
        grants = [g for name in names for g in LEVELS[name][1]]
        if person is None and "Owner" in levels:  # the built-in Owner level: everything
            everything = Permission.objects.filter(is_registered=True).values_list(
                "code", flat=True
            )
            grants = [(code, "organization") for code in everything]
        elif person is None:
            grants = [(code, "organization") for code in ADMINISTRATOR_BASELINE]
        roles[local] = {"employee": bool(person), "permissions": merge(grants)}
    modules = [
        {"key": m.key, "features": [f"{m.key}.{f.key}" for f in m.features]}
        for m in registry.current().registry
        if m.available
    ]
    return {"modules": modules, "roles": roles}


PATH = os.path.join(os.getcwd(), "..", "mobile", "test-support", "roleFixtures.json")

if __name__ != "export_role_fixtures":  # run through manage.py shell, not imported by the test
    data = build()
    with open(PATH, "w") as handle:
        json.dump(data, handle, indent=1, sort_keys=True)
    print("written", len(data["roles"]), "roles,", len(data["modules"]), "modules")
