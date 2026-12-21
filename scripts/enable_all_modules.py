"""Switch on every optional module (run through ``manage.py shell``). Used by the rehearsals
(scripts/rehearse-install.sh, scripts/drill-backup-restore.sh) so that they run with all modules.
Dependencies first; a module that cannot be switched on yet is retried, then reported."""

from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import interface as module_registry
from orgflow.modules.modules import services as module_services

pending = [
    m.key for m in module_registry.current().registry if m.kind == "optional" and m.available
]
for _ in range(5):
    left = []
    for key in pending:
        try:
            module_services.set_module(key, True, actor=SYSTEM_ACTOR)
        except Exception:  # noqa: BLE001 (waits for a dependency; retried below)
            left.append(key)
    pending = left
print(f"modules switched on; left off: {', '.join(pending) or 'none'}")
if pending:
    raise SystemExit(1)
