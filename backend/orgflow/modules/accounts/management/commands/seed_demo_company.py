"""A realistic synthetic company for hands-on testing (development and test databases only).

ZOJE (PO, 2026-12-19) sells industrial sewing machines, spare parts and service. Structure: a
small China Head Office (Chairman, Managing Director, the heads of international sales and of
finance, an assistant), the full Dhaka Office (country manager, sales, technical service, spare
parts and warehouse, finance, HR and admin, IT) and a sales-only Chittagong Sales Office. Access
levels follow the authority tree: employee (own), line manager (reports), department head
(department), branch manager (branch), HR (organization), management (organization). The Owner
(``shamsul``) is not an employee and holds the built-in Owner level.

Approval escalation (PO, 2026-12-14): Habibur Rahman (Senior Service Engineer, Dhaka) has no
sign-in account on purpose; the leave of his report Sohel Rana (``service.engineer``) goes to
Habibur's manager, ``service.manager``. The Chairman and the Managing Director hold Management,
which the leave workflow lists as notice-only: their leave is recorded as a notice.

People, structure, users and most module records are created through the module services (those
writes are audited). The access levels, their grants and the level assignments, and the records
of some module seeds (for example projects and finance), are written directly without audit
entries (the seed is the only writer, on an empty database). Sign-in accounts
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
from orgflow.modules.accounts.roles import assign_owner_as_system
from orgflow.modules.organization.interface import (
    create_branch,
    create_department,
    create_organization,
    organization,
    update_branch,
    update_department,
)
from orgflow.modules.people.interface import create_employee, employees

DOMAIN = "zoje.test"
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
            ("sales.quotation.view", "department"),
            ("sales.quotation.manage", "department"),
            ("sales.invoice.view", "department"),
            ("sales.invoice.manage", "department"),
            ("sales.invoice.issue", "department"),
            ("sales.invoice.void", "department"),
            ("sales.report.view", "department"),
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
            ("hr.equipment.view", "organization"),
            ("hr.equipment.manage", "organization"),
            ("hr.note.manage", "organization"),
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
            ("hr.equipment.view", "organization"),
            ("hr.equipment.manage", "organization"),
            ("hr.note.manage", "organization"),
            ("hr.history.view", "organization"),
            ("hr.onboarding.view", "organization"),
            ("hr.onboarding.manage", "organization"),
            ("attendance.record.view", "organization"),
            ("attendance.record.manage", "organization"),
            ("attendance.shift.manage", "organization"),
            ("attendance.report.view", "organization"),
        ),
    ),
    # payroll.salary.approve is deliberately in no level: the Owner holds it automatically (access
    # step 1, 2026-12-22), so a salary asked for by the Payroll Officer is approved by an Owner.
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
    "Sales Setup": (
        "Customers and vendors, items, tax rates and the sales settings, organization-wide "
        "(Head of International Sales).",
        (
            ("sales.party.view", "organization"),
            ("sales.party.manage", "organization"),
            ("sales.item.manage", "organization"),
            ("sales.tax.manage", "organization"),
            ("sales.settings.manage", "organization"),
        ),
    ),
    "Sales Manager": (
        "Customers and vendors; the quotations and invoices of their own and of their team "
        "(Head of Sales Bangladesh).",
        (
            ("sales.party.view", "organization"),
            ("sales.party.manage", "organization"),
            ("sales.quotation.view", "own"),
            ("sales.quotation.view", "reports"),
            ("sales.quotation.manage", "own"),
            ("sales.quotation.manage", "reports"),
            ("sales.invoice.view", "own"),
            ("sales.invoice.view", "reports"),
            ("sales.invoice.manage", "own"),
            ("sales.invoice.manage", "reports"),
            ("sales.invoice.issue", "own"),
            ("sales.invoice.issue", "reports"),
            ("sales.report.view", "reports"),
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
    # China Head Office: a small team at the top of the authority tree.
    ("chairman", "Jianguo", "Zhou", "Chairman", "Management", "CN", None, None),
    ("md", "Mingyu", "Chen", "Managing Director", "Management", "CN", "chairman", None),
    ("intl", "Haoran", "Lin", "International Sales Director", "Sales", "CN", "md", None),
    ("fin_ctrl", "Xiuying", "Wu", "Finance Controller", "Finance & Accounts", "CN", "md", None),
    ("ea", "Yilin", "Huang", "Executive Assistant", "Management", "CN", "chairman", None),
    ("export", "Zhiwei", "Liu", "Export Sales Executive", "Sales", "CN", "intl", None),
    ("cn_acc", "Fan", "Yang", "Accounts Executive", "Finance & Accounts", "CN", "fin_ctrl", None),
    # Dhaka Office: the full functional office.
    ("cm", "Iftekhar", "Rahman", "Country Manager Bangladesh", "Management", "DHK", "md", None),
    ("sales_head", "Tanvir", "Ahmed", "Head of Sales Bangladesh", "Sales", "DHK", "cm", "intl"),
    ("dsales1", "Mitu", "Das", "Sales Executive", "Sales", "DHK", "sales_head", None),
    ("dsales2", "Shakil", "Mahmud", "Sales Executive", "Sales", "DHK", "sales_head", None),
    ("dsales3", "Nusrat", "Jahan", "Sales Executive", "Sales", "DHK", "sales_head", None),
    ("dsales4", "Arman", "Hossain", "Sales Executive", "Sales", "DHK", "sales_head", None),
    ("svc_mgr", "Rezaul", "Karim", "Service Manager", "Technical Service", "DHK", "cm", None),
    # The senior engineer has no sign-in account on purpose (approval escalation, see above).
    (
        "svc_lead",
        "Habibur",
        "Rahman",
        "Senior Service Engineer",
        "Technical Service",
        "DHK",
        "svc_mgr",
        None,
    ),
    (
        "svc_eng1",
        "Sohel",
        "Rana",
        "Service Engineer",
        "Technical Service",
        "DHK",
        "svc_lead",
        None,
    ),
    (
        "svc_eng2",
        "Jahangir",
        "Alam",
        "Service Engineer",
        "Technical Service",
        "DHK",
        "svc_mgr",
        None,
    ),
    (
        "svc_eng3",
        "Masud",
        "Parvez",
        "Service Engineer",
        "Technical Service",
        "DHK",
        "svc_mgr",
        None,
    ),
    (
        "svc_coord",
        "Farzana",
        "Yasmin",
        "Service Coordinator",
        "Technical Service",
        "DHK",
        "svc_mgr",
        None,
    ),
    (
        "wh_mgr",
        "Anwar",
        "Hossain",
        "Warehouse Manager",
        "Spare Parts & Warehouse",
        "DHK",
        "cm",
        None,
    ),
    (
        "store1",
        "Kamrul",
        "Islam",
        "Storekeeper",
        "Spare Parts & Warehouse",
        "DHK",
        "wh_mgr",
        None,
    ),
    (
        "store2",
        "Delwar",
        "Hossain",
        "Storekeeper",
        "Spare Parts & Warehouse",
        "DHK",
        "wh_mgr",
        None,
    ),
    (
        "fin_mgr",
        "Nasrin",
        "Sultana",
        "Finance Manager",
        "Finance & Accounts",
        "DHK",
        "cm",
        "fin_ctrl",
    ),
    ("acct1", "Ruma", "Begum", "Accountant", "Finance & Accounts", "DHK", "fin_mgr", None),
    ("acct2", "Jahid", "Hasan", "Accounts Officer", "Finance & Accounts", "DHK", "fin_mgr", None),
    ("hr_mgr", "Arif", "Hossain", "HR & Admin Manager", "HR & Admin", "DHK", "cm", None),
    ("hr_off", "Lima", "Khatun", "HR Officer", "HR & Admin", "DHK", "hr_mgr", None),
    ("admin_off", "Sabbir", "Alam", "Admin Officer", "HR & Admin", "DHK", "hr_mgr", None),
    ("it", "Imran", "Kabir", "IT Officer", "IT", "DHK", "cm", None),
    # Chittagong Sales Office: sales only; the executives have a dotted line to Dhaka's head
    # of sales.
    ("ctg_bm", "Mahbub", "Alam", "Branch Manager", "Sales", "CTG", "cm", None),
    ("csales1", "Shirin", "Akter", "Sales Executive", "Sales", "CTG", "ctg_bm", "sales_head"),
    ("csales2", "Habib", "Rahman", "Sales Executive", "Sales", "CTG", "ctg_bm", "sales_head"),
    ("csales3", "Tania", "Sarker", "Sales Executive", "Sales", "CTG", "ctg_bm", "sales_head"),
    ("ctg_coord", "Jamal", "Uddin", "Sales Coordinator", "Sales", "CTG", "ctg_bm", None),
)

# Sign-in accounts: (email local part, person key or None, access levels besides Employee).
# A row without a person is not an employee: ``Owner`` makes it the Owner (PO, 2026-12-19, same
# code path as ``manage.py assign_owner``), no level makes it the Administrator.
ACCOUNTS: tuple[tuple[str, str | None, tuple[str, ...]], ...] = (
    ("shamsul", None, ("Owner",)),  # the Product Owner: everything, no employee record
    ("admin", None, ()),  # installation management only (Administrator)
    ("chairman", "chairman", ("Management",)),
    ("md", "md", ("Management", "Line Manager")),
    ("intl.sales", "intl", ("Department Head", "Sales Setup", "Line Manager")),
    ("finance.controller", "fin_ctrl", ("Department Head", "Line Manager")),
    ("country.manager", "cm", ("Branch Manager", "Line Manager")),
    ("sales.head", "sales_head", ("Sales Manager", "Line Manager")),
    ("dhaka.sales", "dsales1", ("Sales Executive",)),
    ("service.manager", "svc_mgr", ("Department Head", "Line Manager")),
    # Escalation test: Sohel Rana reports to Habibur Rahman (Senior Service Engineer), who has NO
    # account, so Sohel's leave goes up to Habibur's manager, service.manager (BR-61).
    ("service.engineer", "svc_eng1", ()),
    ("warehouse", "wh_mgr", ("Department Head", "Line Manager")),
    ("store", "store1", ()),  # his manager (warehouse) has an account
    ("finance", "fin_mgr", ("Finance Officer", "Line Manager")),
    ("accounts", "acct1", ("Payroll Officer",)),
    ("hr.head", "hr_mgr", ("HR Manager", "Department Head", "Line Manager")),
    ("hr.officer", "hr_off", ("HR Officer",)),
    ("it", "it", ("Department Head", "Line Manager")),
    ("ctg.manager", "ctg_bm", ("Branch Manager", "Line Manager")),
    ("ctg.sales", "csales1", ("Sales Executive",)),
)


def _display(local: str, levels: tuple[str, ...]) -> str:
    return local.capitalize() if "Owner" in levels else "Administrator"


def _password() -> str:
    return "-".join(secrets.choice(WORDS) for _ in range(3)) + f"-{secrets.randbelow(900) + 100}"


class Command(BaseCommand):
    help = "Create the ZOJE demo company (development and test databases only, empty database)."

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
            f"passwords in {target}. Salaries exist for the Bangladesh offices only: the China "
            "Head Office staff are not on the Bangladesh payroll."
        )

    def _seed(self) -> list[tuple[str, str]]:
        if organization() is None:
            create_organization(
                {
                    "name": "ZOJE",
                    "legal_name": "ZOJE Sewing Machine Co., Ltd.",
                    # Fictional contact details for the printed letterhead.
                    "address": "Plot 14, Tejgaon Industrial Area, Dhaka 1208",
                    "phone": "+880 2 5500 0100",
                    "email": "info@zoje.test",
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
            ("Technical Service", "SVC"),
            ("Spare Parts & Warehouse", "WH"),
            ("Finance & Accounts", "FIN"),
            ("HR & Admin", "HR"),
            ("IT", "IT"),
        ):
            departments[name] = create_department({"name": name, "code": code, "parent_id": top.pk})
        branches = {
            "CN": create_branch(
                {
                    "name": "China Head Office",
                    "code": "CN",
                    "city": "Taizhou",
                    "country": "CN",
                    "address": "Head office, Taizhou, Zhejiang (demo address)",
                }
            ),
            "DHK": create_branch(
                {
                    "name": "Dhaka Office",
                    "code": "DHK",
                    "city": "Dhaka",
                    "country": "BD",
                    "address": "Plot 14, Tejgaon Industrial Area, Dhaka 1208",
                    "phone": "+880 2 5500 0100",
                }
            ),
            "CTG": create_branch(
                {
                    "name": "Chittagong Sales Office",
                    "code": "CTG",
                    "city": "Chattogram",
                    "country": "BD",
                    "address": "House 22, Road 3, Agrabad C/A, Chattogram 4100",
                    "phone": "+880 31 250 0200",
                }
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
        # Heads: the Chairman heads Management and each department has a head of its function;
        # the Managing Director heads the China Head Office, the country manager the Dhaka
        # Office and the branch manager the Chittagong Sales Office.
        update_department(top.pk, {"head_id": people["chairman"].pk})
        for dept, key in (
            ("Sales", "intl"),
            ("Technical Service", "svc_mgr"),
            ("Spare Parts & Warehouse", "wh_mgr"),
            ("Finance & Accounts", "fin_ctrl"),
            ("HR & Admin", "hr_mgr"),
            ("IT", "it"),
        ):
            update_department(departments[dept].pk, {"head_id": people[key].pk})
        for place, key in (("CN", "md"), ("DHK", "cm"), ("CTG", "ctg_bm")):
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
                display_name=person.full_name if person else _display(local, levels),
                employee=person,
                password=hash_password(password),
            )
            if person is None and "Owner" in levels:
                assign_owner_as_system(user.email)  # same code path as manage.py assign_owner
            elif person is None:
                UserRole.objects.create(user=user, role=administrator_role())
            else:
                for name in ("Employee", *levels):
                    UserRole.objects.create(user=user, role=roles[name])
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
