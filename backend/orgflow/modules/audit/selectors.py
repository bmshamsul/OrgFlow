"""Read queries for audit entries. HTTP access (with ``audit.log.view``) arrives in P1-F."""

from django.db.models import QuerySet

from orgflow.modules.audit.models import AuditEntry


def entries_for(entity_type: str, entity_id: object) -> QuerySet[AuditEntry]:
    return AuditEntry.objects.filter(entity_type=entity_type, entity_id=str(entity_id))


def security_entries() -> QuerySet[AuditEntry]:
    return AuditEntry.objects.filter(severity=AuditEntry.Severity.SECURITY)
