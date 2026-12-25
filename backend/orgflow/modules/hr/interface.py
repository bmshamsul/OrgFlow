"""Public interface of the ``hr`` module."""

from orgflow.modules.hr.completion import completion_of, register_completion_check
from orgflow.modules.hr.exits import (
    ExitInfo,
    register_settlement_status,
    write_history_exit,
)
from orgflow.modules.hr.exits import (
    info_of as exit_info,
)
from orgflow.modules.hr.exits import (
    types_for_payroll as exit_types,
)
from orgflow.modules.hr.history import backfill_joined
from orgflow.modules.hr.onboarding import ensure_onboarding
from orgflow.modules.hr.onboarding import sync_automatic_tasks as settle_tasks

__all__ = [
    "ExitInfo",
    "backfill_joined",
    "completion_of",
    "ensure_onboarding",
    "exit_info",
    "exit_types",
    "register_completion_check",
    "register_settlement_status",
    "settle_tasks",
    "write_history_exit",
]
