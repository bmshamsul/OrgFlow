"""Ready-made access levels (PO decision 2026-12-22, access step 3).

One definition used everywhere: a new installation gets the non-sensitive ones as ordinary levels
(``bootstrap_organization``), an Owner creates any of them later from the template (API
``roles/from-template`` or ``manage.py access_templates``), and the ZOJE demo seed builds its levels
from the same grants. A template is only a starting point: the level made from it is an ordinary,
editable level that holds its own copy of the grants.

Whether a template is sensitive is never written down here. It is derived from the registered
permissions: a template that holds a sensitive permission needs an Owner to create it.
``tests/test_access_templates.py`` fails when a template names a permission that does not exist.
"""

from collections.abc import Iterable
from dataclasses import dataclass

Grant = tuple[str, str]


@dataclass(frozen=True)
class Template:
    key: str
    name: str
    description: str
    grants: tuple[Grant, ...]


# The Auditor reads across the whole organization and changes nothing. Only "view" rights that are
# not sensitive: no pay, no private HR, no personal contact details, no form answers (answers may
# hold anything), no sign-in or session data. Each line is a reviewed decision; a new "view"
# permission is not added here automatically (``test_access_templates`` lists the ones left out).
AUDITOR_CODES: tuple[str, ...] = (
    "organization.profile.view",
    "organization.report.view",
    "people.employee.view",
    "people.report.view",
    "hr.profile.view",
    "hr.document.view",
    "hr.equipment.view",
    "hr.history.view",
    "hr.onboarding.view",
    "attendance.record.view",
    "attendance.report.view",
    "leave.application.view",
    "leave.balance.view",
    "leave.report.view",
    "requisitions.request.view",
    "requisitions.report.view",
    "tasks.task.view",
    "tasks.report.view",
    "projects.project.view",
    "projects.report.view",
    "finance.expense.view",
    "finance.advance.view",
    "finance.budget.view",
    "finance.budget_summary.view",
    "finance.report.view",
    "sales.party.view",
    "sales.quotation.view",
    "sales.invoice.view",
    "sales.report.view",
    "announcements.report.view",
    "audit.log.view",
)

TEMPLATES: tuple[Template, ...] = (
    Template(
        key="employee",
        name="Employee",
        description=(
            "Their own record and everything they do for themselves: leave, attendance, "
            "claims, advances, requests, tasks, forms, messages and calendar."
        ),
        grants=(
            ("people.employee.view", "own"),
            ("people.directory.view", "organization"),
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
    Template(
        key="line_manager",
        name="Line Manager",
        description=(
            "The people who report to them, directly or indirectly: sees and approves their "
            "leave, attendance, requests and claims, and gives them tasks."
        ),
        grants=(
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
            ("recruitment.interview.conduct", "own"),
            ("performance.review.conduct", "reports"),
            ("training.report.view", "reports"),
        ),
    ),
    Template(
        key="department_head",
        name="Department Head",
        description=(
            "Everyone in their department and its sub-departments: approvals, team figures, "
            "department reports, sales and announcements for the department."
        ),
        grants=(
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
            ("recruitment.position.request", "department"),
            ("recruitment.position.approve", "department"),
            ("recruitment.interview.conduct", "own"),
            ("performance.review.conduct", "department"),
            ("training.report.view", "department"),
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
            ("forms.submission.view", "department"),
        ),
    ),
    Template(
        key="branch_manager",
        name="Branch Manager",
        description=(
            "Everyone working in their branch: approvals, branch reports, sales and "
            "announcements for the branch."
        ),
        grants=(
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
    Template(
        key="hr_manager",
        name="HR Manager",
        description=(
            "Runs HR for the whole organization, including private HR details and personal "
            "contact details."
        ),
        grants=(
            ("people.employee.view", "organization"),
            ("people.report.view", "organization"),
            ("people.employee.view_personal", "organization"),
            ("people.employee.create", "organization"),
            ("people.employee.update", "organization"),
            ("people.employee.transfer", "organization"),
            ("people.employee.deactivate", "organization"),
            ("leave.type.manage", "organization"),
            ("leave.application.view", "organization"),
            ("leave.application.view_detail", "organization"),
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
            ("hr.exit.manage", "organization"),
            ("recruitment.hiring.manage", "organization"),
            ("recruitment.addon.manage", "organization"),
            ("performance.cycle.manage", "organization"),
            ("performance.review.view_all", "organization"),
            ("performance.review.conduct", "organization"),
            ("performance.increment.propose", "organization"),
            ("training.catalogue.manage", "organization"),
            ("training.enrolment.manage", "organization"),
            ("training.report.view", "organization"),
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
            ("forms.submission.view", "organization"),
        ),
    ),
    Template(
        key="hr_officer",
        name="HR Officer",
        description=(
            "Day-to-day HR for the whole organization: employee records, leave, attendance "
            "and onboarding. No private HR details and no HR settings."
        ),
        grants=(
            ("people.employee.view", "organization"),
            ("people.employee.create", "organization"),
            ("people.employee.update", "organization"),
            ("people.employee.transfer", "organization"),
            ("recruitment.hiring.manage", "organization"),
            ("recruitment.addon.manage", "organization"),
            ("performance.cycle.manage", "organization"),
            ("performance.review.view_all", "organization"),
            ("training.catalogue.manage", "organization"),
            ("training.enrolment.manage", "organization"),
            ("training.report.view", "organization"),
            ("leave.application.view", "organization"),
            ("leave.application.view_detail", "organization"),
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
    Template(
        key="payroll_officer",
        name="Payroll Officer",
        description=(
            "Runs payroll for the whole organization: salaries, inputs, imports, runs, "
            "payslips and reports."
        ),
        grants=(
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
            ("payroll.payment_file.export", "organization"),
            ("payroll.settlement.manage", "organization"),
            ("payroll.payslip.view", "organization"),
            ("payroll.report.view", "organization"),
        ),
    ),
    Template(
        key="payroll_approver",
        name="Payroll Approver",
        description=(
            "The second person for pay: approves salary changes, payment-method changes and "
            "final settlements that someone else asked for. Cannot prepare them, and never "
            "decides on their own pay."
        ),
        grants=(
            ("people.employee.view", "organization"),
            ("payroll.salary.view", "organization"),
            ("payroll.salary.approve", "organization"),
        ),
    ),
    Template(
        key="finance_officer",
        name="Finance Officer",
        description=(
            "Pays approved expense claims and advances, keeps budgets and categories, and "
            "sees finance reports."
        ),
        grants=(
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
    Template(
        key="sales_executive",
        name="Sales Executive",
        description=("Customers and vendors, and their own quotations and draft invoices."),
        grants=(
            ("sales.party.view", "organization"),
            ("sales.party.manage", "organization"),
            ("sales.quotation.view", "own"),
            ("sales.quotation.manage", "own"),
            ("sales.invoice.view", "own"),
            ("sales.invoice.manage", "own"),
        ),
    ),
    Template(
        key="sales_setup",
        name="Sales Setup",
        description=(
            "Sets sales up for the whole organization: customers and vendors, items, tax "
            "rates and the sales settings (numbering, defaults, company details)."
        ),
        grants=(
            ("sales.party.view", "organization"),
            ("sales.party.manage", "organization"),
            ("sales.item.manage", "organization"),
            ("sales.tax.manage", "organization"),
            ("sales.settings.manage", "organization"),
        ),
    ),
    Template(
        key="sales_manager",
        name="Sales Manager",
        description=(
            "Customers and vendors, and the quotations and invoices of their own and of their team."
        ),
        grants=(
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
    Template(
        key="management",
        name="Management",
        description=(
            "The whole organization, read only: people and the reports of every area except "
            "individual pay and private HR. Sees total payroll cost and budget totals, and "
            "the company overview."
        ),
        grants=(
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
            ("sales.report.view", "organization"),
            ("announcements.report.view", "organization"),
            ("payroll.cost.view", "organization"),
            ("finance.budget_summary.view", "organization"),
        ),
    ),
    Template(
        key="auditor",
        name="Auditor",
        description=(
            "Reads everything across the whole organization and changes nothing. "
            "No pay, no private HR details, no personal contact details."
        ),
        grants=tuple((code, "organization") for code in AUDITOR_CODES),
    ),
)

BY_KEY: dict[str, Template] = {t.key: t for t in TEMPLATES}


def template_for(key: str) -> Template | None:
    return BY_KEY.get(key)


def grants_of(template: Template, registered: Iterable[str] | None = None) -> list[Grant]:
    """The template's grants, limited to permissions that exist (an installation or a test with a
    smaller registry gets what it can hold)."""
    known = None if registered is None else set(registered)
    return [(c, s) for c, s in template.grants if known is None or c in known]


def sensitive_in(template: Template, sensitive: Iterable[str]) -> bool:
    flagged = set(sensitive)
    return any(code in flagged for code, _ in template.grants)
