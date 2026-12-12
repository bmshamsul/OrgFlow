"""Module and feature state (module-architecture.md 5; DR-40, DR-09). Manifests stay in code; the
database stores only whether an optional module or a configurable feature is on, plus a version
token that every change replaces so all workers reload (no Redis)."""

from django.db import models

from orgflow.common.models import BaseModel, current_time
from orgflow.common.uuid7 import uuid7


class ModuleState(BaseModel):
    module_key = models.CharField(max_length=50, unique=True)
    enabled = models.BooleanField(default=False)
    changed_by = models.UUIDField(null=True, blank=True)

    def __str__(self) -> str:
        return f"{self.module_key}={'on' if self.enabled else 'off'}"


class FeatureState(BaseModel):
    feature_key = models.CharField(max_length=100, unique=True)
    enabled = models.BooleanField()
    changed_by = models.UUIDField(null=True, blank=True)

    def __str__(self) -> str:
        return f"{self.feature_key}={'on' if self.enabled else 'off'}"


class StateVersion(models.Model):
    """One row. ``token`` changes on every module or feature change; providers compare it."""

    singleton = models.BooleanField(default=True, primary_key=True)
    token = models.UUIDField(default=uuid7)
    version = models.PositiveBigIntegerField(default=1)
    changed_at = models.DateTimeField(default=current_time)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(singleton=True), name="chk_stateversion_singleton"
            )
        ]

    def __str__(self) -> str:
        return f"module state version {self.version}"
