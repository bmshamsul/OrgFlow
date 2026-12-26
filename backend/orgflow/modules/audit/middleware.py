"""One security audit entry for every CSV download (permission audit 2026-12-26, F10).

A CSV export is the quickest way to take a whole report of people, pay or money out of the system,
so who took which one, when and how many rows is always recorded. The entry is written here, after
the view answered, so a new export route is covered without anybody remembering to audit it; it
holds the route and the number of rows, never the figures or the filters' values."""

from __future__ import annotations

import logging
from collections.abc import Callable
from typing import Any

from django.http import HttpRequest, HttpResponseBase

from orgflow.modules.audit.services import Actor, record

logger = logging.getLogger("orgflow.audit")
Handler = Callable[[HttpRequest], HttpResponseBase]


class ExportAuditMiddleware:
    def __init__(self, get_response: Handler) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponseBase:
        response = self.get_response(request)
        try:
            self._audit(request, response)
        except Exception:  # a failed audit write must not turn a finished download into an error
            logger.exception("could not audit a CSV export", extra={"path": request.path})
        return response

    @staticmethod
    def _audit(request: HttpRequest, response: HttpResponseBase) -> None:
        if request.method != "GET" or response.status_code != 200:
            return
        if not str(response.headers.get("Content-Type", "")).startswith("text/csv"):
            return
        user: Any = getattr(request, "user", None)
        if user is None or not getattr(user, "is_authenticated", False):
            return
        match = request.resolver_match
        view_class = getattr(match.func, "cls", None) if match is not None else None
        module = getattr(view_class, "module", None) or "audit"
        content = getattr(response, "content", b"")
        record(
            module=module,
            action="export.csv",
            entity_type="export",
            entity_id=request.path,
            actor=Actor(user_id=user.pk),
            context={
                "rows": max(0, content.count(b"\n") - 1),
                "filters": sorted(request.GET.keys()),
            },
            security=True,
        )
