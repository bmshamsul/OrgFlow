"""Recruitment settings: the pipeline template copied to new openings, the default scorecard
criteria and how long the data of rejected and withdrawn candidates is kept."""

from collections.abc import Mapping
from typing import Any

from django.db import transaction

from orgflow.common import inputs
from orgflow.common.errors import ValidationFailed
from orgflow.modules.audit.interface import record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.recruitment import config, openings
from orgflow.modules.recruitment.config import MODULE, OPENINGS, actor_of, error

KINDS = ("applied", "screening", "interview", "offer", "hired", "rejected", "other")


def clean_stages(raw: Any) -> list[dict[str, str]]:
    if not isinstance(raw, list) or not 3 <= len(raw) <= 15:
        raise ValidationFailed(details=[error("stages", "INVALID", "List 3 to 15 stages.")])
    out: list[dict[str, str]] = []
    names: set[str] = set()
    for item in raw:
        if not isinstance(item, Mapping):
            raise ValidationFailed(details=[error("stages", "INVALID", "Each stage is an object.")])
        name = inputs.line(item, "name", limit=60, required=True, label="A stage name")
        kind = item.get("kind") or "other"
        if kind not in KINDS:
            raise ValidationFailed(details=[error("stages", "INVALID", "Unknown stage kind.")])
        if name.lower() in names:
            raise ValidationFailed(
                details=[error("stages", "DUPLICATE", "Each stage needs a different name.")]
            )
        names.add(name.lower())
        out.append({"name": name, "kind": kind})
    for kind in config.REQUIRED_KINDS:
        if sum(1 for s in out if s["kind"] == kind) != 1:
            raise ValidationFailed(
                details=[
                    error("stages", "REQUIRED", f"Keep exactly one “{kind}” stage (rename it).")
                ]
            )
    return out


@requires_module(MODULE, OPENINGS)
@transaction.atomic
def update(data: Mapping[str, Any], *, user: Any) -> None:
    row = config.settings_row()
    row = type(row).objects.select_for_update().get(pk=row.pk)
    before = {"retention_months": row.retention_months, "stages": [s["name"] for s in row.stages]}
    if "retention_months" in data:
        row.retention_months = (
            inputs.integer(
                data["retention_months"], "retention_months", minimum=1, maximum=120, required=True
            )
            or row.retention_months
        )
    if "stages" in data:
        row.stages = clean_stages(data["stages"])
    if "criteria" in data:
        row.criteria = openings.clean_criteria(data["criteria"])
    row.save()
    record(
        module=MODULE,
        action="recruitment_settings.update",
        entity_type="recruitment.settings",
        entity_id=row.pk,
        actor=actor_of(user),
        before=before,
        after={"retention_months": row.retention_months, "stages": [s["name"] for s in row.stages]},
    )
