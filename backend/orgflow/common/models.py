"""Abstract base model: UUIDv7 primary key and creation/update timestamps (database standards 1)."""

from datetime import datetime
from typing import Any

from django.db import models

from orgflow.common import clock
from orgflow.common.uuid7 import uuid7


def current_time() -> datetime:
    """Model default that reads the clock at call time, so tests can replace ``clock.now``."""
    return clock.now()


class BaseModel(models.Model):
    """Base for every OrgFlow table.

    ``updated_at`` is set on ``save()``; ``QuerySet.update()`` callers must set it themselves."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    created_at = models.DateTimeField(default=current_time, editable=False)
    updated_at = models.DateTimeField(default=current_time, editable=False)

    class Meta:
        abstract = True

    def save(self, *args: Any, **kwargs: Any) -> None:
        self.updated_at = clock.now()
        update_fields = kwargs.get("update_fields")
        if update_fields is not None:
            kwargs["update_fields"] = {*update_fields, "updated_at"}
        super().save(*args, **kwargs)
