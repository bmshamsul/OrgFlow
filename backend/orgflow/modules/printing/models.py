"""The print design: a single current design pointing at one of its saved versions. Every save is a
new immutable version (append-only for the runtime role), so a document printed with an older
version can be printed again exactly as it was. Private: other modules use
``orgflow.modules.printing.interface``."""

from django.db import models

from orgflow.common.models import BaseModel


class PrintDesignVersion(BaseModel):
    number = models.PositiveIntegerField(unique=True)
    settings = models.JSONField()
    note = models.CharField(max_length=100, blank=True, default="")
    created_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ("-number",)

    def __str__(self) -> str:
        return f"Print design v{self.number}"


class PrintDesign(BaseModel):
    """The one company design (a row created by the migration). ``version`` is the current one."""

    singleton = models.BooleanField(default=True, editable=False)
    version = models.ForeignKey(PrintDesignVersion, on_delete=models.PROTECT, related_name="+")

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["singleton"], name="uniq_printdesign_singleton"),
            models.CheckConstraint(condition=models.Q(singleton=True), name="chk_printdesign_one"),
        ]
