"""Read queries other modules may use through the interface."""

from django.db.models import QuerySet

from orgflow.modules.accounts.models import LoginEvent


def login_events() -> QuerySet[LoginEvent]:
    return LoginEvent.objects.all()


LOGIN_OUTCOMES = tuple(c for c, _ in LoginEvent.Outcome.choices)
