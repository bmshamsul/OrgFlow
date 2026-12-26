"""Create demo training data for ZOJE (development and test databases only).

A catalogue of five active courses (and one switched off), past sessions with attendance, outcomes
and certificates (one certificate runs out within 30 days, one already ran out), upcoming sessions
(one full with a waiting list, one tomorrow for the reminder, one without a limit), a cancelled
session and three training requests (approved with a seat, rejected, waiting). Idempotent: it does
nothing when a course exists. The rows are written directly, so no audit entries, notifications,
calendar events or jobs are made, and the module stays off until you enable it. The waiting request
has no approval request behind it (the approvals engine needs the module on); withdrawing it works.
"""

import datetime as dt
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from django.core.management.base import BaseCommand
from django.db import transaction

from orgflow.common import clock
from orgflow.common.demohistory import require_dev
from orgflow.modules.accounts.interface import an_owner
from orgflow.modules.organization.interface import get_organization, organization_today
from orgflow.modules.people.interface import Employee
from orgflow.modules.training.config import add_months
from orgflow.modules.training.models import (
    Certificate,
    Course,
    Enrolment,
    EnrolmentEvent,
    Session,
    TrainingRequest,
)

COURSES: tuple[dict[str, Any], ...] = (
    {
        "title": "Workplace fire safety",
        "description": "How to prevent a fire, use an extinguisher and leave the building.",
        "provider": "Bangladesh Fire Service and Civil Defence",
        "delivery_mode": "in_person",
        "duration_hours": "3",
        "validity_months": 12,
    },
    {
        "title": "Sewing machine maintenance, level 1",
        "description": "Daily care, needle and thread systems and finding the common faults.",
        "provider": "ZOJE Academy",
        "delivery_mode": "in_person",
        "duration_hours": "16",
        "cost": "12000",
        "currency": "BDT",
        "validity_months": 24,
    },
    {
        "title": "Customer service essentials",
        "description": "Answering customers well, in person and on the phone.",
        "provider": "Learn Online Ltd",
        "delivery_mode": "online",
        "duration_hours": "4",
    },
    {
        "title": "Leadership for new managers",
        "description": "Giving feedback, running a team meeting and setting goals.",
        "provider": "Dhaka Management Institute",
        "delivery_mode": "in_person",
        "duration_hours": "12",
        "cost": "25000",
        "currency": "BDT",
        "prerequisites": "At least three months as a line manager.",
    },
    {
        "title": "Data protection basics",
        "description": "What personal data is and how to keep it safe.",
        "provider": "ZOJE Academy",
        "delivery_mode": "online",
        "duration_hours": "2",
        "validity_months": 12,
    },
    {
        "title": "Legacy ERP training",
        "description": "For the system that was replaced.",
        "provider": "ZOJE IT",
        "delivery_mode": "online",
        "duration_hours": "1",
        "is_active": False,
    },
)


class Command(BaseCommand):
    help = "Create demo training courses, sessions and certificates (development and test only)."

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_training")
        if Course.objects.exists():
            self.stdout.write("Training courses exist already; nothing to do.")
            return
        people = list(
            Employee.objects.select_related("manager", "department")
            .filter(status="active", user__is_active=True)
            .order_by("employee_code")
        )
        if len(people) < 6:
            self.stdout.write("Fewer than six employees with an account; nothing to do.")
            return
        owner = an_owner()
        zone = ZoneInfo(get_organization().timezone)
        today = organization_today()
        with transaction.atomic():
            courses = {
                c["title"]: Course.objects.create(
                    created_by=owner,
                    **{
                        k: (Decimal(v) if k in ("duration_hours", "cost") else v)
                        for k, v in c.items()
                    },
                )
                for c in COURSES
            }
            self._history(courses, people, owner, zone, today)
            self._upcoming(courses, people, owner, zone, today)
            self._requests(courses, people, today)
        self.stdout.write(
            f"Created {Course.objects.count()} courses, {Session.objects.count()} sessions, "
            f"{Enrolment.objects.count()} enrolments and "
            f"{Certificate.objects.count()} certificates."
        )

    def _session(
        self,
        course: Course,
        when: dt.date,
        owner: Any,
        zone: ZoneInfo,
        *,
        status: str,
        hour: int = 9,
        capacity: int | None = None,
        trainer: str = "",
        venue: str = "",
        link: str = "",
    ) -> Session:
        start = dt.datetime.combine(when, dt.time(hour), tzinfo=zone)
        hours = course.duration_hours
        return Session.objects.create(
            course=course,
            starts_at=start,
            ends_at=start + dt.timedelta(hours=min(float(hours), 8)),
            venue=venue,
            link=link,
            trainer_name=trainer,
            capacity=capacity,
            hours=hours,
            status=status,
            completed_at=start + dt.timedelta(hours=9) if status == "completed" else None,
            created_by=owner,
        )

    def _enrol(
        self,
        session: Session,
        person: Employee,
        owner: Any,
        *,
        status: str = "enrolled",
        attendance: str = "",
        outcome: str = "",
        score: str | None = None,
        index: int = 0,
    ) -> Enrolment:
        queued = clock.now() - dt.timedelta(days=40 - index, minutes=index)
        row = Enrolment.objects.create(
            session=session,
            employee=person,
            status=status,
            queued_at=queued,
            attendance=attendance,
            outcome=outcome,
            score=Decimal(score) if score else None,
            feedback="Asked good questions." if outcome == "completed" and index % 3 == 0 else "",
            enrolled_by=owner,
            outcome_at=session.ends_at if outcome else None,
        )
        EnrolmentEvent.objects.create(
            enrolment=row,
            kind="waitlisted" if status == "waitlisted" else "enrolled_by_hr",
            actor=owner,
            actor_name=owner.email if owner else "",
        )
        return row

    def _certificate(self, row: Enrolment, issued: dt.date, course: Course, today: dt.date) -> None:
        expires = add_months(issued, course.validity_months) if course.validity_months else None
        Certificate.objects.create(
            enrolment=row,
            employee=row.employee,
            course=course,
            issued_on=issued,
            expires_on=expires,
            status="expired" if expires is not None and expires < today else "valid",
        )

    def _history(
        self, courses: dict[str, Course], people: list[Employee], owner: Any, zone: Any, today: Any
    ) -> None:
        fire = courses["Workplace fire safety"]
        # Held a year ago less 20 days: the certificates run out in about 20 days.
        soon = add_months(today, -12) + dt.timedelta(days=20)
        old = add_months(today, -15)
        for when, group in ((soon, people[:8]), (old, people[8:12])):
            session = self._session(
                fire,
                when,
                owner,
                zone,
                status="completed",
                trainer="Md. Rafiq",
                venue="Head office",
            )
            for i, person in enumerate(group):
                absent = i == len(group) - 1
                row = self._enrol(
                    session,
                    person,
                    owner,
                    attendance="absent" if absent else "present",
                    outcome="" if absent else "completed",
                    score=None if absent else str(70 + i * 3),
                    index=i,
                )
                if not absent:
                    self._certificate(row, when, fire, today)
        care = courses["Sewing machine maintenance, level 1"]
        past = today - dt.timedelta(days=60)
        session = self._session(
            care,
            past,
            owner,
            zone,
            status="completed",
            capacity=8,
            trainer="Li Wei",
            venue="Workshop",
        )
        for i, person in enumerate(people[2:7]):
            outcome = "not_completed" if i == 4 else "completed"
            row = self._enrol(
                session,
                person,
                owner,
                attendance="present",
                outcome=outcome,
                score=str(55 if i == 4 else 80 + i),
                index=i,
            )
            if outcome == "completed":
                self._certificate(row, past, care, today)

    def _upcoming(
        self, courses: dict[str, Course], people: list[Employee], owner: Any, zone: Any, today: Any
    ) -> None:
        fire = courses["Workplace fire safety"]
        full = self._session(
            fire,
            today + dt.timedelta(days=21),
            owner,
            zone,
            status="scheduled",
            capacity=6,
            trainer="Md. Rafiq",
            venue="Dhaka office, training room",
        )
        for i, person in enumerate(people[:8]):
            self._enrol(full, person, owner, status="enrolled" if i < 6 else "waitlisted", index=i)
        care = courses["Sewing machine maintenance, level 1"]
        coming = self._session(
            care,
            today + dt.timedelta(days=10),
            owner,
            zone,
            status="scheduled",
            capacity=10,
            trainer="Li Wei",
            venue="Chittagong workshop",
        )
        for i, person in enumerate(people[3:6]):
            self._enrol(coming, person, owner, index=i)
        self._session(
            care,
            today + dt.timedelta(days=5),
            owner,
            zone,
            status="cancelled",
            capacity=10,
            venue="Chittagong workshop",
        )
        service = courses["Customer service essentials"]
        tomorrow = self._session(
            service,
            today + dt.timedelta(days=1),
            owner,
            zone,
            status="scheduled",
            hour=14,
            trainer="Learn Online Ltd",
            link="https://learn.example.test/customer-service",
        )
        for i, person in enumerate(people[4:8]):
            self._enrol(tomorrow, person, owner, index=i)
        lead = courses["Leadership for new managers"]
        later = self._session(
            lead,
            today + dt.timedelta(days=30),
            owner,
            zone,
            status="scheduled",
            trainer="Dhaka Management Institute",
            venue="Gulshan, Dhaka",
        )
        for i, person in enumerate(people[1:3]):
            self._enrol(later, person, owner, index=i)

    def _requests(self, courses: dict[str, Course], people: list[Employee], today: Any) -> None:
        lead = courses["Leadership for new managers"]
        later = Session.objects.filter(course=lead).first()
        seat = Enrolment.objects.filter(session=later).first()
        if seat is not None:
            TrainingRequest.objects.create(
                employee=seat.employee,
                course=lead,
                session=later,
                reason="I became a team leader last month.",
                status="approved",
                enrolment=seat,
                decided_at=clock.now() - dt.timedelta(days=3),
            )
        TrainingRequest.objects.create(
            employee=people[-1],
            course=courses["Data protection basics"],
            reason="I handle customer lists at work.",
            status="rejected",
            decided_at=clock.now() - dt.timedelta(days=6),
        )
        TrainingRequest.objects.create(
            employee=people[-2],
            course=courses["Customer service essentials"],
            reason="I want to answer the phone better.",
            status="submitted",
        )
