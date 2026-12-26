"""Permission audit 2026-12-26, F12: the visitor's address is read from a header only when the
request comes from a configured proxy, so a throttle or an audit entry cannot be given a false
address, and behind a tunnel visitors do not share one."""

from typing import Any

import pytest
from django.test import RequestFactory

from orgflow.common.middleware import client_ip

pytestmark = pytest.mark.django_db


def get(**meta: Any) -> Any:
    return RequestFactory().get("/", **meta)


def test_nothing_is_trusted_without_configuration(settings: Any) -> None:
    settings.ORGFLOW_BEHIND_PROXY = False
    request = get(
        REMOTE_ADDR="198.51.100.9", HTTP_CF_CONNECTING_IP="1.2.3.4", HTTP_X_FORWARDED_FOR="5.6.7.8"
    )
    assert client_ip(request) == "198.51.100.9"
    settings.ORGFLOW_BEHIND_PROXY = True  # a proxy is expected, but this peer is not it
    assert client_ip(request) == "198.51.100.9"
    settings.ORGFLOW_CLIENT_IP_HEADER = "CF-Connecting-IP"
    assert client_ip(request) == "198.51.100.9"


def test_the_tunnel_header_is_read_only_from_a_trusted_peer(settings: Any) -> None:
    settings.ORGFLOW_BEHIND_PROXY = True
    settings.ORGFLOW_CLIENT_IP_HEADER = "CF-Connecting-IP"
    from_tunnel = get(REMOTE_ADDR="127.0.0.1", HTTP_CF_CONNECTING_IP="203.0.113.7")
    assert client_ip(from_tunnel) == "203.0.113.7"
    elsewhere = get(REMOTE_ADDR="198.51.100.9", HTTP_CF_CONNECTING_IP="203.0.113.7")
    assert client_ip(elsewhere) == "198.51.100.9"
    settings.ORGFLOW_TRUSTED_PROXIES = ("10.0.0.0/8",)
    assert (
        client_ip(get(REMOTE_ADDR="10.1.2.3", HTTP_CF_CONNECTING_IP="203.0.113.7")) == "203.0.113.7"
    )
    # 127.0.0.1 is no longer special once the proxies are named.
    assert client_ip(from_tunnel) == "127.0.0.1"
    assert client_ip(get(REMOTE_ADDR="10.1.2.3", HTTP_CF_CONNECTING_IP="not an address")) is None


def test_forwarded_for_skips_our_own_hops_and_ignores_what_the_visitor_prepended(
    settings: Any,
) -> None:
    settings.ORGFLOW_BEHIND_PROXY = True
    settings.ORGFLOW_TRUSTED_PROXIES = ("10.0.0.0/8",)
    request = get(REMOTE_ADDR="10.0.0.2", HTTP_X_FORWARDED_FOR="6.6.6.6, 203.0.113.5, 10.0.0.7")
    assert client_ip(request) == "203.0.113.5"  # not 6.6.6.6, which the visitor sent himself


def test_visitors_behind_the_tunnel_get_their_own_login_limit(settings: Any) -> None:
    from rest_framework.test import APIClient

    settings.ORGFLOW_BEHIND_PROXY = True
    settings.ORGFLOW_CLIENT_IP_HEADER = "CF-Connecting-IP"
    client = APIClient()

    def attempt(ip: str) -> int:
        return int(
            client.post(
                "/api/v1/auth/login",
                {"email": f"nobody-{ip}@example.invalid", "password": "wrong"},
                format="json",
                REMOTE_ADDR="127.0.0.1",
                HTTP_CF_CONNECTING_IP=ip,
            ).status_code
        )

    for _ in range(settings.ORGFLOW_LOGIN_IP_LIMIT + 1):
        attempt("203.0.113.1")
    assert attempt("203.0.113.1") == 429  # that visitor is limited
    assert attempt("203.0.113.2") == 401  # another visitor behind the same tunnel is not


def test_a_visitor_cannot_escape_the_public_rate_limit_by_writing_forwarded_for(
    settings: Any,
) -> None:
    from rest_framework.test import APIClient

    settings.ORGFLOW_BEHIND_PROXY = True  # a proxy is expected; this peer is not one
    client = APIClient()
    codes = [
        client.get(
            "/api/v1/system/info", REMOTE_ADDR="198.51.100.9", HTTP_X_FORWARDED_FOR=f"10.9.8.{n}"
        ).status_code
        for n in range(64)
    ]
    assert codes[0] == 200 and codes[-1] == 429
