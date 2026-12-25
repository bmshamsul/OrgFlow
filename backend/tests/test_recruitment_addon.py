"""The careers website add-on: who may configure it, and what the public routes answer to whom.

The rule: a route answers only while the add-on is on, with the right key, and (when the browser
names an origin) for an allowed website or this server. Anything else is an empty 403. CORS headers
name the one allowed origin, never ``*``, never credentials."""

import json
from typing import Any

import pytest
from django.core.cache import cache
from rest_framework.test import APIClient

from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.files.models import FileObject
from orgflow.modules.modules import services as module_services
from orgflow.modules.recruitment import addon, config
from orgflow.modules.recruitment.models import Candidate
from tests.recr_world import RecruitWorld, V, cv

pytestmark = pytest.mark.django_db
KEY = "test-key-0123456789abcdef"
SITE = "https://careers.example"
OTHER = "https://evil.example"
ADDON = f"{V}recruitment/addon"


@pytest.fixture(autouse=True)
def _clean(db: Any) -> None:
    cache.clear()


def configure(*, enabled: bool = True, origins: list[str] | None = None, key: str = KEY) -> None:
    row = config.settings_row()
    row.addon_enabled = enabled
    row.addon_origins = [SITE] if origins is None else origins
    row.addon_key = key
    row.save()


def get(path: str, *, key: str | None = KEY, origin: str | None = SITE, **extra: Any) -> Any:
    headers: dict[str, Any] = {}
    if key is not None:
        headers["HTTP_X_ORGFLOW_KEY"] = key
    if origin is not None:
        headers["HTTP_ORIGIN"] = origin
    return APIClient().get(f"{V}careers/{path}", **headers, **extra)


def apply(slug: str, *, key: str | None = KEY, origin: str | None = SITE, **extra: Any) -> Any:
    headers: dict[str, Any] = {}
    if key is not None:
        headers["HTTP_X_ORGFLOW_KEY"] = key
    if origin is not None:
        headers["HTTP_ORIGIN"] = origin
    form = {
        "name": "Nadia Rahman",
        "email": "nadia@example.invalid",
        "consent": "true",
        "cv": cv(),
        **extra,
    }
    return APIClient().post(
        f"{V}careers/openings/{slug}/apply", form, format="multipart", **headers
    )


# --- the public routes -----------------------------------------------------------------------


def test_everything_is_a_plain_403_while_the_add_on_is_off(rw: RecruitWorld) -> None:
    opening = rw.opening()
    configure(enabled=False)  # an old key and a listed website change nothing
    for found in (
        get("openings"),
        get(f"openings/{opening.slug}"),
        get("addon.js", key=None),
        get(f"embed?key={KEY}", key=None, origin=None),
        apply(opening.slug),
    ):
        assert found.status_code == 403
        assert found.content == b""
        assert "Access-Control-Allow-Origin" not in found
    assert Candidate.objects.count() == 0


def test_a_fresh_installation_answers_nobody(rw: RecruitWorld) -> None:
    opening = rw.opening()
    assert config.settings_row().addon_enabled is False
    assert get(f"openings/{opening.slug}", key="anything").status_code == 403


def test_the_key_is_required_and_compared_exactly(rw: RecruitWorld) -> None:
    opening = rw.opening()
    configure()
    for key in (None, "", "wrong", KEY[:-1], KEY + "x", KEY.upper()):
        assert get("openings", key=key).status_code == 403, key
        assert apply(opening.slug, key=key).status_code == 403, key
    assert get("openings").status_code == 200
    assert Candidate.objects.count() == 0


def test_a_key_in_the_address_does_not_work_for_the_data_routes(rw: RecruitWorld) -> None:
    configure()
    assert get(f"openings?key={KEY}", key=None).status_code == 403


def test_an_allowed_website_gets_cors_headers_and_nobody_else_does(rw: RecruitWorld) -> None:
    opening = rw.opening()
    configure(origins=[SITE, "https://www.second.example"])
    found = get(f"openings/{opening.slug}")
    assert found.status_code == 200
    assert found["Access-Control-Allow-Origin"] == SITE  # echoed, never *
    assert "Origin" in found["Vary"]
    assert "Access-Control-Allow-Credentials" not in found
    second = get("openings", origin="https://www.second.example")
    assert second["Access-Control-Allow-Origin"] == "https://www.second.example"
    for origin in (OTHER, "null", "https://careers.example.evil.example", "http://careers.example"):
        refused = get("openings", origin=origin)
        assert refused.status_code == 403 and refused.content == b"", origin
        assert "Access-Control-Allow-Origin" not in refused, origin
        assert apply(opening.slug, origin=origin).status_code == 403
    assert Candidate.objects.count() == 0


def test_a_wrong_key_from_an_allowed_website_is_still_a_403(rw: RecruitWorld) -> None:
    configure()
    found = get("openings", key="nope")
    assert found.status_code == 403 and found.content == b""
    assert found["Access-Control-Allow-Origin"] == SITE  # so the widget can say "unavailable"


def test_a_request_without_an_origin_needs_only_the_key(rw: RecruitWorld) -> None:
    configure()
    assert get("openings", origin=None).status_code == 200  # the iframe page's own reads


def test_the_servers_own_origin_is_accepted_for_the_iframe_page(rw: RecruitWorld) -> None:
    opening = rw.opening()
    configure()
    own = "http://testserver"
    found = apply(opening.slug, origin=own)
    assert found.status_code == 202
    assert found["Access-Control-Allow-Origin"] == own


def test_every_answer_to_an_allowed_website_carries_the_headers(rw: RecruitWorld) -> None:
    opening = rw.opening()
    configure()
    bad = apply(opening.slug, consent="")
    assert bad.status_code == 400 and bad["Access-Control-Allow-Origin"] == SITE
    missing = get("openings/nothing-here")
    assert missing.status_code == 404 and missing["Access-Control-Allow-Origin"] == SITE
    ok = apply(opening.slug)
    assert ok.status_code == 202 and ok["Access-Control-Allow-Origin"] == SITE
    assert not ok.cookies and Candidate.objects.count() == 1


def test_the_other_protections_still_apply_through_the_add_on(rw: RecruitWorld) -> None:
    opening = rw.opening()
    configure()
    assert apply(opening.slug, website="http://spam.example").status_code == 202
    assert Candidate.objects.count() == 0 and FileObject.objects.count() == 0
    sent = apply(opening.slug)
    again = apply(opening.slug, name="Someone Else")
    assert (sent.status_code, sent.json()) == (again.status_code, again.json())
    assert Candidate.objects.count() == 1
    codes = [apply(opening.slug, email=f"p{i}@example.invalid").status_code for i in range(6)]
    assert 429 in codes
    body = get(f"openings/{opening.slug}").json()["opening"]
    assert body["salary_range"] == "" and "id" not in body


def test_a_preflight_is_answered_only_for_an_allowed_website(rw: RecruitWorld) -> None:
    opening = rw.opening()
    configure()
    url = f"{V}careers/openings/{opening.slug}/apply"

    def ask(origin: str | None, method: str = "POST") -> Any:
        extra: dict[str, Any] = {"HTTP_ACCESS_CONTROL_REQUEST_METHOD": method}
        extra["HTTP_ACCESS_CONTROL_REQUEST_HEADERS"] = "x-orgflow-key"
        if origin:
            extra["HTTP_ORIGIN"] = origin
        return APIClient().options(url, **extra)

    found = ask(SITE)
    assert found.status_code == 204
    assert found["Access-Control-Allow-Origin"] == SITE
    assert found["Access-Control-Allow-Methods"] == "GET, POST, OPTIONS"
    assert "X-OrgFlow-Key" in found["Access-Control-Allow-Headers"]
    assert "Access-Control-Allow-Credentials" not in found
    assert (
        APIClient()
        .options(f"{V}careers/openings", HTTP_ORIGIN=SITE, HTTP_ACCESS_CONTROL_REQUEST_METHOD="GET")
        .status_code
        == 204
    )
    for refused in (ask(OTHER), ask(None), ask(SITE, "DELETE"), ask(SITE, "PUT")):
        assert refused.status_code == 403 and "Access-Control-Allow-Origin" not in refused
    configure(enabled=False)
    assert ask(SITE).status_code == 403


def test_rotating_the_key_cuts_off_the_old_snippet(rw: RecruitWorld) -> None:
    opening = rw.opening()
    configure()
    assert get(f"openings/{opening.slug}").status_code == 200
    found = rw.client("dan").post(f"{ADDON}/rotate-key")
    assert found.status_code == 200
    fresh = found.json()["key"]
    assert fresh and fresh != KEY and len(fresh) >= 24
    assert get(f"openings/{opening.slug}").status_code == 403
    assert get(f"openings/{opening.slug}", key=fresh).status_code == 200
    assert get(f"embed?key={KEY}", key=None, origin=None).status_code == 403


def test_the_script_is_served_while_on_and_holds_no_secret_and_no_unsafe_html(
    rw: RecruitWorld,
) -> None:
    configure()
    found = get("addon.js", key=None, origin=None)
    assert found.status_code == 200
    assert found["Content-Type"].startswith("text/javascript")
    assert "max-age=300" in found["Cache-Control"] and "public" in found["Cache-Control"]
    assert found["X-Content-Type-Options"] == "nosniff"
    text = found.content.decode()
    assert len(found.content) < 30 * 1024
    assert KEY not in text
    # Server text is only ever put on the page as text, never parsed as HTML.
    for unsafe in (
        "innerHTML",
        "outerHTML",
        "insertAdjacentHTML",
        "document.write",
        "eval(",
        "new Function",
    ):
        assert unsafe not in text, unsafe
    assert 'credentials = "omit"' in text
    # A site that is not allowed gets nothing, even for the script.
    assert get("addon.js", key=None, origin=OTHER).status_code == 403


def test_the_iframe_page_says_who_may_frame_it(rw: RecruitWorld) -> None:
    configure(origins=[SITE, "http://localhost:4190"])
    found = get(f"embed?key={KEY}&accent=%230F766E", key=None, origin=None)
    assert found.status_code == 200
    assert found["Content-Type"].startswith("text/html")
    policy = found["Content-Security-Policy"]
    assert f"frame-ancestors {SITE} http://localhost:4190" in policy
    assert "script-src 'self'" in policy and "default-src 'none'" in policy
    assert "X-Frame-Options" not in found
    page = found.content.decode()
    assert f'data-key="{KEY}"' in page and 'data-accent="#0F766E"' in page
    assert get("embed", key=None, origin=None).status_code == 403
    assert get("embed?key=wrong", key=None, origin=None).status_code == 403
    # A hostile accent or key cannot break out of the attribute.
    configure(key='k"><script>x</script>')
    page = get(
        'embed?key=k"><script>x</script>&accent="><b>', key=None, origin=None
    ).content.decode()
    assert "<script>x</script>" not in page and "<b>" not in page


def test_with_no_allowed_website_nobody_may_frame_the_page(rw: RecruitWorld) -> None:
    configure(origins=[])
    found = get(f"embed?key={KEY}", key=None, origin=None)
    assert "frame-ancestors 'none'" in found["Content-Security-Policy"]
    assert get("openings", origin=SITE).status_code == 403


def test_the_public_routes_are_off_with_the_careers_feature(rw: RecruitWorld) -> None:
    configure()
    module_services.set_feature("recruitment.careers", False, actor=SYSTEM_ACTOR)
    assert get("openings").status_code == 403
    assert get("addon.js", key=None, origin=None).status_code == 403


# --- the settings ---------------------------------------------------------------------------


def test_the_administrator_and_hr_with_the_right_may_configure_the_add_on(rw: RecruitWorld) -> None:
    assert rw.client("dan").get(ADDON).status_code == 200  # the Administrator
    assert rw.client("bob").get(ADDON).status_code == 403  # HR, until the right is given
    rw.grant("bob", ("recruitment.addon.manage", "organization"))
    assert rw.client("bob").get(ADDON).status_code == 200
    for who in ("carol", "alice", "fin"):
        assert rw.client(who).get(ADDON).status_code == 403, who
        assert rw.client(who).put(ADDON, {"enabled": True}, format="json").status_code == 403
        assert rw.client(who).post(f"{ADDON}/rotate-key").status_code == 403
    assert APIClient().get(ADDON).status_code in (401, 403)


def test_the_administrator_still_sees_no_candidate_data(rw: RecruitWorld) -> None:
    admin = rw.client("dan")
    assert admin.get(f"{V}recruitment/candidates").status_code == 403
    assert admin.get(f"{V}recruitment/openings").status_code == 403
    assert admin.get(f"{V}recruitment/settings").status_code == 403
    body = json.dumps(admin.get(ADDON).json())
    assert "candidate" not in body.lower()


def test_switching_on_makes_a_key_and_shows_the_snippet(rw: RecruitWorld) -> None:
    admin = rw.client("dan")
    first = admin.get(ADDON).json()
    assert first["enabled"] is False and first["origins"] == [] and first["key"] == ""
    saved = admin.put(
        ADDON,
        {"enabled": True, "origins": ["https://Zoje.com/", "http://localhost:4190"]},
        format="json",
    )
    assert saved.status_code == 200, saved.content
    body = saved.json()
    assert body["enabled"] is True and body["origins"] == [
        "https://zoje.com",
        "http://localhost:4190",
    ]
    assert len(body["key"]) >= 24
    assert f'data-key="{body["key"]}"' in body["snippet"]
    assert body["script_url"].endswith("/api/v1/careers/addon.js")
    assert body["embed_url"].endswith(f"/api/v1/careers/embed?key={body['key']}")
    assert "<iframe" in body["iframe_snippet"] and body["key"] in body["iframe_snippet"]
    # Saving again keeps the key; switching off keeps it too (rotating is the way to change it).
    again = admin.put(ADDON, {"enabled": False}, format="json").json()
    assert again["key"] == body["key"] and again["enabled"] is False
    assert again["origins"] == body["origins"]


@pytest.mark.parametrize(
    "bad",
    [
        "*.example.com",
        "https://*.example.com",
        "https://x.example/path",
        pytest.param("", id="empty"),
        "http://example.com",
        "ftp://example.com",
        "javascript:alert(1)",
        "https://user@example.com",
        "https://example.com?x=1",
        "https://example.com#top",
        "https://exa mple.com",
        "https://example",
        "https://exämple.com",
        "example.com",
        "https://example.com:99999",
        None,
        5,
    ],
)
def test_a_website_is_a_scheme_host_and_port_and_nothing_else(rw: RecruitWorld, bad: Any) -> None:
    found = rw.client("dan").put(ADDON, {"origins": [bad]}, format="json")
    assert found.status_code == 400, bad
    assert found.json()["error"]["details"][0]["field"] == "origins"
    assert config.settings_row().addon_origins == []


def test_websites_are_normalised_deduplicated_and_limited(rw: RecruitWorld) -> None:
    assert addon.normalize_origin("HTTPS://Zoje.COM:443/") == "https://zoje.com"
    assert addon.normalize_origin("https://zoje.com:8443") == "https://zoje.com:8443"
    assert addon.normalize_origin("http://localhost:4190") == "http://localhost:4190"
    assert addon.normalize_origin("http://127.0.0.1:4190") == "http://127.0.0.1:4190"
    admin = rw.client("dan")
    saved = admin.put(
        ADDON, {"origins": ["https://a.example", "https://A.example:443"]}, format="json"
    ).json()
    assert saved["origins"] == ["https://a.example"]
    many = [f"https://site{i}.example" for i in range(addon.MAX_ORIGINS + 1)]
    assert admin.put(ADDON, {"origins": many}, format="json").status_code == 400
    assert admin.put(ADDON, {"enabled": "yes"}, format="json").status_code == 400
    assert admin.put(ADDON, {"origins": "https://a.example"}, format="json").status_code == 400


def test_changes_are_audited_without_the_key(rw: RecruitWorld) -> None:
    admin = rw.client("dan")
    admin.put(ADDON, {"enabled": True, "origins": ["https://zoje.com"]}, format="json")
    key = config.settings_row().addon_key
    admin.post(f"{ADDON}/rotate-key")
    new_key = config.settings_row().addon_key
    entries = list(AuditEntry.objects.filter(action__startswith="recruitment_addon."))
    assert {e.action for e in entries} == {
        "recruitment_addon.update",
        "recruitment_addon.rotate_key",
    }
    text = " ".join(str(e.changes) + str(e.context) for e in entries)
    assert key not in text and new_key not in text
    assert "https://zoje.com" in text
    assert all(e.severity == "security" for e in entries)


def test_the_settings_follow_the_careers_feature(rw: RecruitWorld) -> None:
    module_services.set_feature("recruitment.careers", False, actor=SYSTEM_ACTOR)
    assert rw.client("dan").get(ADDON).status_code == 403
