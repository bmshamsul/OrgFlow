"""Create demo recruitment data for ZOJE (development and test databases only).

Three openings: a published one (Sales Executive, Chittagong) with applicants at every stage, an
interview with scorecards and an offer; a closed one (Service Engineer) whose hire is an existing
employee; and a draft (IT Support Officer). Idempotent: it does nothing when openings exist. The
rows are written directly, so no audit entries, notifications or jobs are made, and the module
stays off until you enable it.
"""

import datetime as dt
from typing import Any

from django.core.management.base import BaseCommand
from django.db import transaction

from orgflow.common import clock
from orgflow.common.demohistory import require_dev
from orgflow.modules.accounts.interface import active_users_holding, resolve
from orgflow.modules.organization.interface import branches, departments
from orgflow.modules.people.interface import Employee
from orgflow.modules.recruitment import candidates, openings
from orgflow.modules.recruitment.config import INTERVIEW, MANAGE, settings_row
from orgflow.modules.recruitment.models import (
    Candidate,
    CandidateHistory,
    Interview,
    JobOpening,
    Offer,
    PositionRequest,
    Scorecard,
)

DESCRIPTION = (
    "## About the role\n\n"
    "Join the ZOJE team and help garment factories keep their machines running.\n\n"
    "## What you will do\n\n"
    "- Visit customers and present the ZOJE range\n"
    "- Prepare quotations and follow them up\n"
    "- Report your pipeline every week\n\n"
    "[About ZOJE](https://www.zojesewingmachine.com)"
)
REQUIREMENTS = (
    "- Two years of sales experience\n- Good spoken English and Bangla\n- Own transport is a plus"
)


def _find(model: Any, name: str) -> Any:
    return next((row for row in model if row.name == name), None)


def _stage(opening: JobOpening, kind: str, name: str = "") -> Any:
    rows = opening.stages.filter(kind=kind)
    return (rows.filter(name=name) if name else rows).order_by("order").first()


def _candidate(
    opening: JobOpening,
    *,
    name: str,
    email: str,
    phone: str,
    stage_kind: str,
    source: str,
    days_ago: int,
    note: str = "",
    reason: str = "",
    stage_name: str = "",
) -> Candidate:
    stage = _stage(opening, stage_kind, stage_name)
    applied = clock.now() - dt.timedelta(days=days_ago)
    person = {"name": name, "email": email, "phone": phone, "cover_note": note}
    made = candidates.build(opening, person, source=source, consent=source == "careers_page")
    made.created_at = applied
    made.stage = stage
    if stage_kind == "rejected":
        made.rejection_reason = reason
        made.closed_at = applied + dt.timedelta(days=6)
    made.save()
    CandidateHistory.objects.filter(candidate=made).update(created_at=applied)
    first = opening.stages.filter(kind="applied").first()
    if stage.kind != "applied" and first is not None:
        CandidateHistory.objects.create(
            candidate=made,
            from_stage=first.name,
            to_stage=stage.name,
            note=reason or "",
            created_at=applied + dt.timedelta(days=3),
        )
    return made


class Command(BaseCommand):
    help = "Create demo recruitment data (development and test databases only)."

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_recruitment")
        with transaction.atomic():
            if JobOpening.objects.exists():
                self.stdout.write("Openings already exist; nothing created.")
                return
            deps = list(departments())
            sales = _find(deps, "Sales")
            service = _find(deps, "Technical Service")
            it = _find(deps, "IT")
            if sales is None or service is None or it is None:
                self.stdout.write("The ZOJE departments are missing; nothing created.")
                return
            offices = list(branches())
            ctg = _find(offices, "Chittagong Sales Office") or offices[0]
            dhk = _find(offices, "Dhaka Office") or offices[0]
            hr_users = [u for u in active_users_holding(MANAGE) if not resolve(u, MANAGE).empty]
            owner = hr_users[0] if hr_users else None
            interviewers = [
                u for u in active_users_holding(INTERVIEW) if not resolve(u, INTERVIEW).empty
            ][:2]
            settings_row()
            self._published(sales, ctg, owner, interviewers)
            self._closed(service, dhk, owner)
            self._draft(it, dhk, owner)
        self.stdout.write(
            "Created 3 recruitment openings with candidates, interviews and an offer."
        )

    def _published(self, sales: Any, office: Any, owner: Any, interviewers: list[Any]) -> None:
        head = Employee.objects.filter(department=sales, job_title__icontains="Head").first()
        opening = openings.build(
            {
                "title": "Sales Executive, Chittagong",
                "department_id": sales.pk,
                "branch_id": office.pk,
                "headcount": 2,
                "employment_type": "full_time",
                "description": DESCRIPTION,
                "requirements": REQUIREMENTS,
                "location_text": "Chittagong",
                "closing_date": clock.now().date() + dt.timedelta(days=45),
                "show_salary": True,
                "salary_min": 40000,
                "salary_max": 60000,
                "currency": "BDT",
                "hiring_manager_id": head.pk if head else None,
            },
            user=owner,
        )
        opening.status = "published"
        opening.published_at = clock.now() - dt.timedelta(days=14)
        opening.save()
        people = (
            (
                "Rafiq Chowdhury",
                "rafiq.chowdhury@example.test",
                "+8801811000001",
                "applied",
                "careers_page",
                1,
                "",
            ),
            (
                "Sumaiya Akter",
                "sumaiya.akter@example.test",
                "+8801811000002",
                "applied",
                "careers_page",
                2,
                "",
            ),
            (
                "Imtiaz Hossain",
                "imtiaz.hossain@example.test",
                "+8801811000003",
                "screening",
                "referral",
                6,
                "",
            ),
            (
                "Farhana Islam",
                "farhana.islam@example.test",
                "+8801811000004",
                "interview",
                "careers_page",
                9,
                "",
            ),
            (
                "Tareq Mahmud",
                "tareq.mahmud@example.test",
                "+8801811000005",
                "offer",
                "careers_page",
                12,
                "",
            ),
            (
                "Nabila Rahman",
                "nabila.rahman@example.test",
                "+8801811000006",
                "rejected",
                "careers_page",
                12,
                "Not enough field experience",
            ),
        )
        made: dict[str, Candidate] = {}
        for name, email, phone, kind, source, days, reason in people:
            made[kind + name[:2]] = _candidate(
                opening,
                name=name,
                email=email,
                phone=phone,
                stage_kind=kind,
                source=source,
                days_ago=days,
                reason=reason,
                note="I have sold industrial machines for three years."
                if kind == "interview"
                else "",
            )
        interview_for = next(c for c in made.values() if c.stage.kind == "interview")
        offer_for = next(c for c in made.values() if c.stage.kind == "offer")
        Offer.objects.create(
            candidate=offer_for,
            salary=52000,
            currency="BDT",
            start_date=clock.now().date() + dt.timedelta(days=30),
            notes="Three months probation.",
            status="extended",
        )
        if len(interviewers) >= 2:
            past = Interview.objects.create(
                candidate=offer_for,
                scheduled_at=clock.now() - dt.timedelta(days=5),
                place="Chittagong office, meeting room",
                created_by=owner,
            )
            for index, person in enumerate(interviewers):
                Scorecard.objects.create(
                    interview=past,
                    interviewer=person,
                    ratings={c: 4 + (index % 2) for c in opening.criteria},
                    recommendation="hire",
                    note="Confident with customers.",
                    submitted_at=past.scheduled_at + dt.timedelta(hours=2),
                )
            future = Interview.objects.create(
                candidate=interview_for,
                scheduled_at=clock.now() + dt.timedelta(days=3),
                place="Online: meeting link will be sent by HR",
                created_by=owner,
            )
            for person in interviewers:
                Scorecard.objects.create(interview=future, interviewer=person)

    def _closed(self, service: Any, office: Any, owner: Any) -> None:
        hired = (
            Employee.objects.filter(department=service, job_title="Service Engineer")
            .order_by("-joined_on", "-created_at")
            .first()
        )
        requester = Employee.objects.filter(department=service).first() or hired
        if requester is None:
            return
        request = PositionRequest.objects.create(
            title="Service Engineer",
            department=service,
            branch=office,
            headcount=1,
            employment_type="full_time",
            reason="A second engineer for the Dhaka service team.",
            requester=requester,
            status="approved",
        )
        opening = openings.build(
            {
                "title": "Service Engineer",
                "department_id": service.pk,
                "branch_id": office.pk,
                "headcount": 1,
                "description": "Install and repair ZOJE machines at customer factories.",
                "requirements": "- Diploma in mechanical engineering",
                "location_text": "Dhaka",
                "closing_date": clock.now().date() - dt.timedelta(days=60),
            },
            user=owner,
            position_request=request,
        )
        opening.status = "closed"
        opening.published_at = clock.now() - dt.timedelta(days=120)
        opening.save()
        if hired is not None:
            winner = _candidate(
                opening,
                name=hired.full_name,
                email=f"{hired.first_name.lower()}.{hired.last_name.lower()}@example.test",
                phone="+8801911000001",
                stage_kind="hired",
                source="referral",
                days_ago=100,
            )
            winner.employee_id = hired.pk
            winner.save()
            Offer.objects.create(
                candidate=winner,
                salary=48000,
                currency="BDT",
                start_date=hired.joined_on,
                status="accepted",
            )
        _candidate(
            opening,
            name="Shahin Alam",
            email="shahin.alam@example.test",
            phone="+8801911000002",
            stage_kind="rejected",
            source="careers_page",
            days_ago=105,
            reason="Position filled",
        )

    def _draft(self, department: Any, office: Any, owner: Any) -> None:
        openings.build(
            {
                "title": "IT Support Officer",
                "department_id": department.pk,
                "branch_id": office.pk,
                "headcount": 1,
                "description": "",
                "requirements": "",
                "location_text": "Dhaka",
            },
            user=owner,
        )
