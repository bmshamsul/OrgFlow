"""Scaled demo data for the performance test (Phase 8). Run through ``manage.py shell`` by
scripts/perf.sh against the throwaway database ``orgflow_perf`` as the migrator role, after
``seed_demo_data --employees 500``. Synthetic data only; refuses any other database.

Adds: sign-in accounts, every optional module switched on, a year of leave and attendance, 12
finalized payroll runs, 2,000 expense claims, 3,000 invoices and 20,000 messages. Rows are written
with bulk inserts (the module services would audit and notify for every row); payroll runs go
through the payroll services so the figures are real.
"""

import datetime as dt
import os
import random
import secrets
import uuid
from decimal import Decimal

from django.core.management import call_command, get_commands
from django.db import connection, transaction

from orgflow.common import clock
from orgflow.modules.accounts.models import Permission, Role, RolePermission, User, UserRole
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import interface as module_registry
from orgflow.modules.modules import services as module_services
from orgflow.modules.organization.interface import get_organization
from orgflow.modules.people.models import Employee

if os.environ.get("ORGFLOW_DB_NAME") != "orgflow_perf":
    raise SystemExit("perf_seed.py runs only against the database orgflow_perf.")

SCALE = {
    "accounts": 80,
    "claims": int(os.environ.get("PERF_CLAIMS", "2000")),
    "invoices": int(os.environ.get("PERF_INVOICES", "3000")),
    "messages": int(os.environ.get("PERF_MESSAGES", "20000")),
    "attendance_days": int(os.environ.get("PERF_ATTENDANCE_DAYS", "365")),
    "payroll_runs": int(os.environ.get("PERF_PAYROLL_RUNS", "12")),
}
rng = random.Random(11)  # noqa: S311 (synthetic data, not security)
UTC = dt.UTC
TODAY = dt.date.today()
NOW = clock.now()


def step(text: str) -> None:
    print(f"[seed] {text}", flush=True)


def enable_modules() -> None:
    pending = [m.key for m in module_registry.current().registry if m.kind == "optional"]
    for _ in range(4):  # dependencies first; a few passes settle the order
        left = []
        for key in pending:
            try:
                module_services.set_module(key, True, actor=SYSTEM_ACTOR)
            except Exception:  # noqa: BLE001 (not ready yet, or not available: retried or skipped)
                left.append(key)
        pending = left
    step(f"modules on; not switched on: {pending or 'none'}")


def accounts() -> tuple[User, User, User, list[User]]:
    password = hash_password(secrets.token_urlsafe(24))  # nobody signs in: sessions are forced
    employees = list(Employee.objects.order_by("employee_code"))
    admin_all = Role.objects.create(name="Perf operator")
    RolePermission.objects.bulk_create(
        [
            RolePermission(role=admin_all, permission=p, scope="organization")
            for p in Permission.objects.all()
        ]
    )
    people = Permission.objects.get(code="people.employee.view")
    reader = Role.objects.create(name="Perf manager")
    RolePermission.objects.create(role=reader, permission=people, scope="reports")
    own = Role.objects.create(name="Perf employee")
    RolePermission.objects.create(role=own, permission=people, scope="own")
    boss = (
        Employee.objects.filter(direct_reports__isnull=False)
        .distinct()
        .order_by("employee_code")
        .first()
    )
    operator = User.objects.create(
        email="perf-operator@example.invalid", password=password, employee=employees[1]
    )
    UserRole.objects.create(user=operator, role=admin_all)
    manager = User.objects.create(
        email="perf-manager@example.invalid", password=password, employee=boss
    )
    UserRole.objects.create(user=manager, role=reader)
    staff = User.objects.create(
        email="perf-employee@example.invalid", password=password, employee=employees[200]
    )
    UserRole.objects.create(user=staff, role=own)
    others = []
    for index in range(SCALE["accounts"]):
        employee = employees[2 + index]
        if employee.pk in (boss.pk, employees[200].pk):
            continue
        others.append(
            User.objects.create(
                email=f"perf-user{index:03d}@example.invalid", password=password, employee=employee
            )
        )
    step(f"{3 + len(others)} accounts")
    return operator, manager, staff, others


def organization_basics() -> None:
    from orgflow.modules.organization.interface import update_organization

    org = get_organization()
    update_organization({"base_currency": "BDT", "country": "BD", "timezone": "Asia/Dhaka"})
    step(f"organization currency set ({org.name if org else '-'})")


def run_commands() -> None:
    for command in (
        "seed_demo_hr",
        "seed_demo_attendance",
        "seed_demo_payroll",
        "seed_demo_requisitions",
        "seed_demo_finance",
        "seed_demo_tasks",
        "seed_demo_projects",
        "seed_demo_forms",
        "seed_demo_announcements",
        "seed_demo_documents",
        "seed_demo_calendar",
    ):
        if command in get_commands():
            try:
                call_command(command, verbosity=0)
            except Exception as error:  # noqa: BLE001 (a command that expects the Meghna company)
                step(f"{command}: skipped ({type(error).__name__}: {str(error)[:80]})")


def leave_year() -> None:
    from orgflow.modules.leave.models import LeaveApplication, LeaveLedgerEntry, LeaveType

    types = list(LeaveType.objects.filter(is_active=True, paid=True))
    employees = list(Employee.objects.all())
    author = User.objects.order_by("created_at").first()
    ledger, apps = [], []
    for employee in employees:
        for leave_type in types:
            ledger.append(
                LeaveLedgerEntry(
                    employee=employee,
                    leave_type=leave_type,
                    year=TODAY.year,
                    delta=leave_type.annual_days,
                    reason="entitlement",
                )
            )
        for _ in range(rng.randint(2, 6)):
            start = TODAY - dt.timedelta(days=rng.randint(1, 360))
            days = rng.randint(1, 4)
            end = start + dt.timedelta(days=days - 1)
            leave_type = rng.choice(types)
            status = rng.choice(("approved", "approved", "approved", "pending", "rejected"))
            apps.append(
                LeaveApplication(
                    employee=employee,
                    leave_type=leave_type,
                    start_date=start,
                    end_date=end,
                    days=Decimal(days),
                    reason="Synthetic",
                    status=status,
                    created_by=author,
                )
            )
    LeaveLedgerEntry.objects.bulk_create(ledger, batch_size=2000)
    LeaveApplication.objects.bulk_create(apps, batch_size=2000)
    step(f"leave: {len(ledger)} ledger entries, {len(apps)} applications")


def attendance_year() -> None:
    from orgflow.modules.attendance.models import AttendanceRecord

    employees = list(Employee.objects.values_list("pk", flat=True))
    batch: list[AttendanceRecord] = []
    total = 0
    zone = dt.timezone(dt.timedelta(hours=6))
    for offset in range(1, SCALE["attendance_days"] + 1):
        day = TODAY - dt.timedelta(days=offset)
        if day.weekday() in (4, 5):  # Friday, Saturday (the demo company's weekly off days)
            continue
        for employee_id in employees:
            if rng.random() < 0.04:
                continue
            late = rng.random() < 0.1
            start = dt.datetime.combine(
                day, dt.time(9, rng.randint(20, 50) if late else rng.randint(0, 10)), zone
            )
            end = start + dt.timedelta(hours=8, minutes=rng.randint(0, 40))
            batch.append(
                AttendanceRecord(
                    employee_id=employee_id,
                    work_date=day,
                    check_in_at=start,
                    check_out_at=end,
                    source="mobile",
                    check_out_source="mobile",
                    received_at=start,
                    out_received_at=end,
                    late=late,
                )
            )
        if len(batch) >= 20000:
            AttendanceRecord.objects.bulk_create(batch, batch_size=5000)
            total += len(batch)
            batch = []
    AttendanceRecord.objects.bulk_create(batch, batch_size=5000)
    total += len(batch)
    step(f"attendance: {total} records")


def payroll_runs() -> None:
    from orgflow.modules.payroll import runs

    count = 0
    year, month = TODAY.year, TODAY.month
    months = []
    for _ in range(SCALE["payroll_runs"]):
        month -= 1
        if month == 0:
            year, month = year - 1, 12
        months.append((year, month))
    for year, month in reversed(months):
        run = runs.create_run(year, month)
        runs.calculate_now(run.pk)
        runs.finalize_run(run.pk)
        count += 1
    step(f"payroll: {count} finalized runs")


def finance_claims(author: User) -> None:
    from orgflow.modules.finance.models import (
        ExpenseCategory,
        ExpenseClaim,
        ExpenseItem,
        NumberCounter,
        Reimbursement,
        ReimbursementLine,
    )

    categories = list(ExpenseCategory.objects.all())
    employees = list(Employee.objects.all())
    claims, items, payments, lines = [], [], [], []
    counters: dict[int, int] = {}
    statuses = ("reimbursed", "reimbursed", "approved", "submitted", "rejected", "draft")
    for index in range(SCALE["claims"]):
        employee = rng.choice(employees)
        status = rng.choice(statuses)
        day = TODAY - dt.timedelta(days=rng.randint(1, 360))
        stamp = dt.datetime.combine(day, dt.time(10, 0), UTC)
        number = ""
        if status != "draft":
            counters[day.year] = counters.get(day.year, 0) + 1
            number = f"EXP-{day.year}-{counters[day.year]:05d}"
        count = rng.randint(1, 4)
        amounts = [Decimal(rng.randint(200, 9000)) for _ in range(count)]
        claim = ExpenseClaim(
            number=number,
            employee=employee,
            title=f"Synthetic claim {index + 1}",
            status=status,
            total=sum(amounts, Decimal("0")),
            currency="BDT",
            department_id=employee.department_id if status != "draft" else None,
            branch_id=employee.branch_id if status != "draft" else None,
            submitted_at=stamp if status != "draft" else None,
            approved_at=stamp if status in ("approved", "reimbursed") else None,
            reimbursed_at=stamp if status == "reimbursed" else None,
            created_by=author,
        )
        claims.append(claim)
        for position, amount in enumerate(amounts):
            items.append(
                ExpenseItem(
                    claim=claim,
                    position=position,
                    date=day,
                    category=rng.choice(categories),
                    description="Synthetic expense",
                    amount=amount,
                )
            )
        if status == "reimbursed":
            payment = Reimbursement(
                paid_on=day,
                method="bank",
                reference=f"TRX-{index:05d}",
                total=claim.total,
                currency="BDT",
                paid_by=author,
            )
            payments.append(payment)
            lines.append(ReimbursementLine(reimbursement=payment, claim=claim, amount=claim.total))
    ExpenseClaim.objects.bulk_create(claims, batch_size=1000)
    ExpenseItem.objects.bulk_create(items, batch_size=2000)
    Reimbursement.objects.bulk_create(payments, batch_size=1000)
    ReimbursementLine.objects.bulk_create(lines, batch_size=1000)
    for year, last in counters.items():
        NumberCounter.objects.update_or_create(kind="EXP", year=year, defaults={"last": last})
    step(f"finance: {len(claims)} claims, {len(items)} items, {len(payments)} payments")


def sales_invoices(author: User) -> None:
    from orgflow.modules.sales import base, documents
    from orgflow.modules.sales.models import (
        Invoice,
        InvoiceLine,
        InvoicePayment,
        Item,
        Party,
        SalesSettings,
        TaxRate,
    )

    SalesSettings.objects.update_or_create(key="default", defaults={"company_name": "Perf Ltd."})
    settings_row = SalesSettings.objects.get(key="default")
    tax = TaxRate.objects.create(name="VAT 15%", percent=Decimal("15"))
    items = [
        Item.objects.create(
            code=f"ITM-{n:04d}",
            name=name,
            kind="service",
            unit="pcs",
            unit_price=Decimal(price),
            default_tax=tax,
        )
        for n, (name, price) in enumerate(
            (
                ("Consulting", "3500"),
                ("Design", "85000"),
                ("Training", "12000"),
                ("Laptop", "78000"),
            ),
            1,
        )
    ]
    parties = [
        Party.objects.create(
            code=f"PTY-{n:05d}",
            name=f"Customer {n:03d} Ltd.",
            legal_name=f"Customer {n:03d} Ltd.",
            is_customer=True,
            country="BD",
            default_currency="BDT",
            payment_terms_days=30,
            created_by=author,
        )
        for n in range(1, 151)
    ]
    employees = list(Employee.objects.all()[:200])
    made = 0
    sequence: dict[int, int] = {}
    for _ in range(SCALE["invoices"]):
        owner = rng.choice(employees)
        party = rng.choice(parties)
        age = rng.randint(1, 360)
        issued_on = TODAY - dt.timedelta(days=age)
        inputs = []
        for _line in range(rng.randint(1, 3)):
            item = rng.choice(items)
            inputs.append(
                {
                    "item_id": item.pk,
                    "description": item.name,
                    "quantity": Decimal(rng.randint(1, 5)),
                    "unit": item.unit,
                    "unit_price": item.unit_price,
                    "discount_type": "amount",
                    "discount_value": Decimal("0.00"),
                    "tax_rate_id": tax.pk,
                    "tax_name": tax.name,
                    "tax_percent": tax.percent,
                }
            )
        invoice = Invoice(
            status="draft",
            party=party,
            currency="BDT",
            owner=owner,
            department_id=owner.department_id,
            branch_id=owner.branch_id,
            payment_terms_days=30,
            terms=settings_row.invoice_terms,
            created_by=author,
        )
        totals = documents.totals_of(inputs, "amount", Decimal("0"))
        documents.apply_totals(invoice, totals, "amount", Decimal("0"))
        invoice.save()
        documents.replace_lines(InvoiceLine, "invoice", invoice, inputs, totals)
        sequence[issued_on.year] = sequence.get(issued_on.year, 0) + 1
        Invoice.objects.filter(pk=invoice.pk).update(
            number=base.formatted(
                settings_row.invoice_prefix,
                issued_on.year,
                sequence[issued_on.year],
                settings_row.number_width,
            ),
            status="issued",
            issue_date=issued_on,
            due_date=issued_on + dt.timedelta(days=30),
            issued_at=NOW - dt.timedelta(days=age),
            issued_by=author,
        )
        invoice.refresh_from_db()
        roll = rng.random()
        if roll < 0.6:
            InvoicePayment.objects.create(
                invoice=invoice,
                paid_on=min(TODAY, issued_on + dt.timedelta(days=12)),
                amount=invoice.total,
                method="bank",
                reference="TT-1",
                recorded_by=author,
            )
            Invoice.objects.filter(pk=invoice.pk).update(paid_total=invoice.total, status="paid")
        made += 1
    from orgflow.modules.sales.models import NumberCounter

    for year, last in sequence.items():
        NumberCounter.objects.update_or_create(kind="INV", year=year, defaults={"last": last})
    step(f"sales: {made} invoices")


def pair_key(members: list[User]) -> str:
    ids = sorted(str(m.pk) for m in members)
    return f"{ids[0]}:{ids[-1]}"


def messages(users: list[User], operator: User) -> None:
    from orgflow.modules.messaging.models import Conversation, Message, Participant

    pool = [operator, *users]
    conversations = []
    for index in range(150):
        members = rng.sample(pool, rng.randint(2, 6))
        if operator not in members and index < 40:
            members[0] = operator
        direct = len(members) == 2
        conversations.append(
            (
                Conversation(
                    kind="direct" if direct else "group",
                    title="" if direct else f"Group {index}",
                    created_by=members[0],
                    direct_key=pair_key(members) if direct else None,
                ),
                members,
            )
        )
    seen_keys = set()
    chosen = []
    for conversation, members in conversations:
        if conversation.direct_key is not None and conversation.direct_key in seen_keys:
            continue
        seen_keys.add(conversation.direct_key)
        chosen.append((conversation, members))
    Conversation.objects.bulk_create([c for c, _ in chosen])
    Participant.objects.bulk_create(
        [Participant(conversation=c, user=u) for c, members in chosen for u in members]
    )
    batch = []
    for n in range(SCALE["messages"]):
        conversation, members = chosen[n % len(chosen)] if n < len(chosen) else rng.choice(chosen)
        conversation.message_counter += 1
        conversation.change_counter += 1
        at = NOW - dt.timedelta(minutes=SCALE["messages"] - n)
        batch.append(
            Message(
                conversation=conversation,
                sender=rng.choice(members),
                seq=conversation.message_counter,
                rev=conversation.change_counter,
                body=f"Synthetic message {n} about the quarterly plan",
                created_at=at,
            )
        )
        conversation.last_activity_at = at
    Message.objects.bulk_create(batch, batch_size=5000)
    for conversation, _ in chosen:
        conversation.save(update_fields=["message_counter", "change_counter", "last_activity_at"])
    step(f"messaging: {len(chosen)} conversations, {len(batch)} messages")


def payslips() -> None:
    from orgflow.modules.payroll.models import Payslip, RunLine

    stamp = NOW
    rows = [
        Payslip(run_line_id=pk, published_at=stamp)
        for pk in RunLine.objects.filter(run__status="finalized").values_list("pk", flat=True)
    ]
    Payslip.objects.bulk_create(rows, batch_size=2000)
    step(f"payroll: {len(rows)} published payslips (no PDF files)")


def quotations(author: User) -> None:
    from orgflow.modules.sales import documents
    from orgflow.modules.sales.models import Item, Party, Quotation, QuotationLine, TaxRate

    tax = TaxRate.objects.first()
    items = list(Item.objects.all())
    parties = list(Party.objects.all())
    employees = list(Employee.objects.all()[:200])
    for n in range(1, 1001):
        owner = rng.choice(employees)
        issued = TODAY - dt.timedelta(days=rng.randint(1, 300))
        inputs = []
        for _line in range(rng.randint(1, 3)):
            item = rng.choice(items)
            inputs.append(
                {
                    "item_id": item.pk,
                    "description": item.name,
                    "quantity": Decimal(rng.randint(1, 5)),
                    "unit": item.unit,
                    "unit_price": item.unit_price,
                    "discount_type": "amount",
                    "discount_value": Decimal("0.00"),
                    "tax_rate_id": tax.pk,
                    "tax_name": tax.name,
                    "tax_percent": tax.percent,
                }
            )
        quotation = Quotation(
            number=f"QT-{issued.year}-{n:05d}",
            status=rng.choice(("draft", "sent", "accepted", "declined", "expired")),
            party=rng.choice(parties),
            currency="BDT",
            owner=owner,
            department_id=owner.department_id,
            branch_id=owner.branch_id,
            issue_date=issued,
            valid_until=issued + dt.timedelta(days=30),
            created_by=author,
        )
        totals = documents.totals_of(inputs, "amount", Decimal("0"))
        documents.apply_totals(quotation, totals, "amount", Decimal("0"))
        quotation.save()
        documents.replace_lines(QuotationLine, "quotation", quotation, inputs, totals)
    step("sales: 1000 quotations")


def requisitions_and_forms(author: User, others: list[User]) -> None:
    from orgflow.modules.forms.models import Form, Submission
    from orgflow.modules.requisitions.models import Requisition, RequisitionType

    types = list(RequisitionType.objects.filter(is_active=True))
    employees = list(Employee.objects.all())
    if types:
        rows = []
        for n in range(1000):
            employee = rng.choice(employees)
            status = rng.choice(
                ("draft", "submitted", "approved", "approved", "rejected", "fulfilled")
            )
            day = TODAY - dt.timedelta(days=rng.randint(1, 360))
            rows.append(
                Requisition(
                    number="" if status == "draft" else f"REQ-{day.year}-{n + 1:05d}",
                    requisition_type=rng.choice(types),
                    requester=employee,
                    department_id=employee.department_id,
                    branch_id=employee.branch_id,
                    title=f"Synthetic request {n + 1}",
                    status=status,
                    submitted_at=None
                    if status == "draft"
                    else dt.datetime.combine(day, dt.time(9), UTC),
                    created_by=author,
                )
            )
        Requisition.objects.bulk_create(rows, batch_size=1000)
        step(f"requisitions: {len(rows)}")
    forms = list(Form.objects.filter(is_active=True))
    if forms and others:
        rows = []
        for _ in range(1000):
            user = rng.choice(others)
            employee = user.employee
            rows.append(
                Submission(
                    form=rng.choice(forms),
                    submitter=user,
                    employee=employee,
                    department_id=employee.department_id,
                    branch_id=employee.branch_id,
                    values={},
                    status=rng.choice(("submitted", "approved", "rejected")),
                )
            )
        Submission.objects.bulk_create(rows, batch_size=1000)
        step(f"forms: {len(rows)} submissions")


def calendar_events(operator: User, others: list[User]) -> None:
    from orgflow.modules.calendar.models import Calendar, Event, Invitation

    calendar, _ = Calendar.objects.get_or_create(kind="personal", owner=operator)
    events, invitations = [], []
    for n in range(600):
        start = dt.datetime.combine(
            TODAY + dt.timedelta(days=rng.randint(-200, 200)), dt.time(rng.randint(8, 16)), UTC
        )
        event = Event(
            calendar=calendar,
            title=f"Synthetic meeting {n}",
            start=start,
            end=start + dt.timedelta(hours=1),
            organizer=operator,
        )
        events.append(event)
        for user in rng.sample(others, 3):
            invitations.append(Invitation(event=event, invitee=user))
    Event.objects.bulk_create(events, batch_size=600)
    Invitation.objects.bulk_create(invitations, batch_size=2000)
    step(f"calendar: {len(events)} events, {len(invitations)} invitations")


def advances_and_documents(author: User) -> None:
    from orgflow.modules.documents.models import Document, DocumentVersion, Folder, FolderAccess
    from orgflow.modules.finance.models import Advance

    employees = list(Employee.objects.all())
    rows = []
    for n in range(500):
        employee = rng.choice(employees)
        day = TODAY - dt.timedelta(days=rng.randint(1, 300))
        rows.append(
            Advance(
                number=f"ADV-{day.year}-{n + 1:05d}",
                employee=employee,
                purpose=f"Synthetic advance {n + 1}",
                amount=Decimal(rng.randint(1000, 50000)),
                currency="BDT",
                requested_on=day,
                expected_settlement_on=day + dt.timedelta(days=30),
                status=rng.choice(("requested", "approved", "paid", "settled", "rejected")),
                department_id=employee.department_id,
                branch_id=employee.branch_id,
                created_by=author,
            )
        )
    Advance.objects.bulk_create(rows, batch_size=500)
    folders = [
        Folder(name=f"Folder {n:02d}", owner=author, access_mode="own") for n in range(1, 41)
    ]
    Folder.objects.bulk_create(folders)
    FolderAccess.objects.bulk_create(
        [FolderAccess(folder=f, subject_kind="everyone", level="view") for f in folders]
    )
    documents = [
        Document(folder=rng.choice(folders), title=f"Policy document {n}", created_by=author)
        for n in range(2000)
    ]
    Document.objects.bulk_create(documents, batch_size=1000)
    DocumentVersion.objects.bulk_create(
        [
            DocumentVersion(document=d, number=1, file_id=uuid.uuid4(), uploaded_by=author)
            for d in documents
        ],
        batch_size=1000,
    )
    step(f"finance: {len(rows)} advances")
    step(f"documents: {len(folders)} folders, {len(documents)} documents")


def main() -> None:
    organization_basics()
    operator, manager, staff, others = accounts()
    enable_modules()
    with transaction.atomic():
        run_commands()
    with transaction.atomic():
        leave_year()
        attendance_year()
    payroll_runs()
    with transaction.atomic():
        finance_claims(operator)
        sales_invoices(operator)
        quotations(operator)
        messages(others, operator)
        requisitions_and_forms(operator, others)
        calendar_events(operator, others)
        advances_and_documents(operator)
        payslips()
    with connection.cursor() as cursor:
        cursor.execute("ANALYZE")
    step("done")


main()
