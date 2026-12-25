"""The careers add-on: a script (and an iframe page) the organization puts on its own website.

The public careers routes answer only when all of this holds (anything else is a plain 403 that
does not say which part failed):

- the add-on is switched on (default off) and has a key;
- the request carries the public key (``X-OrgFlow-Key``; the iframe page takes it in its address);
- when the browser names an origin (``Origin``: every cross-site ``fetch`` does), it is one of the
  websites the administrator allowed or this installation's own address (the iframe page's own
  requests). A page on another site cannot read an answer: the browser blocks it because the
  server echoes only an allowed origin (never ``*``) and never allows credentials.

This is a guard against other websites embedding the add-on in a browser, not a secret: anyone can
read the key from the page and a program can send any ``Origin``. What is public stays public
(published positions, no salary unless HR shows it); the limits per address and per opening, the
hidden field, the consent, the file checks and the uniform answers still apply to every caller.
"""

import hmac
import re
import secrets
from collections.abc import Mapping
from dataclasses import dataclass
from html import escape
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from django.conf import settings
from django.db import transaction
from django.http import HttpRequest

from orgflow.common.errors import ValidationFailed
from orgflow.modules.audit.interface import record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.recruitment import config
from orgflow.modules.recruitment.config import CAREERS, MODULE, actor_of, error

KEY_HEADER = "X-OrgFlow-Key"
MAX_ORIGINS = 20
SCRIPT_PATH = Path(__file__).with_name("addon") / "careers-addon.js"
LOCAL_HOSTS = ("localhost", "127.0.0.1")
_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
_HOST = re.compile(rf"^{_LABEL}(?:\.{_LABEL})*$")
_ACCENT = re.compile(r"^#[0-9a-fA-F]{6}$")


def normalize_origin(raw: Any) -> str:
    """``https://zoje.com`` or ``http://localhost:4190``. Scheme, host and an optional port only;
    anything else (a path, a wildcard, credentials, a non-local ``http`` site) is refused."""
    bad = ValidationFailed(
        details=[
            error(
                "origins",
                "INVALID",
                "Use a website address such as https://www.example.com (no path, no wildcard). "
                "http is allowed only for localhost.",
            )
        ]
    )
    if not isinstance(raw, str):
        raise bad
    text = raw.strip()
    if not text or len(text) > 200 or re.search(r"[\s\\*]", text) or not text.isascii():
        raise bad
    try:
        parts = urlsplit(text)
        port = parts.port
    except ValueError:
        raise bad from None
    scheme = parts.scheme.lower()
    host = (parts.hostname or "").lower()
    if (
        scheme not in ("http", "https")
        or not host
        or not _HOST.fullmatch(host)
        or parts.username is not None
        or parts.password is not None
        or parts.path not in ("", "/")
        or parts.query
        or parts.fragment
        or "?" in text
        or "#" in text
    ):
        raise bad
    if scheme == "http" and host not in LOCAL_HOSTS:
        raise bad
    if scheme == "https" and "." not in host and host != "localhost":
        raise bad
    default = 443 if scheme == "https" else 80
    return f"{scheme}://{host}" + (f":{port}" if port and port != default else "")


def origin_or_none(raw: str | None) -> str | None:
    """A request's ``Origin`` header in the same form, or None when it is not a plain origin."""
    if raw is None:
        return None
    try:
        return normalize_origin(raw)
    except ValidationFailed:
        return None


def new_key() -> str:
    return secrets.token_urlsafe(24)


@dataclass(frozen=True)
class State:
    enabled: bool
    origins: tuple[str, ...]
    key: str


def state() -> State:
    row = config.settings_row()
    return State(
        enabled=bool(row.addon_enabled and row.addon_key),
        origins=tuple(row.addon_origins or ()),
        key=row.addon_key,
    )


def _plain_origin(raw: str) -> str | None:
    """``scheme://host[:port]`` of a plain origin (any scheme http or https), else None."""
    if not raw or len(raw) > 200 or not raw.isascii() or re.search(r"[\s\\*]", raw):
        return None
    try:
        parts = urlsplit(raw)
        port = parts.port
    except ValueError:
        return None
    host = (parts.hostname or "").lower()
    if (
        parts.scheme not in ("http", "https")
        or not _HOST.fullmatch(host)
        or parts.username is not None
        or parts.path not in ("", "/")
        or parts.query
        or parts.fragment
    ):
        return None
    default = 443 if parts.scheme == "https" else 80
    return f"{parts.scheme}://{host}" + (f":{port}" if port and port != default else "")


def own_origins(request: HttpRequest) -> set[str]:
    """This installation's own address: the iframe page calls the API from it."""
    found: set[str] = set()
    configured = _plain_origin(getattr(settings, "ORGFLOW_PUBLIC_URL", "") or "")
    if configured:
        found.add(configured)
    try:
        host = request.get_host()
    except Exception:
        host = ""
    own = _plain_origin(f"{'https' if request.is_secure() else 'http'}://{host}") if host else None
    if own:
        found.add(own)
    return found


def allowed_origin(request: HttpRequest, current: State | None = None) -> str | None:
    """The request's origin when this add-on answers it (an allowed website or this server)."""
    now = current or state()
    if not now.enabled:
        return None
    raw = request.headers.get("Origin")
    if raw is None:
        return None
    plain = _plain_origin(raw)
    if plain is None:
        return None
    if plain in now.origins or plain in own_origins(request):
        return plain
    return None


def key_matches(supplied: str | None, current: State) -> bool:
    if not supplied or not current.key:
        return False
    return hmac.compare_digest(supplied.encode(), current.key.encode())


def admit(request: HttpRequest, *, key: str | None, need_key: bool = True) -> bool:
    """True when a read or apply request may be answered (see the module text)."""
    now = state()
    if not now.enabled:
        return False
    if request.headers.get("Origin") is not None and allowed_origin(request, now) is None:
        return False
    return not need_key or key_matches(key, now)


def cors_headers(request: HttpRequest) -> dict[str, str]:
    """Headers that let the browser hand an answer to an allowed website, and nobody else."""
    headers = {"Vary": "Origin"}
    origin = allowed_origin(request)
    if origin:
        headers["Access-Control-Allow-Origin"] = origin
    return headers


def preflight_headers(request: HttpRequest) -> dict[str, str] | None:
    """The answer to a browser's permission check, or None to refuse it."""
    origin = allowed_origin(request)
    if origin is None:
        return None
    method = request.headers.get("Access-Control-Request-Method", "")
    if method not in ("GET", "POST"):
        return None
    return {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": f"{KEY_HEADER}, Content-Type",
        "Access-Control-Max-Age": "600",
        "Vary": "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
    }


def frame_ancestors(current: State | None = None) -> str:
    """The Content-Security-Policy source list of who may put the iframe page on a site."""
    now = current or state()
    return " ".join(now.origins) if now.origins else "'none'"


def script_source() -> bytes:
    return SCRIPT_PATH.read_bytes()


def embed_page(key: str, accent: str = "") -> str:
    """The small page the iframe shows: the same widget on a page of its own."""
    attrs = (
        f'src="/api/v1/careers/addon.js" data-key="{escape(key, quote=True)}" data-font="system"'
    )
    if _ACCENT.fullmatch(accent or ""):
        attrs += f' data-accent="{escape(accent, quote=True)}"'
    return (
        "<!doctype html>\n"
        '<html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">'
        '<meta name="referrer" content="no-referrer">'
        "<title>Careers</title>"
        "<style>html,body{margin:0;padding:0;background:transparent;color:#1a2230;"
        "font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}"
        "body{padding:12px}</style></head><body>"
        '<div id="orgflow-careers"></div>'
        f"<script {attrs} defer></script></body></html>\n"
    )


# --- the administrator's side -------------------------------------------------------------------


def public_base(request: HttpRequest) -> str:
    configured = (getattr(settings, "ORGFLOW_PUBLIC_URL", "") or "").rstrip("/")
    return configured or request.build_absolute_uri("/").rstrip("/")


def snippets(base: str, key: str) -> dict[str, str]:
    script_url = f"{base}/api/v1/careers/addon.js"
    embed_url = f"{base}/api/v1/careers/embed?key={key}"
    return {
        "script_url": script_url,
        "embed_url": embed_url,
        "snippet": (
            f'<div id="orgflow-careers"></div>\n'
            f'<script src="{script_url}" data-key="{key}" defer></script>'
        ),
        "iframe_snippet": (
            f'<iframe src="{embed_url}" title="Careers" loading="lazy" '
            f'style="width:100%;height:900px;border:0"></iframe>'
        ),
    }


def describe(request: HttpRequest) -> dict[str, Any]:
    row = config.settings_row()
    key = row.addon_key
    body: dict[str, Any] = {
        "enabled": row.addon_enabled,
        "origins": list(row.addon_origins or []),
        "key": key,
        "public_url": public_base(request),
        "max_origins": MAX_ORIGINS,
    }
    body.update(snippets(body["public_url"], key or "YOUR-KEY"))
    return body


@requires_module(MODULE, CAREERS)
@transaction.atomic
def update(data: Mapping[str, Any], *, user: Any) -> None:
    row = type(config.settings_row()).objects.select_for_update().get(key="main")
    before = {"enabled": row.addon_enabled, "origins": list(row.addon_origins or [])}
    if "origins" in data:
        raw = data["origins"]
        if not isinstance(raw, list) or len(raw) > MAX_ORIGINS:
            raise ValidationFailed(
                details=[error("origins", "INVALID", f"List up to {MAX_ORIGINS} websites.")]
            )
        seen: list[str] = []
        for item in raw:
            origin = normalize_origin(item)
            if origin not in seen:
                seen.append(origin)
        row.addon_origins = seen
    if "enabled" in data:
        if not isinstance(data["enabled"], bool):
            raise ValidationFailed(
                details=[error("enabled", "INVALID", "Switch the add-on on or off.")]
            )
        row.addon_enabled = data["enabled"]
    if row.addon_enabled and not row.addon_key:
        row.addon_key = new_key()
    row.save()
    after = {"enabled": row.addon_enabled, "origins": list(row.addon_origins or [])}
    record(
        module=MODULE,
        action="recruitment_addon.update",
        entity_type="recruitment.addon",
        entity_id=row.pk,
        actor=actor_of(user),
        before=before,
        after=after,
        security=before["origins"] != after["origins"] or before["enabled"] != after["enabled"],
    )


@requires_module(MODULE, CAREERS)
@transaction.atomic
def rotate_key(*, user: Any) -> None:
    """A new key: every snippet that carries the old one stops working at once."""
    row = type(config.settings_row()).objects.select_for_update().get(key="main")
    row.addon_key = new_key()
    row.save(update_fields=["addon_key", "updated_at"])
    record(
        module=MODULE,
        action="recruitment_addon.rotate_key",
        entity_type="recruitment.addon",
        entity_id=row.pk,
        actor=actor_of(user),
        security=True,
    )
