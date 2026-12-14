"""Public interface of the ``notifications`` platform service."""

from orgflow.modules.notifications.services import notify, unread_count

__all__ = ["notify", "unread_count"]
