"""Shared setup for the Recruitment tests: the leave world (Alice heads Engineering and manages
Carol, Carol manages Dina, Bob works in HR, Fin in Finance; clock fixed at Monday 2031-03-03) with
Recruitment and HR enabled and a temporary file store.

Bob is HR (manage + the right to create employees), Alice may ask for positions in Engineering,
Carol and Dina may interview, Fin holds nothing. dan and fay are Administrators.
"""

import datetime as dt
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from orgflow.common import clock
from orgflow.modules.accounts.models import User
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from orgflow.modules.recruitment import openings
from orgflow.modules.recruitment.models import JobOpening
from tests.leave_world import NOW, LeaveWorld

V = "/api/v1/"
PDF = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"
HR = (
    ("recruitment.hiring.manage", "organization"),
    ("people.employee.create", "organization"),
    ("people.employee.view", "organization"),
)
INTERVIEWER = (("recruitment.interview.conduct", "own"),)


def cv(name: str = "cv.pdf", content: bytes = PDF) -> SimpleUploadedFile:
    return SimpleUploadedFile(name, content, content_type="application/pdf")


@dataclass
class RecruitWorld:
    lw: LeaveWorld

    @property
    def w(self) -> Any:
        return self.lw.w

    def client(self, name: str) -> APIClient:
        return self.lw.client(name)

    def user(self, name: str) -> Any:
        return self.lw.user(name)

    def grant(self, name: str, *grants: tuple[str, str]) -> None:
        self.lw.grant(name, *grants)

    def opening(self, **extra: Any) -> JobOpening:
        """A published opening in Engineering (made by Bob)."""
        data = {
            "title": "Backend Engineer",
            "department_id": str(self.w.departments["Engineering"].pk),
            "branch_id": str(self.w.branches["HQ"].pk),
            "description": "Build the **API**.",
            "requirements": "Python",
            "location_text": "Dhaka",
            "closing_date": "2031-06-01",
            "salary_min": "50000",
            "salary_max": "80000",
            "currency": "BDT",
            **extra,
        }
        publish = data.pop("publish", True)
        made = openings.create_opening(data, user=self.user("bob"))
        if publish:
            openings.publish(made.pk, user=self.user("bob"))
        return openings.get_opening(made.pk) or made


@pytest.fixture
def rw(lw: LeaveWorld, monkeypatch: pytest.MonkeyPatch) -> Iterator[RecruitWorld]:
    # The leave world freezes the clock; here it moves 5 ms with every reading so that records
    # made one after the other keep their order (history, stages).
    ticks = {"n": 0}

    def now() -> dt.datetime:
        ticks["n"] += 1
        return NOW + dt.timedelta(milliseconds=5 * ticks["n"])

    monkeypatch.setattr(clock, "now", now)
    for key in ("recruitment", "hr"):
        module_services.set_module(key, True, actor=SYSTEM_ACTOR)
    world = RecruitWorld(lw)
    world.w.users["fin"] = User.objects.create(
        email="fin@example.invalid",
        password=hash_password("x" * 20),
        employee=world.w.employees["fin"],
    )
    world.grant("bob", *HR)
    world.grant("alice", ("recruitment.position.request", "department"))
    world.grant("carol", *INTERVIEWER)
    world.grant("dina", *INTERVIEWER)
    yield world
