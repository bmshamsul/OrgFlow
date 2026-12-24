"""Importing payroll inputs and adjustments from CSV and Excel files (PAY-12, PAY-13, PAY-15 to
PAY-20, BR-53, INT-03).

The steps are separate on purpose: upload (the file is kept through the files service and its
columns are read), validate (map columns, check every row, preview the first 50), commit (write the
valid rows once). Committing the same batch again does nothing. Every row problem names the row of
the user's own file. The generic reading lives in ``orgflow.common.tabular``.
"""

import csv
import datetime as dt
import io
from collections.abc import Mapping
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common import clock
from orgflow.common.errors import Conflict, NotFound, StateInvalid, ValidationFailed
from orgflow.common.tabular import (
    Table,
    TableError,
    csv_cell,
    parse_decimal,
    read_table,
    resolve_columns,
)
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.files import interface as files
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.payroll import inputs
from orgflow.modules.payroll.config import (
    bad,
    components,
    mark_stale,
    text,
    unknown_fields,
)
from orgflow.modules.payroll.errors import RunBusy, RunFinalized
from orgflow.modules.payroll.models import (
    AttendanceInput,
    EmployeeSalary,
    ImportBatch,
    ImportTemplate,
    PayrollPeriod,
    PayrollRun,
    RunAdjustment,
)
from orgflow.modules.payroll.workdays import employment_window, month_bounds

MODULE = "payroll"
IMPORTS = "payroll.imports"
PURPOSE = "payroll.import"
OWNER_TYPE = "payroll.import_batch"
PREVIEW_ROWS = 50
MAX_ERROR_ROWS = 1000
MAX_PLAN_ERRORS = 5

ATTENDANCE_FIELDS = {
    "employee_code": "Employee code",
    "present_days": "Days present",
    "absent_days": "Days absent",
    "unpaid_leave_days": "Unpaid leave days",
    "overtime_hours": "Overtime hours",
    "late_count": "Times late",
    "half_days": "Half days",
    "absent_unapproved_days": "Unapproved absence days",
}
ADJUSTMENT_FIELDS = {
    "employee_code": "Employee code",
    "component_code": "Component code",
    "kind": "Earning or deduction",
    "label": "Label",
    "amount": "Amount",
    "note": "Note",
}
TARGETS: dict[str, dict[str, str]] = {
    "attendance": ATTENDANCE_FIELDS,
    "adjustments": ADJUSTMENT_FIELDS,
}
REQUIRED = {"attendance": ("employee_code",), "adjustments": ("employee_code", "amount")}


def target_fields(kind: str) -> list[dict[str, Any]]:
    return [
        {"field": name, "label": label, "required": name in REQUIRED[kind]}
        for name, label in TARGETS[kind].items()
    ]


# --- sample file ----------------------------------------------------------------------------------

#: Reference columns of the sample file. The importer ignores them (nothing maps to them).
SAMPLE_REFERENCE = ("Employee name", "Branch", "Department")


def sample_header(kind: str) -> list[str]:
    """Column names of the sample file: the field labels, which the import screen maps by name
    without a template. The employee code comes first, then the reference columns."""
    labels = list(TARGETS[kind].values())
    return [labels[0], *SAMPLE_REFERENCE, *labels[1:]]


def sample_employees(
    month: tuple[int, int], *, branch_id: Any = None, department_id: Any = None
) -> list[Any]:
    """People of the month who are on the payroll (a salary in force on their last day of work
    in the month), ordered by branch, department and name."""
    start, end = month_bounds(*month)
    people = list(
        inputs.period_employees(
            start,
            end,
            branch_id=branch_id,
            department_id=department_id,
            include_sub_departments=True,
        )
    )
    windows = {e.pk: employment_window(e.joined_on, e.left_on, start, end) for e in people}
    salaries = EmployeeSalary.objects.filter(
        employee_id__in=[pk for pk, w in windows.items() if w], effective_from__lte=end
    ).values_list("employee_id", "effective_from", "effective_to")
    paid: set[Any] = set()
    for employee_id, first, last in salaries:
        day = windows[employee_id][1]  # type: ignore[index]
        if first <= day and (last is None or last >= day):
            paid.add(employee_id)
    chosen = [e for e in people if e.pk in paid]
    chosen.sort(
        key=lambda e: (
            (e.branch.name if e.branch else "").casefold(),
            (e.department.name if e.department else "").casefold(),
            e.full_name.casefold(),
            e.employee_code,
        )
    )
    return chosen


def sample_csv(kind: str, people: Any) -> bytes:
    """The sample as UTF-8 with a byte order mark (Excel then reads Bangla and English names):
    a header row, then one row per person with every value column empty."""
    if kind not in TARGETS:
        raise bad("kind", "INVALID", "Choose attendance or adjustments.")
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n")
    header = sample_header(kind)
    writer.writerow(header)
    blanks = [""] * (len(header) - 1 - len(SAMPLE_REFERENCE))
    for e in people:
        writer.writerow(
            [
                csv_cell(e.employee_code),
                csv_cell(e.full_name),
                csv_cell(e.branch.name if e.branch else ""),
                csv_cell(e.department.name if e.department else ""),
                *blanks,
            ]
        )
    return ("\ufeff" + buffer.getvalue()).encode("utf-8")


# --- templates ----------------------------------------------------------------------------------


def template_snapshot(t: ImportTemplate) -> dict[str, Any]:
    return {
        "name": t.name,
        "kind": t.kind,
        "column_mapping": dict(t.column_mapping),
        "has_header": t.has_header,
        "sheet_name": t.sheet_name,
    }


def get_template(template_id: Any) -> ImportTemplate | None:
    try:
        return ImportTemplate.objects.filter(pk=template_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _mapping(value: Any, kind: str) -> dict[str, Any]:
    if not isinstance(value, Mapping):
        raise bad("column_mapping", "INVALID", "Give {field: column name or number}.")
    result: dict[str, Any] = {}
    for name, ref in value.items():
        if name not in TARGETS[kind]:
            raise bad("column_mapping", "UNKNOWN", f"{name!r} is not a field of this import.")
        if ref in (None, ""):
            continue
        if isinstance(ref, bool) or not isinstance(ref, (str, int)):
            raise bad("column_mapping", "INVALID", "A column is a name or a number.")
        if isinstance(ref, str) and len(ref) > 100:
            raise bad("column_mapping", "INVALID", "A column name is at most 100 characters.")
        result[name] = ref
    return result


_TEMPLATE_FIELDS = {"name", "kind", "column_mapping", "has_header", "sheet_name"}


@requires_module(MODULE, IMPORTS)
@transaction.atomic
def create_template(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> ImportTemplate:
    unknown_fields(data, _TEMPLATE_FIELDS)
    kind = data.get("kind")
    if kind not in TARGETS:
        raise bad("kind", "INVALID", "Choose attendance or adjustments.")
    template = ImportTemplate(
        name=text(data.get("name"), "name", maximum=100),
        kind=kind,
        column_mapping=_mapping(data.get("column_mapping", {}), kind),
        has_header=_flag(data.get("has_header", True), "has_header"),
        sheet_name=text(data.get("sheet_name"), "sheet_name", maximum=100, required=False),
    )
    _save_template(template)
    record(
        module=MODULE,
        action="payroll_import_template.create",
        entity_type="payroll_import_template",
        entity_id=template.pk,
        actor=actor,
        after=template_snapshot(template),
    )
    return template


def _flag(value: Any, name: str) -> bool:
    if not isinstance(value, bool):
        raise bad(name, "INVALID", "Use true or false.")
    return value


def _save_template(template: ImportTemplate) -> None:
    try:
        with transaction.atomic():
            template.save()
    except IntegrityError:
        raise Conflict("An import template with this name already exists.") from None


@requires_module(MODULE, IMPORTS)
@transaction.atomic
def update_template(
    template_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> ImportTemplate:
    unknown_fields(data, _TEMPLATE_FIELDS - {"kind"})
    found = get_template(template_id)
    if found is None:
        raise NotFound("Import template not found.")
    template = ImportTemplate.objects.select_for_update().get(pk=found.pk)
    before = template_snapshot(template)
    if "name" in data:
        template.name = text(data["name"], "name", maximum=100)
    if "column_mapping" in data:
        template.column_mapping = _mapping(data["column_mapping"], template.kind)
    if "has_header" in data:
        template.has_header = _flag(data["has_header"], "has_header")
    if "sheet_name" in data:
        template.sheet_name = text(data["sheet_name"], "sheet_name", maximum=100, required=False)
    _save_template(template)
    after = template_snapshot(template)
    if after != before:
        record(
            module=MODULE,
            action="payroll_import_template.update",
            entity_type="payroll_import_template",
            entity_id=template.pk,
            actor=actor,
            before=before,
            after=after,
        )
    return template


@requires_module(MODULE, IMPORTS)
@transaction.atomic
def delete_template(template_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    found = get_template(template_id)
    if found is None:
        raise NotFound("Import template not found.")
    before = template_snapshot(found)
    found.delete()
    record(
        module=MODULE,
        action="payroll_import_template.delete",
        entity_type="payroll_import_template",
        entity_id=found.pk,
        actor=actor,
        before=before,
    )


# --- reading and checking rows ------------------------------------------------------------------


def get_batch(batch_id: Any) -> ImportBatch | None:
    try:
        return ImportBatch.objects.select_related("period", "template").filter(pk=batch_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _headers(table: Table, has_header: bool) -> list[str]:
    width = max((len(r) for r in table.rows), default=0)
    if has_header and table.rows:
        first = table.rows[0]
        return [*first, *[""] * (width - len(first))]
    return [f"Column {i + 1}" for i in range(width)]


def _read(batch: ImportBatch, user: Any, sheet: str | None = None) -> Table:
    try:
        download = files.open_for_download(str(batch.file_id), user)
    except NotFound:
        raise NotFound("The uploaded file is not available.") from None
    try:
        return read_table(
            download.content, kind=batch.file_type, sheet=(sheet or batch.sheet_name) or None
        )
    except TableError as exc:
        raise ValidationFailed(
            details=[{"field": "file", "code": "BAD_FILE", "message": str(exc)}]
        ) from None


# Spreadsheets are parsed in memory, so an import file stays small however large attachments may be.
IMPORT_MAX_BYTES = 10 * 1024 * 1024


@dataclass
class Plan:
    """The outcome of checking a file: what would be written, and what is wrong."""

    total: int = 0
    attendance: dict[Any, dict[str, Any]] = field(default_factory=dict)
    adjustments: list[dict[str, Any]] = field(default_factory=list)
    errors: list[dict[str, Any]] = field(default_factory=list)  # [{"row", "errors": [...]}]
    error_rows: int = 0
    preview: list[dict[str, Any]] = field(default_factory=list)
    valid: int = 0


def _problem(field_name: str | None, code: str, message: str) -> dict[str, Any]:
    return {"field": field_name, "code": code, "message": message}


def _number(raw: str, name: str, *, places: int, minimum: Decimal, maximum: Decimal) -> Decimal:
    try:
        return parse_decimal(raw, places=places, minimum=minimum, maximum=maximum)
    except ValueError as exc:
        raise _Row(_problem(name, "INVALID_NUMBER", str(exc))) from None


class _Row(Exception):
    def __init__(self, problem: dict[str, Any]) -> None:
        super().__init__(problem["message"])
        self.problem = problem


def check_mapping(kind: str, columns: Mapping[str, int], problems: list[dict[str, Any]]) -> None:
    for name in REQUIRED[kind]:
        if name not in columns:
            problems.append(
                _problem(name, "REQUIRED", f"Map a column to {TARGETS[kind][name].lower()}.")
            )
    if kind == "attendance" and not set(columns) - {"employee_code"}:
        problems.append(_problem(None, "REQUIRED", "Map at least one column of days or hours."))
    if kind == "adjustments" and not ({"component_code", "label"} & set(columns)):
        problems.append(_problem("label", "REQUIRED", "Map a component code or a label."))


def plan_rows(
    batch: ImportBatch, table: Table, mapping: Mapping[str, Any], has_header: bool
) -> Plan:
    """Check every row of the file (nothing is written)."""
    kind = batch.kind
    if batch.period is None:  # every batch gets its month at upload
        raise StateInvalid("This import has no month.")
    headers = _headers(table, has_header)
    columns, problems = resolve_columns(headers, mapping, has_header=has_header)
    check_mapping(kind, columns, problems)
    if problems:
        raise ValidationFailed(details=problems)
    start, end = month_bounds(batch.period.year, batch.period.month)
    days_in_month = Decimal((end - start).days + 1)
    people = {e.employee_code.casefold(): e for e in inputs.period_employees(start, end)}
    comps = {c.code.casefold(): c for c in components(include_inactive=False)}
    plan = Plan()
    seen: dict[Any, int] = {}
    first = 1 if has_header else 0
    for index in range(first, len(table.rows)):
        row = table.rows[index]
        if not any(cell.strip() for cell in row):
            continue
        number = index + 1

        def cell(name: str, row: list[str] = row) -> str:
            at = columns.get(name)
            return row[at].strip() if at is not None and at < len(row) else ""

        # A row with only the person named (a line of the sample file nobody filled in) is skipped.
        if cell("employee_code") and not any(cell(n) for n in columns if n != "employee_code"):
            continue
        plan.total += 1

        problems_here: list[dict[str, Any]] = []
        employee = None
        code = cell("employee_code")
        if not code:
            problems_here.append(
                _problem("employee_code", "REQUIRED", "The employee code is empty.")
            )
        else:
            employee = people.get(code.casefold())
            if employee is None:
                problems_here.append(
                    _problem(
                        "employee_code",
                        "EMPLOYEE_NOT_FOUND",
                        f"No employee {code!r} was employed in this month.",
                    )
                )
        values: dict[str, Any] = {}
        try:
            if kind == "attendance":
                values = _attendance_values(cell, columns, days_in_month, problems_here)
                if employee is not None and not problems_here:
                    if employee.pk in seen:
                        problems_here.append(
                            _problem(
                                "employee_code",
                                "DUPLICATE",
                                f"{code!r} already appears in row {seen[employee.pk]}.",
                            )
                        )
                    else:
                        seen[employee.pk] = number
                        if not values:
                            problems_here.append(_problem(None, "EMPTY", "The row has no values."))
            else:
                values = _adjustment_values(cell, comps, problems_here)
        except _Row as exc:
            problems_here.append(exc.problem)
        if problems_here:
            plan.error_rows += 1
            if len(plan.errors) < MAX_ERROR_ROWS:
                plan.errors.append({"row": number, "errors": problems_here})
        else:
            plan.valid += 1
            if kind == "attendance":
                plan.attendance[employee.pk] = values  # type: ignore[union-attr]
            else:
                plan.adjustments.append({"employee": employee, **values, "row": number})
        if len(plan.preview) < PREVIEW_ROWS:
            plan.preview.append(
                {
                    "row": number,
                    "values": list(row),
                    "parsed": {} if problems_here else _parsed_text(values),
                    "errors": problems_here,
                }
            )
    return plan


def _parsed_text(values: Mapping[str, Any]) -> dict[str, str]:
    """What will be stored, as text, so the preview shows the number and not the typed cell."""
    return {
        name: str(value)
        for name, value in values.items()
        if name not in ("component", "row") and value is not None and not hasattr(value, "pk")
    }


def _attendance_values(
    cell: Any, columns: Mapping[str, int], days_in_month: Decimal, problems: list[dict[str, Any]]
) -> dict[str, Any]:
    values: dict[str, Any] = {}
    limits = {
        "present_days": days_in_month,
        "absent_days": days_in_month,
        "unpaid_leave_days": days_in_month,
        "overtime_hours": days_in_month * 24,
        "half_days": days_in_month,
        "absent_unapproved_days": days_in_month,
    }
    for name in (
        "present_days",
        "absent_days",
        "unpaid_leave_days",
        "overtime_hours",
        "late_count",
        "half_days",
        "absent_unapproved_days",
    ):
        if name not in columns or not cell(name):
            continue
        try:
            if name == "late_count":
                number = _number(
                    cell(name), name, places=2, minimum=Decimal(0), maximum=Decimal(1000)
                )
                if number != number.to_integral_value():
                    raise _Row(_problem(name, "INVALID_NUMBER", "Use a whole number."))
                values[name] = int(number)
            else:
                values[name] = _number(
                    cell(name), name, places=2, minimum=Decimal(0), maximum=limits[name]
                )
        except _Row as exc:
            problems.append(exc.problem)
    return values


def _adjustment_values(
    cell: Any, comps: Mapping[str, Any], problems: list[dict[str, Any]]
) -> dict[str, Any]:
    component = None
    code = cell("component_code")
    if code:
        component = comps.get(code.casefold())
        if component is None:
            problems.append(
                _problem("component_code", "COMPONENT_NOT_FOUND", f"No active component {code!r}.")
            )
    kind = cell("kind").casefold()
    if component is not None:
        kind = component.kind
    elif not kind:
        kind = "earning"
    if kind not in ("earning", "deduction"):
        problems.append(_problem("kind", "INVALID", "Use earning or deduction."))
    label = cell("label") or (component.name if component else "")
    if not label and not code:
        problems.append(_problem("label", "REQUIRED", "A label or a component code is needed."))
    if len(label) > 100:
        problems.append(_problem("label", "TOO_LONG", "The label is longer than 100 characters."))
    note = cell("note")
    if len(note) > 300:
        problems.append(_problem("note", "TOO_LONG", "The note is longer than 300 characters."))
    amount = Decimal(0)
    try:
        amount = _number(
            cell("amount"),
            "amount",
            places=2,
            minimum=Decimal("0.01"),
            maximum=Decimal("9999999999.99"),
        )
    except _Row as exc:
        problems.append(exc.problem)
    return {"component": component, "kind": kind, "label": label, "amount": amount, "note": note}


# --- upload, validate, commit -------------------------------------------------------------------


def _store_name(original: str, file_type: str) -> str:
    """CSV text is kept as ``.txt`` (its sniffed type); the original name stays on the batch."""
    base = original.rsplit(".", 1)[0] if "." in original else original
    return f"{base or 'import'}.{'xlsx' if file_type == 'xlsx' else 'txt'}"[:150]


def batch_snapshot(b: ImportBatch) -> dict[str, Any]:
    return {
        "kind": b.kind,
        "status": b.status,
        "file": b.original_name,
        "total_rows": b.total_rows,
        "valid_rows": b.valid_rows,
        "error_rows": b.error_rows,
        "imported_rows": b.imported_rows,
    }


def _year_month(value: Any) -> tuple[int, int]:
    if not isinstance(value, str):
        raise bad("month", "REQUIRED", "Give the month as YYYY-MM.")
    try:
        first = dt.date.fromisoformat(value.strip() + "-01")
    except ValueError:
        raise bad("month", "INVALID", "Use the form YYYY-MM.") from None
    if not 2000 <= first.year <= 2100:
        raise bad("month", "INVALID", "Use a year from 2000 to 2100.")
    return first.year, first.month


@requires_module(MODULE, IMPORTS)
@transaction.atomic
def upload(
    *,
    user: Any,
    filename: str,
    content: bytes,
    kind: Any,
    month: Any,
    template_id: Any = None,
    sheet: Any = None,
    has_header: bool | None = None,
    actor: Actor = SYSTEM_ACTOR,
) -> ImportBatch:
    """Keep the file (files service) and read its columns; nothing is imported yet."""
    if kind not in TARGETS:
        raise bad("kind", "INVALID", "Choose attendance or adjustments.")
    year, mon = _year_month(month)
    period = inputs.get_or_create_period(year, mon)
    if period.status == PayrollPeriod.Status.FINALIZED:
        raise RunFinalized("This month is finalized; nothing can be imported into it.")
    template = None
    if template_id not in (None, ""):
        template = get_template(template_id)
        if template is None or template.kind != kind:
            raise bad("template_id", "INVALID", "Choose a template of this kind of import.")
    sheet_name = str(sheet or (template.sheet_name if template else "") or "").strip()[:100]
    try:
        table = read_table(content, sheet=sheet_name or None)
    except TableError as exc:
        raise ValidationFailed(
            details=[{"field": "file", "code": "BAD_FILE", "message": str(exc)}]
        ) from None
    if not table.rows:
        raise ValidationFailed(
            details=[{"field": "file", "code": "EMPTY", "message": "The file has no rows."}]
        )
    if has_header is None:
        has_header = template.has_header if template else True
    stored = files.upload(
        user=user,
        purpose=PURPOSE,
        filename=_store_name(filename or "import", table.kind),
        content=content,
    )
    batch = ImportBatch.objects.create(
        kind=kind,
        period=period,
        template=template,
        file_id=stored.pk,
        original_name=(filename or "import")[:200],
        file_type=table.kind,
        sheet_name=sheet_name,
        has_header=has_header,
        mapping=dict(template.column_mapping) if template else {},
        columns=_headers(table, has_header),
        total_rows=max(len(table.rows) - (1 if has_header else 0), 0),
        uploaded_by=user,
        preview=[
            {"row": i + 1, "values": row, "errors": []}
            for i, row in enumerate(table.rows[:PREVIEW_ROWS])
        ],
    )
    files.link(
        stored.pk,
        user=user,
        owner_module=MODULE,
        owner_type=OWNER_TYPE,
        owner_id=batch.pk,
        purpose=PURPOSE,
    )
    record(
        module=MODULE,
        action="payroll_import.upload",
        entity_type="payroll_import",
        entity_id=batch.pk,
        actor=actor,
        after={**batch_snapshot(batch), "month": period.label},
        context={"file_type": table.kind, "size": len(content)},
    )
    return batch


@requires_module(MODULE, IMPORTS)
@transaction.atomic
def validate(
    batch_id: Any, data: Mapping[str, Any], *, user: Any, actor: Actor = SYSTEM_ACTOR
) -> ImportBatch:
    """Map the columns, check every row and keep the first rows with their problems as a preview.
    The mapping may come from the request, from a template, or from an earlier validation."""
    unknown_fields(data, {"mapping", "has_header", "template_id", "sheet_name"})
    found = get_batch(batch_id)
    if found is None:
        raise NotFound("Import not found.")
    batch = (
        ImportBatch.objects.select_for_update(of=("self",))
        .select_related("period", "template")
        .get(pk=found.pk)
    )
    if batch.status == ImportBatch.Status.COMMITTED:
        raise StateInvalid("This import was already committed.")
    if batch.period is not None and batch.period.status == PayrollPeriod.Status.FINALIZED:
        raise RunFinalized("This month is finalized; nothing can be imported into it.")
    if data.get("template_id") not in (None, ""):
        template = get_template(data["template_id"])
        if template is None or template.kind != batch.kind:
            raise bad("template_id", "INVALID", "Choose a template of this kind of import.")
        batch.template = template
        batch.mapping = dict(template.column_mapping)
        batch.has_header = template.has_header
        batch.sheet_name = template.sheet_name
    if "mapping" in data:
        batch.mapping = _mapping(data["mapping"], batch.kind)
    if "has_header" in data:
        batch.has_header = _flag(data["has_header"], "has_header")
    if "sheet_name" in data:
        batch.sheet_name = text(data["sheet_name"], "sheet_name", maximum=100, required=False)
    table = _read(batch, user)
    batch.columns = _headers(table, batch.has_header)
    plan = plan_rows(batch, table, batch.mapping, batch.has_header)
    batch.total_rows = plan.total
    batch.valid_rows = plan.valid
    batch.error_rows = plan.error_rows
    batch.errors = plan.errors
    batch.preview = plan.preview
    batch.status = ImportBatch.Status.VALIDATED
    batch.save()
    record(
        module=MODULE,
        action="payroll_import.validate",
        entity_type="payroll_import",
        entity_id=batch.pk,
        actor=actor,
        after=batch_snapshot(batch),
    )
    return batch


@requires_module(MODULE, IMPORTS)
@transaction.atomic
def commit(
    batch_id: Any, *, skip_invalid: bool = False, user: Any, actor: Actor = SYSTEM_ACTOR
) -> tuple[ImportBatch, bool]:
    """Write the valid rows. Returns ``(batch, done_now)``: committing a batch that was already
    committed changes nothing and returns ``done_now`` False. With errors in the file nothing is
    written unless ``skip_invalid`` says to import only the valid rows."""
    found = get_batch(batch_id)
    if found is None:
        raise NotFound("Import not found.")
    batch = (
        ImportBatch.objects.select_for_update(of=("self",))
        .select_related("period", "template")
        .get(pk=found.pk)
    )
    if batch.status == ImportBatch.Status.COMMITTED:
        return batch, False
    if batch.status != ImportBatch.Status.VALIDATED:
        raise StateInvalid("Validate the import (and check the preview) before committing it.")
    period = PayrollPeriod.objects.select_for_update().get(pk=batch.period_id)  # type: ignore[misc]
    if period.status == PayrollPeriod.Status.FINALIZED:
        raise RunFinalized("This month is finalized; nothing can be imported into it.")
    table = _read(batch, user)
    plan = plan_rows(batch, table, batch.mapping, batch.has_header)
    if plan.error_rows and not skip_invalid:
        raise ValidationFailed(
            "The file has rows with problems. Fix the file, or import only the valid rows.",
            details=[
                {
                    "field": f"row {e['row']}",
                    "code": "ROW_INVALID",
                    "message": e["errors"][0]["message"],
                }
                for e in plan.errors[:MAX_PLAN_ERRORS]
            ],
        )
    if batch.kind == "attendance":
        written = _write_attendance(batch, period, plan, user)
    else:
        written = _write_adjustments(batch, period, plan, user)
    batch.status = ImportBatch.Status.COMMITTED
    batch.total_rows, batch.valid_rows, batch.error_rows = plan.total, plan.valid, plan.error_rows
    batch.errors, batch.preview = plan.errors, plan.preview
    batch.imported_rows = written
    batch.committed_by = user
    batch.committed_at = clock.now()
    batch.save()
    if written and batch.kind != "adjustments":
        # Adjustments already marked their own run stale while holding its lock; locking every
        # open run again here could deadlock with a salary save (review note 1).
        mark_stale()
    record(
        module=MODULE,
        action="payroll_import.commit",
        entity_type="payroll_import",
        entity_id=batch.pk,
        actor=actor,
        after=batch_snapshot(batch),
        context={"month": period.label, "skipped_invalid": bool(plan.error_rows)},
    )
    return batch, True


def _write_attendance(batch: ImportBatch, period: PayrollPeriod, plan: Plan, user: Any) -> int:
    existing = {
        row.employee_id: row
        for row in AttendanceInput.objects.select_for_update().filter(
            period=period, source=AttendanceInput.Source.IMPORT
        )
    }
    for employee_id, values in plan.attendance.items():
        row = existing.get(employee_id) or AttendanceInput(
            period=period, employee_id=employee_id, source=AttendanceInput.Source.IMPORT
        )
        for name in inputs.FIELDS:
            setattr(row, name, values.get(name))
        row.batch = batch
        row.entered_by = user
        row.save()
    return len(plan.attendance)


def _write_adjustments(batch: ImportBatch, period: PayrollPeriod, plan: Plan, user: Any) -> int:
    run = PayrollRun.objects.select_for_update().filter(period=period).first()
    if run is None:
        raise StateInvalid("Create the payroll run for this month before importing adjustments.")
    if run.status == PayrollRun.Status.FINALIZED:
        raise RunFinalized()
    if run.status == PayrollRun.Status.CALCULATING:
        raise RunBusy()
    RunAdjustment.objects.bulk_create(
        [
            RunAdjustment(
                run=run,
                employee=row["employee"],
                kind=row["kind"],
                component=row["component"],
                label=row["label"],
                amount=row["amount"],
                note=row["note"],
                batch=batch,
                created_by=user,
            )
            for row in plan.adjustments
        ]
    )
    if plan.adjustments and run.status == PayrollRun.Status.CALCULATED and not run.stale:
        run.stale = True
        run.save(update_fields=["stale"])
    return len(plan.adjustments)
