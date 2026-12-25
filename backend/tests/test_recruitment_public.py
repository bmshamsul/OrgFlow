"""The public careers page: what an anonymous visitor may read and send, and what never leaks."""

import datetime as dt
import io
import zipfile
from typing import Any

import pytest
from django.core.cache import cache
from rest_framework.test import APIClient

from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.files.models import FileObject
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from orgflow.modules.recruitment import config, openings
from orgflow.modules.recruitment.models import Candidate
from tests.recr_world import PDF, RecruitWorld, V, cv

pytestmark = pytest.mark.django_db


KEY = "test-key-0123456789abcdef"
SITE = "https://careers.example"


@pytest.fixture(autouse=True)
def _fresh_throttles(db: Any) -> None:
    """Every test starts with the add-on on, one allowed website and a known key."""
    cache.clear()
    row = config.settings_row()
    row.addon_enabled, row.addon_origins, row.addon_key = True, [SITE], KEY
    row.save()


def site(**extra: Any) -> APIClient:
    """A browser-less caller that knows the key (no Origin header, like the iframe page's reads)."""
    return APIClient(HTTP_X_ORGFLOW_KEY=KEY, **extra)


def form(**extra: Any) -> dict[str, Any]:
    return {
        "name": "Nadia Rahman",
        "email": "Nadia@Example.invalid",
        "phone": "+880 1712 345678",
        "cover_note": "I would love to join.",
        "consent": "true",
        "cv": cv(),
        **extra,
    }


def apply(client: APIClient, slug: str, **extra: Any) -> Any:
    return client.post(f"{V}careers/openings/{slug}/apply", form(**extra), format="multipart")


def docx_bytes() -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("word/document.xml", "<w:document/>")
    return out.getvalue()


# --- reading ----------------------------------------------------------------------------------


def test_only_published_open_openings_are_listed(rw: RecruitWorld) -> None:
    live = rw.opening(title="Live")
    rw.opening(title="Draft", publish=False)
    expired = rw.opening(title="Expired")
    expired.closing_date = dt.date(2031, 3, 1)
    expired.save()
    closed = rw.opening(title="Closed")
    openings.close(closed.pk, user=rw.user("bob"))
    found = site().get(f"{V}careers/openings")
    assert found.status_code == 200
    assert [r["title"] for r in found.json()["results"]] == ["Live"]
    assert found.json()["organization"]["name"] == "Example"
    row = found.json()["results"][0]
    assert row["slug"] == live.slug
    assert set(row) == {
        "slug",
        "title",
        "department",
        "office",
        "location",
        "employment_type",
        "closing_date",
        "published_on",
    }  # no id, no salary


def test_search_filters_the_list(rw: RecruitWorld) -> None:
    rw.opening(title="Backend Engineer")
    rw.opening(title="Accountant")
    found = site().get(f"{V}careers/openings", {"q": "account"}).json()["results"]
    assert [r["title"] for r in found] == ["Accountant"]
    assert site().get(f"{V}careers/openings", {"zzz": "1"}).status_code == 400


def test_detail_never_shows_the_salary_unless_hr_ticked_it(rw: RecruitWorld) -> None:
    opening = rw.opening()
    body = site().get(f"{V}careers/openings/{opening.slug}").json()["opening"]
    assert body["salary_range"] == ""
    assert "50,000" not in str(body)
    assert body["accepting"] is True
    openings.update_opening(opening.pk, {"show_salary": True}, user=rw.user("bob"))
    body = site().get(f"{V}careers/openings/{opening.slug}").json()["opening"]
    assert body["salary_range"].startswith("50,000.00 – 80,000.00")
    assert "id" not in body


def test_unpublished_and_unknown_openings_are_404(rw: RecruitWorld) -> None:
    draft = rw.opening(publish=False)
    assert site().get(f"{V}careers/openings/{draft.slug}").status_code == 404
    assert site().get(f"{V}careers/openings/nothing-here").status_code == 404
    assert apply(site(), draft.slug).status_code == 404


def test_a_published_opening_past_its_closing_date_reads_as_closed(rw: RecruitWorld) -> None:
    opening = rw.opening()
    opening.closing_date = dt.date(2031, 3, 1)
    opening.save()
    body = site().get(f"{V}careers/openings/{opening.slug}").json()["opening"]
    assert body["accepting"] is False
    assert apply(site(), opening.slug).status_code == 404
    assert Candidate.objects.count() == 0


def test_public_routes_set_no_cookie_and_ignore_a_session(rw: RecruitWorld) -> None:
    opening = rw.opening()
    signed_in = rw.client("bob")  # a bearer token must be ignored too
    for client in (site(), signed_in):
        found = client.get(f"{V}careers/openings/{opening.slug}", HTTP_X_ORGFLOW_KEY=KEY)
        assert found.status_code == 200
        assert not found.cookies
    sent = apply(site(), opening.slug)
    assert sent.status_code == 202
    assert not sent.cookies


def test_a_stale_session_cookie_does_not_block_or_leak(rw: RecruitWorld) -> None:
    opening = rw.opening()
    client = site()
    client.cookies["orgflow_session"] = "stale-value"
    assert apply(client, opening.slug).status_code == 202  # no CSRF check: no session is used


# --- applying ---------------------------------------------------------------------------------


def test_an_application_creates_a_candidate_with_the_cv_and_tells_hr(rw: RecruitWorld) -> None:
    opening = rw.opening()
    sent = apply(site(), opening.slug)
    assert sent.status_code == 202
    assert sent.json() == {
        "message": "Thank you, we received your application for Backend Engineer."
    }
    made = Candidate.objects.get()
    assert (made.name, made.email, made.phone) == (
        "Nadia Rahman",
        "nadia@example.invalid",
        "+8801712345678",
    )
    assert made.source == "careers_page" and made.consent_at is not None
    assert made.stage.kind == "applied"
    stored = FileObject.objects.get()
    assert stored.uploaded_by_id is None and stored.purpose == "recruitment.cv"
    assert stored.content_type == "application/pdf"
    # The owner of the opening (Bob, who made it) is the responsible person: nobody else is told.
    told = Notification.objects.filter(kind="recruitment.application")
    assert [n.recipient_id for n in told] == [rw.user("bob").pk]
    # The CV cannot be fetched without signing in.
    assert site().get(f"{V}files/{stored.pk}").status_code in (401, 403, 404)
    assert site().get(f"{V}files/{stored.pk}/download").status_code in (401, 403, 404)


def test_a_word_file_is_accepted_and_other_types_are_not(rw: RecruitWorld) -> None:
    opening = rw.opening()
    word = cv("cv.docx", docx_bytes())
    assert apply(site(), opening.slug, cv=word).status_code == 202
    for name, content in (
        ("cv.pdf", b"MZ\x90\x00 not a pdf"),
        ("cv.png", b"\x89PNG\r\n\x1a\n" + b"0" * 40),
        ("cv.txt", b"plain text cv"),
        ("cv.exe", b"MZ\x90\x00" + b"0" * 100),
    ):
        cache.clear()
        found = apply(site(), opening.slug, email=f"{name}@example.invalid", cv=cv(name, content))
        assert found.status_code == 400, name
    assert Candidate.objects.count() == 1


def test_a_pdf_named_as_something_else_is_refused(rw: RecruitWorld) -> None:
    opening = rw.opening()
    assert apply(site(), opening.slug, cv=cv("cv.docx", PDF)).status_code == 400


def test_the_file_size_limit_and_the_single_file_rule(rw: RecruitWorld) -> None:
    opening = rw.opening()
    big = cv("big.pdf", PDF + b"0" * (10 * 1024 * 1024))
    assert apply(site(), opening.slug, cv=big).status_code == 413
    extra = form(email="two@example.invalid")
    extra["photo"] = cv("photo.pdf")
    found = site().post(f"{V}careers/openings/{opening.slug}/apply", extra, format="multipart")
    assert found.status_code == 400
    missing = form(email="none@example.invalid")
    del missing["cv"]
    found = site().post(f"{V}careers/openings/{opening.slug}/apply", missing, format="multipart")
    assert found.status_code == 400
    assert Candidate.objects.count() == 0 and FileObject.objects.count() == 0


def test_consent_and_the_fields_are_validated(rw: RecruitWorld) -> None:
    opening = rw.opening()
    for extra in (
        {"consent": "false"},
        {"consent": ""},
        {"email": "not-an-email"},
        {"email": "a b@example.invalid"},
        {"name": ""},
        {"name": "x" * 151},
        {"phone": "12345"},
        {"cover_note": "x" * 2001},
        {"name": "Two\nLines"},
    ):
        cache.clear()
        found = apply(site(), opening.slug, **{"email": "ok@example.invalid", **extra})
        assert found.status_code == 400, extra
    assert Candidate.objects.count() == 0


def test_the_honeypot_looks_like_success_and_stores_nothing(rw: RecruitWorld) -> None:
    opening = rw.opening()
    found = apply(site(), opening.slug, website="http://spam.example")
    assert found.status_code == 202
    assert found.json()["message"].startswith("Thank you")
    assert Candidate.objects.count() == 0 and FileObject.objects.count() == 0


def test_a_repeat_from_the_same_address_changes_nothing_and_answers_the_same(
    rw: RecruitWorld,
) -> None:
    opening = rw.opening()
    first = apply(site(), opening.slug)
    cache.clear()
    again = apply(
        site(),
        opening.slug,
        name="Someone Else",
        cover_note="Changed",
        email="NADIA@example.invalid",
    )
    assert (first.status_code, first.json()) == (again.status_code, again.json())
    made = Candidate.objects.get()
    assert made.name == "Nadia Rahman" and made.cover_note == "I would love to join."
    assert FileObject.objects.count() == 1
    assert Notification.objects.filter(kind="recruitment.application").count() == 1


def test_the_same_address_may_apply_for_another_opening(rw: RecruitWorld) -> None:
    one, two = rw.opening(title="One"), rw.opening(title="Two")
    assert apply(site(), one.slug).status_code == 202
    assert apply(site(), two.slug).status_code == 202
    assert Candidate.objects.count() == 2


def test_five_applications_an_hour_per_address(rw: RecruitWorld) -> None:
    opening = rw.opening()
    codes = [
        apply(site(), opening.slug, email=f"p{i}@example.invalid").status_code for i in range(6)
    ]
    assert codes == [202] * 5 + [429]
    assert Candidate.objects.count() == 5


def test_invalid_attempts_count_against_the_limit_too(rw: RecruitWorld) -> None:
    opening = rw.opening()
    for _ in range(5):
        assert apply(site(), opening.slug, consent="").status_code == 400
    assert apply(site(), opening.slug).status_code == 429


def test_a_forged_forwarded_header_does_not_buy_more_attempts(
    rw: RecruitWorld, settings: Any
) -> None:
    settings.ORGFLOW_BEHIND_PROXY = False
    opening = rw.opening()
    codes = []
    for i in range(6):
        codes.append(
            site()
            .post(
                f"{V}careers/openings/{opening.slug}/apply",
                form(email=f"f{i}@example.invalid"),
                format="multipart",
                HTTP_X_FORWARDED_FOR=f"10.0.0.{i}",
            )
            .status_code
        )
    assert codes[-1] == 429


def test_one_opening_stops_a_flood_from_many_addresses(rw: RecruitWorld, monkeypatch: Any) -> None:
    from orgflow.modules.recruitment import public

    monkeypatch.setattr(public, "OPENING_HOURLY_CAP", 2)
    opening = rw.opening()
    codes = []
    for i in range(3):
        cache.clear()
        codes.append(apply(site(), opening.slug, email=f"m{i}@example.invalid").status_code)
    assert codes == [202, 202, 429]


def test_responses_do_not_reveal_ids_or_whether_an_address_exists(rw: RecruitWorld) -> None:
    opening = rw.opening()
    a = apply(site(), opening.slug)
    cache.clear()
    b = apply(site(), opening.slug)
    cache.clear()
    c = apply(site(), opening.slug, email="new@example.invalid")
    assert a.json() == b.json() == c.json()
    made = Candidate.objects.first()
    assert made is not None and str(made.pk) not in a.content.decode()
    assert str(opening.pk) not in site().get(f"{V}careers/openings/{opening.slug}").content.decode()


def test_the_page_is_off_when_the_module_or_the_feature_is_off(rw: RecruitWorld) -> None:
    opening = rw.opening()
    module_services.set_feature("recruitment.careers", False, actor=SYSTEM_ACTOR)
    assert site().get(f"{V}careers/openings").status_code == 403
    assert apply(site(), opening.slug).status_code == 403
    module_services.set_feature("recruitment.careers", True, actor=SYSTEM_ACTOR)
    module_services.set_module("recruitment", False, actor=SYSTEM_ACTOR)
    assert site().get(f"{V}careers/openings/{opening.slug}").status_code == 403
    assert Candidate.objects.count() == 0


def test_the_audit_entry_of_an_application_holds_no_personal_data(rw: RecruitWorld) -> None:
    from orgflow.modules.audit.models import AuditEntry

    opening = rw.opening()
    apply(site(), opening.slug)
    text = " ".join(str(e.changes) + str(e.context) for e in AuditEntry.objects.all())
    assert "nadia" not in text.lower() and "+880" not in text
