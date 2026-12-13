"""Helpers for authentication tests."""

from typing import Any

from django.conf import settings
from rest_framework.test import APIClient

from orgflow.modules.accounts.models import User
from orgflow.modules.accounts.passwords import hash_password

PASSWORD = "correct horse battery staple"


def make_user(
    email: str = "ana@example.invalid", *, password: str = PASSWORD, **extra: Any
) -> User:
    return User.objects.create(email=email, password=hash_password(password), **extra)


def csrf_client() -> tuple[APIClient, str]:
    client = APIClient(enforce_csrf_checks=True)
    token = client.get("/api/v1/auth/csrf").json()["csrf_token"]
    return client, token


def web_login(
    email: str = "ana@example.invalid", password: str = PASSWORD
) -> tuple[APIClient, str, Any]:
    client, token = csrf_client()
    response = client.post(
        "/api/v1/auth/login",
        {"email": email, "password": password},
        format="json",
        HTTP_X_CSRFTOKEN=token,
    )
    return client, client.cookies["csrftoken"].value, response


def session_cookie(client: APIClient) -> str:
    return client.cookies[settings.ORGFLOW_SESSION_COOKIE].value


def mobile_login(email: str = "ana@example.invalid", password: str = PASSWORD) -> dict[str, Any]:
    response = APIClient().post(
        "/api/v1/auth/token",
        {"email": email, "password": password, "device_label": "Pixel"},
        format="json",
    )
    assert response.status_code == 200, response.content
    body: dict[str, Any] = response.json()
    return body


def bearer(token: str) -> APIClient:
    client = APIClient(enforce_csrf_checks=True)
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
    return client


def code(response: Any) -> str:
    return str(response.json()["error"]["code"])
