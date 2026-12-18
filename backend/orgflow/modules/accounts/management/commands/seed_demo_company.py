"""A realistic synthetic company for hands-on testing (development and test databases only).

Structure (PO, 2026-12-14): a Chairman at the top, a Managing Director who heads all staff, head
office department heads, and two branches (Chittagong, Sylhet), each with a branch manager and its
own staff tree. Branch staff have a dotted line to the head office head of their function. Access
levels follow the authority tree: employee (own), line manager (reports), department head
(department), branch manager (branch), HR (organization), management (organization).

Approval escalation (PO, 2026-12-14): Babul Mia (Operations Supervisor, Sylhet) has no sign-in
account on purpose; the leave of his report Ripon Das (``syl.ops``) goes to Babul's manager,
``syl.manager``. The Chairman and the Managing Director hold Management, which the leave workflow
lists as notice-only: their leave is recorded as a notice, not asked for.

Every record is created through the module services, so every write is audited. Sign-in accounts
get the passwords passed in ``--passwords-file`` (one ``email password`` pair per line, written by
this command when the file does not exist yet); they are never printed.
"""

import datetime as dt
import secrets
from pathlib import Path
from typing import Any

from django.conf import settings
from django.core.management import call_command, get_commands
from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import transaction

from orgflow.modules.accounts.authorization import administrator_role, forget
from orgflow.modules.accounts.models import Permission, Role, RolePermission, User, UserRole
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.organization.interface import (
    create_branch,
    create_department,
    create_organization,
    organization,
    update_branch,
    update_department,
)
from orgflow.modules.people.interface import create_employee, employees

DOMAIN = "meghna.test"
WORDS = ("river", "harbor", "meadow", "orbit", "juniper", "lantern", "cedar", "delta", "falcon")

# Access levels: name -> (description, grants). Scopes: own, reports, department, branch,
# organization (authorization-model.md).
LEVELS: dict[str, tuple[str, tuple[tuple[str, str], ...]]] = {
    "Employee": (
        "Own record, own leave.",
        (
            ("people.employee.view", "own"),
            ("leave.application.apply", "own"),
            ("leave.balance.view", "own"),
            ("hr.profile.view", "own"),
            ("hr.document.view", "own"),
            ("hr.history.view", "own"),
            ("hr.onboarding.view", "own"),
            ("attendance.record.checkin", "own"),
            ("attendance.record.view", "own"),
            ("attendance.correction.request", "own"),
            ("requisitions.request.create", "own"),
            ("tasks.task.create", "own"),
            ("forms.submission.create", "own"),
            ("finance.expense.create", "own"),
            ("finance.advance.create", "own"),
            ("messaging.message.send", "own"),
            ("calendar.event.create", "own"),
            ("documents.document.upload", "own"),
        ),
    ),
    "Line Manager": (
        "The people who report to them, directly or indirectly; approves their leave.",
        (
            ("people.employee.view", "reports"),
            ("leave.application.view", "reports"),
            ("leave.application.approve", "reports"),
            ("leave.balance.view", "reports"),
            ("attendance.record.view", "reports"),
            ("attendance.correction.approve", "reports"),
            ("requisitions.request.view", "reports"),
            ("requisitions.request.approve", "reports"),
            ("tasks.task.view", "reports"),
            ("tasks.task.assign", "reports"),
            ("projects.project.create", "reports"),
            ("projects.project.view", "reports"),
            ("forms.submission.approve", "reports"),
            ("finance.expense.view", "reports"),
            ("finance.expense.approve", "reports"),
            ("finance.advance.view", "reports"),
        ),
    ),
    "Department Head": (
        "Everyone in their department and its sub-departments, in every branch.",
        (
            ("people.employee.view", "department"),
            ("organization.report.view", "department"),
            ("people.report.view", "department"),
            ("leave.application.view", "department"),
            ("leave.application.approve", "department"),
            ("leave.balance.view", "department"),
            ("leave.report.view", "department"),
            ("hr.profile.view", "department"),
            ("hr.history.view", "department"),
            ("attendance.record.view", "department"),
            ("attendance.correction.approve", "department"),
            ("requisitions.request.view", "department"),
            ("requisitions.request.approve", "department"),
            ("tasks.task.view", "department"),
            ("tasks.task.assign", "department"),
            ("projects.project.create", "department"),
            ("projects.project.view", "department"),
            ("forms.submission.approve", "department"),
            ("requisitions.request.fulfil", "department"),
            ("tasks.task.manage", "department"),
            ("projects.project.manage", "department"),
            ("requisitions.report.view", "department"),
            ("tasks.report.view", "department"),
            ("projects.report.view", "department"),
            ("finance.expense.view", "department"),
            ("finance.expense.approve", "department"),
            ("finance.advance.view", "department"),
            ("finance.budget.view", "department"),
            ("sales.party.view", "organization"),
            ("sales.party.manage", "organization"),
            ("sales.quotation.view", "department"),
            ("sales.quotation.manage", "department"),
            ("sales.invoice.view", "department"),
            ("sales.invoice.manage", "department"),
            ("sales.invoice.issue", "department"),
            ("sales.invoice.void", "department"),
            ("sales.report.view", "department"),
            ("sales.item.manage", "organization"),
            ("sales.tax.manage", "organization"),
            ("sales.settings.manage", "organization"),
            ("announcements.announcement.publish", "department"),
            ("announcements.announcement.manage", "department"),
            ("announcements.report.view", "department"),
            ("messaging.group.create", "own"),
            ("documents.folder.create", "department"),
            ("calendar.department.manage", "department"),
        ),
    ),
    "Branch Manager": (
        "Everyone working in their branch; approves their leave.",
        (
            ("people.employee.view", "branch"),
            ("organization.report.view", "branch"),
            ("people.report.view", "branch"),
            ("leave.application.view", "branch"),
            ("leave.application.approve", "branch"),
            ("leave.application.manage", "branch"),
            ("leave.balance.view", "branch"),
            ("leave.report.view", "branch"),
            ("hr.profile.view", "branch"),
            ("hr.history.view", "branch"),
            ("attendance.record.view", "branch"),
            ("attendance.correction.approve", "branch"),
            ("requisitions.request.view", "branch"),
            ("requisitions.request.approve", "branch"),
            ("tasks.task.view", "branch"),
            ("tasks.task.assign", "branch"),
            ("projects.project.create", "branch"),
            ("projects.project.view", "branch"),
            ("forms.submission.approve", "branch"),
            ("requisitions.request.fulfil", "branch"),
            ("tasks.task.manage", "branch"),
            ("projects.project.manage", "branch"),
            ("requisitions.report.view", "branch"),
            ("tasks.report.view", "branch"),
            ("projects.report.view", "branch"),
            ("finance.expense.view", "branch"),
            ("finance.expense.approve", "branch"),
            ("finance.advance.view", "branch"),
            ("sales.party.view", "organization"),
            ("sales.party.manage", "organization"),
            ("sales.quotation.view", "branch"),
            ("sales.quotation.manage", "branch"),
            ("sales.invoice.view", "branch"),
            ("sales.invoice.manage", "branch"),
            ("sales.invoice.issue", "branch"),
            ("sales.invoice.void", "branch"),
            ("sales.report.view", "branch"),
            ("announcements.announcement.publish", "branch"),
            ("announcements.announcement.manage", "branch"),
            ("announcements.report.view", "branch"),
            ("messaging.group.create", "own"),
            ("documents.folder.create", "branch"),
        ),
    ),
    "HR Manager": (
        "All employees, personal details and leave administration.",
        (
            ("people.employee.view", "organization"),
            ("people.report.view", "organization"),
            ("people.employee.view_personal", "organization"),
            ("people.employee.create", "organization"),
            ("people.employee.update", "organization"),
            ("people.employee.transfer", "organization"),
            ("people.employee.deactivate", "organization"),
            ("leave.type.manage", "organization"),
            ("leave.application.view", "organization"),
            ("leave.application.manage", "organization"),
            ("leave.balance.view", "organization"),
            ("leave.balance.adjust", "organization"),
            ("leave.report.view", "organization"),
            ("hr.profile.view", "organization"),
            ("hr.profile.update", "organization"),
            ("hr.private.view", "organization"),
            ("hr.private.update", "organization"),
            ("hr.field.manage", "organization"),
            ("hr.document.view", "organization"),
            ("hr.document.manage", "organization"),
            ("hr.document_private.view", "organization"),
            ("hr.history.view", "organization"),
            ("hr.history.manage", "organization"),
            ("hr.onboarding.view", "organization"),
            ("hr.onboarding.manage", "organization"),
            ("attendance.record.view", "organization"),
            ("attendance.record.manage", "organization"),
            ("attendance.shift.manage", "organization"),
            ("attendance.settings.manage", "organization"),
            ("attendance.report.view", "organization"),
            ("forms.form.manage", "organization"),
            ("requisitions.type.manage", "organization"),
            ("announcements.announcement.publish", "organization"),
            ("announcements.announcement.manage", "organization"),
            ("announcements.report.view", "organization"),
            ("messaging.group.create", "own"),
            ("messaging.admin.moderate", "organization"),
            ("documents.folder.create", "organization"),
            ("documents.admin.manage", "organization"),
            ("calendar.organization.manage", "organization"),
        ),
    ),
    "HR Officer": (
        "All employees and day-to-day leave administration.",
        (
            ("people.employee.view", "organization"),
            ("people.employee.create", "organization"),
            ("people.employee.update", "organization"),
            ("people.employee.transfer", "organization"),
            ("leave.application.view", "organization"),
            ("leave.application.manage", "organization"),
            ("leave.balance.view", "organization"),
            ("leave.balance.adjust", "organization"),
            ("hr.profile.view", "organization"),
            ("hr.profile.update", "organization"),
            ("hr.document.view", "organization"),
            ("hr.document.manage", "organization"),
            ("hr.history.view", "organization"),
            ("hr.onboarding.view", "organization"),
            ("hr.onboarding.manage", "organization"),
            ("attendance.record.view", "organization"),
            ("attendance.record.manage", "organization"),
            ("attendance.shift.manage", "organization"),
            ("attendance.report.view", "organization"),
        ),
    ),
    "Payroll Officer": (
        "Runs payroll for the whole organization: salaries, inputs, imports, runs and reports.",
        (
            ("people.employee.view", "organization"),
            ("payroll.component.manage", "organization"),
            ("payroll.structure.manage", "organization"),
            ("payroll.salary.view", "organization"),
            ("payroll.salary.manage", "organization"),
            ("payroll.input.manage", "organization"),
            ("payroll.import.manage", "organization"),
            ("payroll.run.view", "organization"),
            ("payroll.run.process", "organization"),
            ("payroll.run.finalize", "organization"),
            ("payroll.payslip.view", "organization"),
            ("payroll.report.view", "organization"),
        ),
    ),
    "Finance Officer": (
        "Pays approved expense claims and advances, keeps budgets and categories, finance reports.",
        (
            ("people.employee.view", "organization"),
            ("finance.reimbursement.manage", "organization"),
            ("finance.advance.manage", "organization"),
            ("finance.category.manage", "organization"),
            ("finance.budget.manage", "organization"),
            ("finance.report.view", "organization"),
            ("finance.expense.view", "organization"),
            ("finance.advance.view", "organization"),
            ("finance.budget.view", "organization"),
            ("sales.party.view", "organization"),
            ("sales.invoice.view", "organization"),
            ("sales.payment.record", "organization"),
            ("sales.report.view", "organization"),
        ),
    ),
    "Sales Executive": (
        "Customers and vendors, their own quotations and draft invoices.",
        (
            ("sales.party.view", "organization"),
            ("sales.party.manage", "organization"),
            ("sales.quotation.view", "own"),
            ("sales.quotation.manage", "own"),
            ("sales.invoice.view", "own"),
            ("sales.invoice.manage", "own"),
        ),
    ),
    "Management": (
        "Chairman and Managing Director: the whole organization, read only; may announce and "
        "add organization events.",
        (
            ("people.employee.view", "organization"),
            ("organization.report.view", "organization"),
            ("people.report.view", "organization"),
            ("leave.application.view", "organization"),
            ("leave.balance.view", "organization"),
            ("leave.report.view", "organization"),
            ("attendance.record.view", "organization"),
            ("attendance.report.view", "organization"),
            ("requisitions.report.view", "organization"),
            ("tasks.report.view", "organization"),
            ("projects.report.view", "organization"),
            ("finance.report.view", "organization"),
            ("finance.expense.view", "organization"),
            ("sales.report.view", "organization"),
            ("announcements.announcement.publish", "organization"),
            ("announcements.report.view", "organization"),
            ("calendar.organization.manage", "organization"),
        ),
    ),
}

# (key, first, last, job title, department, branch, manager key, dotted-line key)
PEOPLE: tuple[tuple[str, str, str, str, str, str, str | None, str | None], ...] = (
    # Head office: the top of the authority tree.
    ("chairman", "Kamal", "Chowdhury", "Chairman", "Management", "HO", None, None),
    ("md", "Farida", "Rahman", "Managing Director", "Management", "HO", "chairman", None),
    ("ea", "Sumaiya", "Akter", "Executive Assistant", "Management", "HO", "chairman", None),
    ("head_sales", "Tanvir", "Ahmed", "Head of Sales", "Sales", "HO", "md", None),
    ("head_fin", "Nasrin", "Sultana", "Head of Finance", "Finance & Accounts", "HO", "md", None),
    ("head_hr", "Arif", "Hossain", "Head of HR", "Human Resources", "HO", "md", None),
    ("head_ops", "Rezaul", "Karim", "Head of Operations", "Operations", "HO", "md", None),
    ("head_it", "Imran", "Kabir", "Head of IT", "IT", "HO", "md", None),
    ("ho_sales1", "Mitu", "Das", "Sales Executive", "Sales", "HO", "head_sales", None),
    ("ho_sales2", "Shakil", "Mahmud", "Sales Executive", "Sales", "HO", "head_sales", None),
    ("ho_acc1", "Ruma", "Begum", "Accountant", "Finance & Accounts", "HO", "head_fin", None),
    ("ho_acc2", "Jahid", "Hasan", "Accounts Officer", "Finance & Accounts", "HO", "head_fin", None),
    ("hr_officer", "Lima", "Khatun", "HR Officer", "Human Resources", "HO", "head_hr", None),
    ("hr_exec", "Sabbir", "Alam", "HR Executive", "Human Resources", "HO", "head_hr", None),
    ("ho_ops1", "Moin", "Uddin", "Operations Executive", "Operations", "HO", "head_ops", None),
    ("ho_it1", "Nabila", "Islam", "Software Engineer", "IT", "HO", "head_it", None),
    ("ho_it2", "Rakib", "Hasan", "IT Support Officer", "IT", "HO", "head_it", None),
    # Chittagong branch: branch manager, then the branch tree; dotted lines to head office.
    ("ctg_bm", "Mahbub", "Alam", "Branch Manager", "Management", "CTG", "md", None),
    ("ctg_sm", "Rafiq", "Islam", "Branch Sales Manager", "Sales", "CTG", "ctg_bm", "head_sales"),
    ("ctg_se1", "Shirin", "Akter", "Sales Executive", "Sales", "CTG", "ctg_sm", None),
    ("ctg_se2", "Habib", "Rahman", "Sales Executive", "Sales", "CTG", "ctg_sm", None),
    ("ctg_se3", "Tania", "Sarker", "Sales Executive", "Sales", "CTG", "ctg_sm", None),
    (
        "ctg_acc",
        "Delwar",
        "Hossain",
        "Branch Accounts Officer",
        "Finance & Accounts",
        "CTG",
        "ctg_bm",
        "head_fin",
    ),
    (
        "ctg_hr",
        "Nusrat",
        "Jahan",
        "Admin & HR Officer",
        "Human Resources",
        "CTG",
        "ctg_bm",
        "head_hr",
    ),
    (
        "ctg_ops",
        "Saiful",
        "Islam",
        "Operations Supervisor",
        "Operations",
        "CTG",
        "ctg_bm",
        "head_ops",
    ),
    ("ctg_op1", "Jamal", "Uddin", "Operations Assistant", "Operations", "CTG", "ctg_ops", None),
    ("ctg_op2", "Rina", "Das", "Operations Assistant", "Operations", "CTG", "ctg_ops", None),
    # Sylhet branch.
    ("syl_bm", "Anwar", "Hossain", "Branch Manager", "Management", "SYL", "md", None),
    ("syl_sm", "Sharmin", "Nahar", "Branch Sales Manager", "Sales", "SYL", "syl_bm", "head_sales"),
    ("syl_se1", "Mamun", "Mia", "Sales Executive", "Sales", "SYL", "syl_sm", None),
    ("syl_se2", "Poly", "Rani", "Sales Executive", "Sales", "SYL", "syl_sm", None),
    (
        "syl_acc",
        "Kawsar",
        "Ahmed",
        "Branch Accounts Officer",
        "Finance & Accounts",
        "SYL",
        "syl_bm",
        "head_fin",
    ),
    (
        "syl_ops",
        "Babul",
        "Mia",
        "Operations Supervisor",
        "Operations",
        "SYL",
        "syl_bm",
        "head_ops",
    ),
    ("syl_op1", "Ripon", "Das", "Operations Assistant", "Operations", "SYL", "syl_ops", None),
)

# Sign-in accounts: (email local part, person key or None, access levels besides Employee).
ACCOUNTS: tuple[tuple[str, str | None, tuple[str, ...]], ...] = (
    ("admin", None, ()),  # installation management only (Administrator)
    ("chairman", "chairman", ("Management",)),
    ("md", "md", ("Management", "Line Manager")),
    ("hr.head", "head_hr", ("HR Manager", "Department Head", "Line Manager", "Payroll Officer")),
    ("payroll", "ho_acc1", ("Payroll Officer", "Finance Officer")),  # Ruma Begum, Accountant
    ("finance", "ho_acc2", ("Finance Officer",)),  # Jahid Hasan, Accounts Officer
    ("hr.officer", "hr_officer", ("HR Officer",)),
    ("sales.head", "head_sales", ("Department Head", "Line Manager")),
    ("ho.sales", "ho_sales1", ("Sales Executive",)),
    ("ctg.manager", "ctg_bm", ("Branch Manager", "Line Manager")),
    ("ctg.salesmanager", "ctg_sm", ("Line Manager",)),
    ("ctg.sales", "ctg_se1", ("Sales Executive",)),
    ("ctg.supervisor", "ctg_ops", ("Line Manager",)),
    ("ctg.ops", "ctg_op1", ()),
    ("syl.manager", "syl_bm", ("Branch Manager", "Line Manager")),
    ("syl.salesmanager", "syl_sm", ("Line Manager",)),
    ("syl.sales", "syl_se1", ("Sales Executive",)),
    # Escalation test: Ripon reports to Babul Mia (Operations Supervisor), who has NO account, so
    # Ripon's leave goes up to Babul's manager, syl.manager (BR-61).
    ("syl.ops", "syl_op1", ()),
)


def _password() -> str:
    return "-".join(secrets.choice(WORDS) for _ in range(3)) + f"-{secrets.randbelow(900) + 100}"


class Command(BaseCommand):
    help = "Create the Meghna demo company (development and test databases only, empty database)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument(
            "--passwords-file",
            required=True,
            help="Where the account passwords are written (mode 600); never printed.",
        )

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError(
                "seed_demo_company runs only when ORGFLOW_ENV is development or test."
            )
        if employees(include_inactive=True).exists() or User.objects.exists():
            raise CommandError("The database already has data; seed only an empty database.")
        target = Path(options["passwords_file"])
        if target.exists():
            raise CommandError(f"{target} exists; choose a new file.")
        with transaction.atomic():
            lines = self._seed()
        target.write_text("".join(f"{email} {password}\n" for email, password in lines))
        target.chmod(0o600)
        self.stdout.write(
            f"Created {len(PEOPLE)} employees in 3 branches and {len(lines)} accounts; "
            f"passwords in {target}."
        )

    def _seed(self) -> list[tuple[str, str]]:
        if organization() is None:
            create_organization(
                {
                    "name": "Meghna Trading Ltd.",
                    "country": "BD",
                    "base_currency": "BDT",
                    "timezone": "Asia/Dhaka",
                    "language": "en",
                    "weekly_off_days": ["friday", "saturday"],
                }
            )
        top = create_department({"name": "Management", "code": "MGT"})
        departments = {"Management": top}
        for name, code in (
            ("Sales", "SAL"),
            ("Finance & Accounts", "FIN"),
            ("Human Resources", "HR"),
            ("Operations", "OPS"),
            ("IT", "IT"),
        ):
            departments[name] = create_department({"name": name, "code": code, "parent_id": top.pk})
        branches = {
            "HO": create_branch(
                {"name": "Head Office", "code": "HO", "city": "Dhaka", "country": "BD"}
            ),
            "CTG": create_branch(
                {"name": "Chittagong Branch", "code": "CTG", "city": "Chattogram", "country": "BD"}
            ),
            "SYL": create_branch(
                {"name": "Sylhet Branch", "code": "SYL", "city": "Sylhet", "country": "BD"}
            ),
        }
        people: dict[str, Any] = {}
        joined = dt.date.today().replace(month=1, day=1) - dt.timedelta(days=365 * 4)
        for index, (key, first, last, title, dept, place, manager, dotted) in enumerate(PEOPLE):
            people[key] = create_employee(
                {
                    "first_name": first,
                    "last_name": last,
                    "job_title": title,
                    "work_email": f"{first}.{last}@{DOMAIN}".lower(),
                    "department_id": departments[dept].pk,
                    "branch_id": branches[place].pk,
                    "manager_id": people[manager].pk if manager else None,
                    "dotted_line_manager_id": people[dotted].pk if dotted else None,
                    "joined_on": (joined + dt.timedelta(days=37 * index)).isoformat(),
                }
            )
        # Heads: the Chairman heads Management, each head office head their function; branch
        # managers head their branch and the Managing Director heads the head office.
        update_department(top.pk, {"head_id": people["chairman"].pk})
        for dept, key in (
            ("Sales", "head_sales"),
            ("Finance & Accounts", "head_fin"),
            ("Human Resources", "head_hr"),
            ("Operations", "head_ops"),
            ("IT", "head_it"),
        ):
            update_department(departments[dept].pk, {"head_id": people[key].pk})
        for place, key in (("HO", "md"), ("CTG", "ctg_bm"), ("SYL", "syl_bm")):
            update_branch(branches[place].pk, {"head_id": people[key].pk})

        roles: dict[str, Role] = {}
        for name, (description, grants) in LEVELS.items():
            role = Role.objects.create(name=name, description=description)
            for code, scope in grants:
                RolePermission.objects.create(
                    role=role, permission=Permission.objects.get(code=code), scope=scope
                )
            roles[name] = role
        created: list[tuple[str, str]] = []
        for local, person_key, levels in ACCOUNTS:
            password = _password()
            person = people[person_key] if person_key else None
            user = User.objects.create(
                email=f"{local}@{DOMAIN}",
                display_name=person.full_name if person else "Administrator",
                employee=person,
                password=hash_password(password),
            )
            names = ("Employee", *levels) if person else ()
            for name in names:
                UserRole.objects.create(user=user, role=roles[name])
            if person is None:
                UserRole.objects.create(user=user, role=administrator_role())
            forget(user)
            created.append((user.email, password))
        if "seed_demo_leave" in get_commands():
            # Top management (the Management access level) gives leave notice instead of asking.
            call_command(
                "seed_demo_leave", notice_role_id=[str(roles["Management"].pk)], stdout=self.stdout
            )
        if "seed_demo_hr" in get_commands():
            call_command("seed_demo_hr", stdout=self.stdout)
        if "seed_demo_attendance" in get_commands():
            call_command("seed_demo_attendance", stdout=self.stdout)
        if "seed_demo_payroll" in get_commands():
            call_command("seed_demo_payroll", stdout=self.stdout)
        for command in (
            "seed_demo_requisitions",
            "seed_demo_finance",
            "seed_demo_sales",
            "seed_demo_tasks",
            "seed_demo_projects",
            "seed_demo_forms",
            "seed_demo_announcements",
            "seed_demo_messaging",
            "seed_demo_documents",
            "seed_demo_calendar",
        ):
            if command in get_commands():
                call_command(command, stdout=self.stdout)
        return created
