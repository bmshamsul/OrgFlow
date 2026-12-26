"""HTTP API for payroll.

Everything here is sensitive (BR-56). Permissions that reach people (salary, inputs, run lines,
payslips, reports) are scoped: an employee outside the caller's scope is reported as not found
(authorization-model.md 4 rule 6). Running payroll for the whole organization (components,
structures, processing, finalizing, imports) needs organization-wide permissions. Everyone sees
their own payslips without any payroll permission. The Administrator role holds none of this.
"""

import datetime as dt
from collections.abc import Mapping
from decimal import Decimal
from typing import Any

from django.conf import settings
from django.db.models import Count, Q, Sum
from django.db.models.fields.json import KeyTransform
from django.http import HttpResponse
from django.http.response import HttpResponseBase
from django.utils.http import content_disposition_header
from django.utils.text import slugify
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.api import (
    PAGE_DOC,
    PAGE_PARAMS,
    body,
    bool_param,
    choice_param,
    page,
    paged,
    params,
    plain,
    query,
    uuid_param,
)
from orgflow.common.errors import (
    InvalidFilter,
    NotFound,
    PayloadTooLarge,
    PermissionDenied,
    ValidationFailed,
)
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import ScopeSet, actor, in_scope_or_404, scope
from orgflow.modules.audit.interface import record
from orgflow.modules.files import interface as files
from orgflow.modules.modules.interface import AUTHENTICATED, DeclaredAPIView, RequiresPermission
from orgflow.modules.organization.interface import branch as find_branch
from orgflow.modules.organization.interface import department as find_department
from orgflow.modules.organization.interface import organization_today, subtree_ids
from orgflow.modules.payroll import (
    attendance_pay,
    config,
    importing,
    inputs,
    overtime,
    payslips,
    reports,
    runs,
    salary_changes,
    statutory_config,
)
from orgflow.modules.payroll.models import (
    BonusType,
    EmployeeSalary,
    ImportBatch,
    ImportTemplate,
    OvertimePositionRule,
    PayrollPeriod,
    PayrollRun,
    PayrollSettings,
    Payslip,
    RunAdjustment,
    RunLine,
    SalaryChange,
    SalaryComponent,
    SalaryStructure,
    TaxDeclaration,
    TaxYear,
)
from orgflow.modules.payroll.policies import may_view_payslip
from orgflow.modules.payroll.workdays import month_bounds
from orgflow.modules.people.interface import employee as find_employee
from orgflow.modules.people.interface import employees as people_employees

COMPONENT_MANAGE = "payroll.component.manage"
STRUCTURE_MANAGE = "payroll.structure.manage"


def _audit_read(
    request: Request, action: str, entity_type: str, entity_id: Any, **context: Any
) -> None:
    """A security audit entry for a read of pay data by somebody other than the person it is about
    (F10). It names who and what, never the figures."""
    record(
        module="payroll",
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        actor=actor(request),
        context=context,
        security=True,
    )


SALARY_VIEW = "payroll.salary.view"
SALARY_MANAGE = "payroll.salary.manage"
SALARY_APPROVE = "payroll.salary.approve"
INPUT_MANAGE = "payroll.input.manage"
IMPORT_MANAGE = "payroll.import.manage"
RUN_VIEW = "payroll.run.view"
RUN_PROCESS = "payroll.run.process"
RUN_FINALIZE = "payroll.run.finalize"
PAYSLIP_VIEW = "payroll.payslip.view"
REPORT_VIEW = "payroll.report.view"

_Obj = serializers.DictField()
_List = serializers.ListField(child=serializers.DictField())


def _shape(label: str, /, **fields: Any) -> Any:
    return inline_serializer(label, fields)


def _money(**kwargs: Any) -> Any:
    return serializers.CharField(**kwargs)


_Component = _shape(
    "PayrollComponent",
    id=serializers.UUIDField(),
    code=serializers.CharField(),
    name=serializers.CharField(),
    kind=serializers.ChoiceField(choices=[k for k, _ in SalaryComponent.Kind.choices]),
    calculation=serializers.ChoiceField(
        choices=[c for c, _ in SalaryComponent.Calculation.choices]
    ),
    default_amount=_money(allow_null=True),
    default_percent=_money(allow_null=True),
    taxable=serializers.BooleanField(),
    is_active=serializers.BooleanField(),
    order=serializers.IntegerField(),
)
_ComponentWrite = _shape(
    "PayrollComponentWrite",
    code=serializers.CharField(required=False),
    name=serializers.CharField(required=False),
    kind=serializers.CharField(required=False),
    calculation=serializers.CharField(required=False),
    default_amount=serializers.CharField(required=False, allow_null=True),
    default_percent=serializers.CharField(required=False, allow_null=True),
    taxable=serializers.BooleanField(required=False),
    is_active=serializers.BooleanField(required=False),
    order=serializers.IntegerField(required=False),
)
_OvertimeRule = _shape(
    "PayrollOvertimeRule",
    id=serializers.UUIDField(),
    job_title=serializers.CharField(),
    rate=_money(allow_null=True),
    multiplier=_money(allow_null=True),
    is_active=serializers.BooleanField(),
)
_OvertimeRuleWrite = _shape(
    "PayrollOvertimeRuleWrite",
    job_title=serializers.CharField(required=False),
    rate=serializers.CharField(required=False, allow_null=True),
    multiplier=serializers.CharField(required=False, allow_null=True),
    is_active=serializers.BooleanField(required=False),
)
_PayrollSettings = _shape(
    "PayrollSettings",
    overtime_method=serializers.ChoiceField(
        choices=[m for m, _ in PayrollSettings.OvertimeMethod.choices]
    ),
    overtime_hours_per_month=serializers.IntegerField(),
    overtime_multiplier=_money(),
    overtime_rate=_money(),
    positions=_OvertimeRule.__class__(many=True),
)
_PayrollSettingsWrite = _shape(
    "PayrollSettingsWrite",
    overtime_method=serializers.CharField(required=False),
    overtime_hours_per_month=serializers.IntegerField(required=False),
    overtime_multiplier=serializers.CharField(required=False),
    overtime_rate=serializers.CharField(required=False),
)
_AttendanceEffects = _shape(
    "PayrollAttendanceEffects",
    day=_Obj,
    late=_Obj,
    half_day=_Obj,
    absence=_Obj,
    pf_after_deductions=serializers.BooleanField(),
    gratuity_reduces=serializers.BooleanField(),
    from_leave=_Obj,
)
_AttendanceEffectsWrite = _shape(
    "PayrollAttendanceEffectsWrite",
    day=serializers.DictField(required=False),
    late=serializers.DictField(required=False),
    half_day=serializers.DictField(required=False),
    absence=serializers.DictField(required=False),
    pf_after_deductions=serializers.BooleanField(required=False),
    gratuity_reduces=serializers.BooleanField(required=False),
)
_Structure = _shape(
    "PayrollStructure",
    id=serializers.UUIDField(),
    name=serializers.CharField(),
    description=serializers.CharField(),
    is_active=serializers.BooleanField(),
    lines=_List,
)
_StructureWrite = _shape(
    "PayrollStructureWrite",
    name=serializers.CharField(required=False),
    description=serializers.CharField(required=False),
    is_active=serializers.BooleanField(required=False),
    lines=serializers.ListField(child=serializers.DictField(), required=False),
)
_Salary = _shape(
    "PayrollSalary",
    id=serializers.UUIDField(),
    employee_id=serializers.UUIDField(),
    structure=_Obj,
    basic=_money(),
    effective_from=serializers.DateField(),
    effective_to=serializers.DateField(allow_null=True),
    overrides=_List,
)
_SalaryWrite = _shape(
    "PayrollSalaryWrite",
    structure_id=serializers.UUIDField(),
    basic=serializers.CharField(),
    effective_from=serializers.DateField(),
    reason=serializers.CharField(),
    overrides=serializers.ListField(child=serializers.DictField(), required=False),
)
_SalaryChange = _shape(
    "PayrollSalaryChange",
    id=serializers.UUIDField(),
    employee=serializers.DictField(),
    status=serializers.CharField(),
    effective_from=serializers.DateField(),
    reason=serializers.CharField(),
    requested_by=serializers.DictField(),
    requested_at=serializers.DateTimeField(),
    decided_by=serializers.DictField(allow_null=True),
    decided_at=serializers.DateTimeField(allow_null=True),
    decision_note=serializers.CharField(),
    amounts_visible=serializers.BooleanField(),
    current=serializers.DictField(),
    proposed=serializers.DictField(),
    can=serializers.DictField(),
)
_SalaryDecision = _shape("PayrollSalaryDecision", note=serializers.CharField(required=False))
_SalaryRow = _shape(
    "PayrollSalaryRow", employee=_Obj, salary=serializers.DictField(allow_null=True)
)
_Run = _shape(
    "PayrollRun",
    id=serializers.UUIDField(),
    month=serializers.CharField(),
    status=serializers.CharField(),
    stale=serializers.BooleanField(),
    currency=serializers.CharField(),
    employee_count=serializers.IntegerField(),
    totals=_Obj,
    calculated_at=serializers.DateTimeField(allow_null=True),
    finalized_at=serializers.DateTimeField(allow_null=True),
    calculation_error=serializers.CharField(),
    warnings=serializers.ListField(child=serializers.CharField()),
    skipped=_List,
    modules_used=serializers.ListField(child=serializers.CharField()),
    payslips=_Obj,
    bonus_type_ids=serializers.ListField(child=serializers.UUIDField()),
    can=_Obj,
)
_RunCreate = _shape(
    "PayrollRunCreate", year=serializers.IntegerField(), month=serializers.IntegerField()
)
_Finalize = _shape("PayrollRunFinalize", confirm_own_line=serializers.BooleanField(required=False))
_Line = _shape(
    "PayrollRunLine",
    id=serializers.UUIDField(),
    employee=_Obj,
    gross=_money(),
    deductions=_money(),
    net=_money(),
    days=_Obj,
    overtime_hours=_money(),
    inputs=_Obj,
    warnings=serializers.ListField(child=serializers.CharField()),
    items=_List,
    info=_List,
)
_Adjustment = _shape(
    "PayrollAdjustment",
    id=serializers.UUIDField(),
    employee=_Obj,
    kind=serializers.CharField(),
    component_id=serializers.UUIDField(allow_null=True),
    label=serializers.CharField(),
    amount=_money(),
    note=serializers.CharField(),
    corrects_run_id=serializers.UUIDField(allow_null=True),
    created_at=serializers.DateTimeField(),
)
_AdjustmentWrite = _shape(
    "PayrollAdjustmentWrite",
    employee_id=serializers.UUIDField(),
    component_id=serializers.UUIDField(required=False, allow_null=True),
    kind=serializers.CharField(required=False),
    label=serializers.CharField(required=False),
    amount=serializers.CharField(),
    note=serializers.CharField(required=False),
    corrects_run_id=serializers.UUIDField(required=False, allow_null=True),
)
_InputRow = _shape(
    "PayrollInputRow",
    employee=_Obj,
    by_source=_Obj,
    values=_Obj,
    sources=_Obj,
    overrides=_List,
)
_InputsWrite = _shape(
    "PayrollInputsWrite", rows=serializers.ListField(child=serializers.DictField())
)
_Template = _shape(
    "PayrollImportTemplate",
    id=serializers.UUIDField(),
    name=serializers.CharField(),
    kind=serializers.CharField(),
    column_mapping=_Obj,
    has_header=serializers.BooleanField(),
    sheet_name=serializers.CharField(),
)
_TemplateWrite = _shape(
    "PayrollImportTemplateWrite",
    name=serializers.CharField(required=False),
    kind=serializers.CharField(required=False),
    column_mapping=serializers.DictField(required=False),
    has_header=serializers.BooleanField(required=False),
    sheet_name=serializers.CharField(required=False),
)
_Batch = _shape(
    "PayrollImportBatch",
    id=serializers.UUIDField(),
    kind=serializers.CharField(),
    month=serializers.CharField(),
    status=serializers.CharField(),
    file_name=serializers.CharField(),
    file_type=serializers.CharField(),
    sheet_name=serializers.CharField(),
    has_header=serializers.BooleanField(),
    mapping=_Obj,
    columns=serializers.ListField(child=serializers.CharField()),
    template=serializers.DictField(allow_null=True),
    total_rows=serializers.IntegerField(),
    valid_rows=serializers.IntegerField(),
    error_rows=serializers.IntegerField(),
    imported_rows=serializers.IntegerField(),
    errors=_List,
    preview=_List,
    fields=_List,
    uploaded_at=serializers.DateTimeField(),
    committed_at=serializers.DateTimeField(allow_null=True),
)
_Upload = _shape(
    "PayrollImportUpload",
    file=serializers.FileField(),
    kind=serializers.CharField(),
    month=serializers.CharField(),
    template_id=serializers.UUIDField(required=False),
    sheet_name=serializers.CharField(required=False),
    has_header=serializers.BooleanField(required=False),
)
_Validate = _shape(
    "PayrollImportValidate",
    mapping=serializers.DictField(required=False),
    has_header=serializers.BooleanField(required=False),
    template_id=serializers.UUIDField(required=False),
    sheet_name=serializers.CharField(required=False),
)
_Commit = _shape("PayrollImportCommit", skip_invalid=serializers.BooleanField(required=False))
_Payslip = _shape(
    "PayrollPayslip",
    id=serializers.UUIDField(),
    month=serializers.CharField(),
    currency=serializers.CharField(),
    employee=_Obj,
    gross=_money(),
    deductions=_money(),
    net=_money(),
    published_at=serializers.DateTimeField(),
    file_id=serializers.UUIDField(allow_null=True),
    days=_Obj,
    items=_List,
    info=_List,
)
_ImportField = _shape(
    "PayrollImportField",
    field=serializers.CharField(),
    label=serializers.CharField(),
    required=serializers.BooleanField(),
)
_PfPart = _shape(
    "PayrollPfPart", mode=serializers.ChoiceField(choices=["percent", "fixed"]), value=_money()
)
_Vesting = _shape("PayrollVestingStep", years=serializers.IntegerField(), percent=_money())
_Statutory = _shape(
    "PayrollStatutory",
    tax_enabled=serializers.BooleanField(),
    pf=_shape(
        "PayrollProvidentFund",
        enabled=serializers.BooleanField(),
        employee=_PfPart,
        company=_PfPart,
        eligible_months=serializers.IntegerField(),
        vesting=serializers.ListField(child=_Vesting),
    ),
    gratuity=_shape(
        "PayrollGratuitySettings",
        enabled=serializers.BooleanField(),
        months_per_year=_money(),
        min_years=serializers.IntegerField(),
    ),
)
_StatutoryWrite = _shape(
    "PayrollStatutoryWrite",
    tax_enabled=serializers.BooleanField(required=False),
    pf=serializers.DictField(required=False),
    gratuity=serializers.DictField(required=False),
)
_TaxSlab = _shape("PayrollTaxSlab", up_to=_money(allow_null=True), rate=_money())
_TaxExemption = _shape(
    "PayrollTaxExemption",
    component_id=serializers.UUIDField(),
    component_name=serializers.CharField(),
    amount=_money(allow_null=True),
    percent=_money(allow_null=True),
)
_TaxYear = _shape(
    "PayrollTaxYear",
    id=serializers.UUIDField(),
    label=serializers.CharField(),
    start_date=serializers.DateField(),
    end_date=serializers.DateField(),
    is_active=serializers.BooleanField(),
    slabs=serializers.ListField(child=_TaxSlab),
    minimum_tax=_money(),
    rebate_percent=_money(),
    rebate_cap_percent=_money(allow_null=True),
    rebate_cap_amount=_money(allow_null=True),
    exemptions=serializers.ListField(child=_TaxExemption),
)
_TaxYearWrite = _shape(
    "PayrollTaxYearWrite",
    label=serializers.CharField(required=False),
    start_date=serializers.CharField(required=False),
    end_date=serializers.CharField(required=False),
    is_active=serializers.BooleanField(required=False),
    slabs=serializers.ListField(child=serializers.DictField(), required=False),
    minimum_tax=serializers.CharField(required=False, allow_null=True),
    rebate_percent=serializers.CharField(required=False, allow_null=True),
    rebate_cap_percent=serializers.CharField(required=False, allow_null=True),
    rebate_cap_amount=serializers.CharField(required=False, allow_null=True),
    exemptions=serializers.ListField(child=serializers.DictField(), required=False),
)
_BonusType = _shape(
    "PayrollBonusType",
    id=serializers.UUIDField(),
    name=serializers.CharField(),
    calculation=serializers.ChoiceField(choices=[c for c, _ in BonusType.Calculation.choices]),
    value=_money(),
    eligible_after_months=serializers.IntegerField(),
    pro_rata=serializers.BooleanField(),
    taxable=serializers.BooleanField(),
    is_active=serializers.BooleanField(),
)
_BonusTypeWrite = _shape(
    "PayrollBonusTypeWrite",
    name=serializers.CharField(required=False),
    calculation=serializers.CharField(required=False),
    value=serializers.CharField(required=False),
    eligible_after_months=serializers.IntegerField(required=False),
    pro_rata=serializers.BooleanField(required=False),
    taxable=serializers.BooleanField(required=False),
    is_active=serializers.BooleanField(required=False),
)
_Declaration = _shape(
    "PayrollTaxDeclaration",
    tax_year=_shape(
        "PayrollTaxDeclarationYear",
        id=serializers.UUIDField(),
        label=serializers.CharField(),
        start_date=serializers.DateField(),
        end_date=serializers.DateField(),
    ),
    investment=_money(),
    other_income=_money(),
    tax_paid_elsewhere=_money(),
    note=serializers.CharField(),
    declared=serializers.BooleanField(),
)
_DeclarationWrite = _shape(
    "PayrollTaxDeclarationWrite",
    investment=serializers.CharField(required=False, allow_null=True),
    other_income=serializers.CharField(required=False, allow_null=True),
    tax_paid_elsewhere=serializers.CharField(required=False, allow_null=True),
    note=serializers.CharField(required=False, allow_blank=True),
)
_PfLedger = _shape(
    "PayrollPfLedger",
    enabled=serializers.BooleanField(),
    employee_total=_money(),
    company_total=_money(),
    balance=_money(),
    vested_percent=_money(),
    vested_company=_money(),
    payable_now=_money(),
    entries=_List,
)
_Gratuity = _shape(
    "PayrollGratuity",
    enabled=serializers.BooleanField(),
    service_months=serializers.IntegerField(allow_null=True),
    service_years=serializers.IntegerField(allow_null=True),
    entitled=serializers.BooleanField(),
    amount=_money(),
    basic=_money(allow_null=True),
    months_per_year=_money(),
    min_years=serializers.IntegerField(),
    eligible_on=serializers.DateField(allow_null=True),
    absence_days=serializers.IntegerField(),
)
_GratuityRow = _shape("PayrollGratuityRow", employee=_Obj, gratuity=_Gratuity)
_Calculate = _shape(
    "PayrollRunCalculate",
    bonus_type_ids=serializers.ListField(child=serializers.UUIDField(), required=False),
)
_Report = _shape("PayrollReport", report=serializers.CharField(), rows=_List)


# --- helpers ------------------------------------------------------------------------------------


def _any_scope(request: Request, *codes: str) -> ScopeSet:
    """The widest scope the caller holds among ``codes`` (403 when they hold none)."""
    best: ScopeSet | None = None
    for code in codes:
        found = scope(request, code)
        if found.empty:
            continue
        if found.all:
            return found
        best = best or found
    if best is None:
        raise PermissionDenied()
    return best


def _require_all(request: Request, code: str) -> None:
    if not scope(request, code).all:
        raise PermissionDenied()


def _employee_summary(e: Any) -> dict[str, Any]:
    return {
        "id": e.pk,
        "employee_code": e.employee_code,
        "full_name": e.full_name,
        "job_title": e.job_title,
        "department": {"id": e.department.pk, "name": e.department.name} if e.department else None,
        "branch": {"id": e.branch.pk, "name": e.branch.name} if e.branch else None,
    }


def _line_employee(line: Any) -> dict[str, Any]:
    """Who the person was in the run's month (copied onto the line), not who they are today.

    A line stored before the month's placement was kept (nothing copied: no code and no name) falls
    back to the person's current details."""
    if not line.employee_code and not line.employee_name:
        return _employee_summary(line.employee)
    return {
        "id": line.employee_id,
        "employee_code": line.employee_code,
        "full_name": line.employee_name,
        "job_title": line.job_title,
        "department": (
            {"id": line.department_id, "name": line.department_name} if line.department_id else None
        ),
        "branch": {"id": line.branch_id, "name": line.branch_name} if line.branch_id else None,
    }


def _employee_in_scope(scope_set: ScopeSet, employee_id: Any) -> Any:
    employee = find_employee(employee_id, include_inactive=True) if employee_id else None
    in_scope_or_404(
        employee is not None and scope_set.contains_employee(employee), "Employee not found."
    )
    return employee


def _month_param(found: Mapping[str, str], name: str = "month") -> tuple[int, int] | None:
    raw = found.get(name)
    if not raw:
        return None
    try:
        year_text, month_text = raw.split("-")
        year, month = int(year_text), int(month_text)
        dt.date(year, month, 1)
    except ValueError:
        raise InvalidFilter(
            details=[{"field": name, "code": "INVALID", "message": "Use the form YYYY-MM."}]
        ) from None
    if not 2000 <= year <= 2100:
        raise InvalidFilter(
            details=[{"field": name, "code": "INVALID", "message": "Use a year from 2000 to 2100."}]
        )
    return year, month


def _batch_or_404(batch_id: Any) -> ImportBatch:
    found = importing.get_batch(batch_id)
    if found is None:
        raise NotFound("Import not found.")
    return found


def _run_or_404(run_id: Any) -> PayrollRun:
    run = runs.get_run(run_id)
    if run is None:
        raise NotFound("Payroll run not found.")
    return run


def _fresh_run(run_id: Any) -> PayrollRun:
    return _run_or_404(run_id)


# --- bodies -------------------------------------------------------------------------------------


def overtime_rule_body(r: OvertimePositionRule) -> dict[str, Any]:
    return {
        "id": r.pk,
        "job_title": r.job_title,
        "rate": r.rate,
        "multiplier": r.multiplier,
        "is_active": r.is_active,
    }


def settings_body(s: PayrollSettings) -> dict[str, Any]:
    return {
        "overtime_method": s.overtime_method,
        "overtime_hours_per_month": s.overtime_hours_per_month,
        "overtime_multiplier": s.overtime_multiplier,
        "overtime_rate": s.overtime_rate,
        "positions": [overtime_rule_body(r) for r in overtime.rules()],
    }


def statutory_body(s: PayrollSettings) -> dict[str, Any]:
    return {
        "tax_enabled": s.tax_enabled,
        "pf": {
            "enabled": s.pf_enabled,
            "employee": {"mode": s.pf_employee_mode, "value": s.pf_employee_value},
            "company": {"mode": s.pf_company_mode, "value": s.pf_company_value},
            "eligible_months": s.pf_eligible_months,
            "vesting": s.pf_vesting or [],
        },
        "gratuity": {
            "enabled": s.gratuity_enabled,
            "months_per_year": s.gratuity_months_per_year,
            "min_years": s.gratuity_min_years,
        },
    }


def tax_year_body(y: TaxYear, names: Mapping[str, str] | None = None) -> dict[str, Any]:
    if names is None:
        names = {
            str(c.pk): c.name
            for c in SalaryComponent.objects.filter(
                pk__in=[e["component_id"] for e in y.exemptions]
            )
        }
    return {
        "id": y.pk,
        "label": y.label,
        "start_date": y.start_date,
        "end_date": y.end_date,
        "is_active": y.is_active,
        "slabs": y.slabs,
        "minimum_tax": y.minimum_tax,
        "rebate_percent": y.rebate_percent,
        "rebate_cap_percent": y.rebate_cap_percent,
        "rebate_cap_amount": y.rebate_cap_amount,
        "exemptions": [
            {**e, "component_name": names.get(e["component_id"], "")} for e in y.exemptions
        ],
    }


def bonus_type_body(b: BonusType) -> dict[str, Any]:
    return {
        "id": b.pk,
        "name": b.name,
        "calculation": b.calculation,
        "value": b.value,
        "eligible_after_months": b.eligible_after_months,
        "pro_rata": b.pro_rata,
        "taxable": b.taxable,
        "is_active": b.is_active,
    }


def declaration_body(y: TaxYear, d: TaxDeclaration | None) -> dict[str, Any]:
    zero = Decimal("0.00")
    return {
        "tax_year": {
            "id": y.pk,
            "label": y.label,
            "start_date": y.start_date,
            "end_date": y.end_date,
        },
        "investment": d.investment if d else zero,
        "other_income": d.other_income if d else zero,
        "tax_paid_elsewhere": d.tax_paid_elsewhere if d else zero,
        "note": d.note if d else "",
        "declared": d is not None,
    }


def component_body(c: SalaryComponent) -> dict[str, Any]:
    return {
        "id": c.pk,
        "code": c.code,
        "name": c.name,
        "kind": c.kind,
        "calculation": c.calculation,
        "default_amount": c.default_amount,
        "default_percent": c.default_percent,
        "taxable": c.taxable,
        "is_active": c.is_active,
        "order": c.order,
    }


def structure_body(s: SalaryStructure) -> dict[str, Any]:
    return {
        "id": s.pk,
        "name": s.name,
        "description": s.description,
        "is_active": s.is_active,
        "lines": [
            {
                "component": {
                    "id": line.component.pk,
                    "code": line.component.code,
                    "name": line.component.name,
                    "kind": line.component.kind,
                    "calculation": line.component.calculation,
                },
                "amount": line.amount,
                "percent": line.percent,
            }
            for line in sorted(s.lines.all(), key=lambda x: (x.component.order, x.component.code))
        ],
    }


def salary_body(s: EmployeeSalary) -> dict[str, Any]:
    return {
        "id": s.pk,
        "employee_id": s.employee_id,
        "structure": {"id": s.structure_id, "name": s.structure.name},
        "basic": s.basic,
        "effective_from": s.effective_from,
        "effective_to": s.effective_to,
        "overrides": [
            {
                "component": {
                    "id": o.component.pk,
                    "code": o.component.code,
                    "name": o.component.name,
                },
                "amount": o.amount,
                "percent": o.percent,
            }
            for o in s.overrides.all()
        ],
    }


def _item_body(i: Any) -> dict[str, Any]:
    return {"code": i.code, "name": i.name, "kind": i.kind, "amount": i.amount, "basis": i.basis}


def _info_body(line: RunLine) -> list[dict[str, Any]]:
    """Lines that are shown on a payslip but neither paid nor deducted (the company's fund part)."""
    return [
        {
            "code": i["code"],
            "name": i["name"],
            "amount": Decimal(i["amount"]),
            "basis": i["basis"],
        }
        for i in (line.statutory or {}).get("info", [])
    ]


def _days_body(line: RunLine) -> dict[str, Any]:
    return {
        "calendar": line.calendar_days,
        "employed": line.employed_days,
        "working": line.working_days,
        "payable": line.days_payable,
        "unpaid": line.unpaid_days,
        "absent": line.absent_days,
    }


def line_body(line: RunLine) -> dict[str, Any]:
    return {
        "id": line.pk,
        "employee": _line_employee(line),
        "gross": line.gross,
        "deductions": line.deductions,
        "net": line.net,
        "days": _days_body(line),
        "overtime_hours": line.overtime_hours,
        "inputs": line.inputs,
        "warnings": line.warnings,
        "items": [_item_body(i) for i in line.items.all()],
        "info": _info_body(line),
    }


def _scoped_skipped(snapshot: Mapping[str, Any], scope_set: ScopeSet | None) -> list[Any]:
    """People left out of the run for want of a salary, limited to those the caller's scope reaches
    (a scoped viewer must not learn the codes of people outside it)."""
    skipped = list(snapshot.get("skipped", []))
    if not skipped or scope_set is None or scope_set.all:
        return skipped
    reachable = {
        str(pk)
        for pk in people_employees(include_inactive=True)
        .filter(pk__in=[item["employee_id"] for item in skipped])
        .filter(scope_set.employee_q())
        .values_list("pk", flat=True)
    }
    return [item for item in skipped if item["employee_id"] in reachable]


def run_extras(run_ids: list[Any], scope_set: ScopeSet | None) -> dict[str, dict[Any, Any]]:
    """Totals (for a scoped caller) and payslip counts of many runs in three grouped queries."""
    lines = RunLine.objects.filter(run_id__in=run_ids)
    scoped = (
        lines
        if scope_set is None or scope_set.all
        else lines.filter(scope_set.employee_q("employee__"))
    )
    totals = {
        row["run_id"]: row
        for row in scoped.values("run_id").annotate(
            employees=Count("pk"),
            gross=Sum("gross"),
            deductions=Sum("deductions"),
            net=Sum("net"),
        )
    }
    counts = {row["run_id"]: row["n"] for row in lines.values("run_id").annotate(n=Count("pk"))}
    published = {
        row["run_line__run_id"]: row["n"]
        for row in Payslip.objects.filter(run_line__run_id__in=run_ids, published_at__isnull=False)
        .values("run_line__run_id")
        .annotate(n=Count("pk"))
    }
    publish = {
        run_id: {
            "total": counts.get(run_id, 0),
            "published": published.get(run_id, 0),
            "pending": counts.get(run_id, 0) - published.get(run_id, 0),
        }
        for run_id in run_ids
    }
    return {"totals": totals, "publish": publish}


def run_body(
    run: PayrollRun,
    scope_set: ScopeSet | None = None,
    *,
    extras: Mapping[str, Mapping[Any, Any]] | None = None,
    snapshot: Mapping[str, Any] | None = None,
    viewer_id: Any = None,
) -> dict[str, Any]:
    """The run with totals over the people ``scope_set`` reaches (everyone when ``None``/all).
    ``extras`` (from ``run_extras``) saves the per-run queries when listing many runs.
    ``snapshot`` is the few snapshot keys a list read (the row itself is deferred)."""
    zero = Decimal("0.00")
    if scope_set is None or scope_set.all:
        totals = {
            "gross": run.total_gross,
            "deductions": run.total_deductions,
            "net": run.total_net,
            "employees": run.employee_count,
        }
    else:
        if extras is not None:
            t: Mapping[str, Any] = extras["totals"].get(run.pk, {})
        else:
            t = reports._totals(
                RunLine.objects.filter(run=run).filter(scope_set.employee_q("employee__"))
            )
        totals = {
            "gross": t.get("gross") or zero,
            "deductions": t.get("deductions") or zero,
            "net": t.get("net") or zero,
            "employees": t.get("employees") or 0,
        }
    snapshot = snapshot if snapshot is not None else (run.snapshot or {})
    final = run.status == PayrollRun.Status.FINALIZED
    open_run = run.status in (PayrollRun.Status.DRAFT, PayrollRun.Status.CALCULATED)
    return {
        "id": run.pk,
        "month": run.period.label,
        "status": run.status,
        "stale": run.stale,
        "currency": run.currency,
        "employee_count": totals["employees"],
        "totals": {k: totals[k] for k in ("gross", "deductions", "net")},
        "calculated_at": run.calculated_at,
        "finalized_at": run.finalized_at,
        "calculation_error": run.calculation_error,
        "warnings": snapshot.get("warnings", []),
        "skipped": _scoped_skipped(snapshot, scope_set),
        "modules_used": snapshot.get("modules_used", []),
        "payslips": (
            (extras["publish"][run.pk] if extras is not None else payslips.publish_status(run))
            if final
            else {"total": 0, "published": 0, "pending": 0}
        ),
        "bonus_type_ids": [str(b) for b in run.bonus_type_ids or []],
        "can": {
            "calculate": open_run,
            # the person who calculated a run cannot finalize it (SAME_PERSON, ``runs.finalize``)
            "finalize": run.status == PayrollRun.Status.CALCULATED
            and not run.stale
            and not (viewer_id is not None and run.calculated_by_id == viewer_id),
            "publish": final,
            "discard": open_run,
        },
    }


def adjustment_body(a: RunAdjustment) -> dict[str, Any]:
    return {
        "id": a.pk,
        "employee": _employee_summary(a.employee),
        "kind": a.kind,
        "component_id": a.component_id,
        "label": a.label,
        "amount": a.amount,
        "note": a.note,
        "corrects_run_id": a.corrects_run_id,
        "created_at": a.created_at,
    }


def template_body(t: ImportTemplate) -> dict[str, Any]:
    return {
        "id": t.pk,
        "name": t.name,
        "kind": t.kind,
        "column_mapping": t.column_mapping,
        "has_header": t.has_header,
        "sheet_name": t.sheet_name,
    }


def batch_body(b: ImportBatch, *, detail: bool = True) -> dict[str, Any]:
    return {
        "id": b.pk,
        "kind": b.kind,
        "month": b.period.label if b.period else "",
        "status": b.status,
        "file_name": b.original_name,
        "file_type": b.file_type,
        "sheet_name": b.sheet_name,
        "has_header": b.has_header,
        "mapping": b.mapping,
        "columns": b.columns,
        "template": {"id": b.template_id, "name": b.template.name} if b.template else None,
        "total_rows": b.total_rows,
        "valid_rows": b.valid_rows,
        "error_rows": b.error_rows,
        "imported_rows": b.imported_rows,
        "errors": b.errors if detail else [],
        "preview": b.preview if detail else [],
        "fields": importing.target_fields(b.kind),
        "uploaded_at": b.created_at,
        "committed_at": b.committed_at,
    }


def payslip_body(p: Payslip, *, detail: bool = True) -> dict[str, Any]:
    line = p.run_line
    run = line.run
    return {
        "id": p.pk,
        "month": run.period.label,
        "currency": run.currency,
        "employee": _line_employee(line),
        "gross": line.gross,
        "deductions": line.deductions,
        "net": line.net,
        "published_at": p.published_at,
        "file_id": p.file_id,
        "days": _days_body(line),
        "items": [_item_body(i) for i in line.items.all()] if detail else [],
        "info": _info_body(line) if detail else [],
    }


# --- base views ---------------------------------------------------------------------------------


class _Structures(DeclaredAPIView):
    module = "payroll"
    feature = "payroll.structures"


class _Runs(DeclaredAPIView):
    module = "payroll"
    feature = "payroll.runs"


class _Payslips(DeclaredAPIView):
    module = "payroll"
    feature = "payroll.payslips"


class _Imports(DeclaredAPIView):
    module = "payroll"
    feature = "payroll.imports"


class _Reports(DeclaredAPIView):
    module = "payroll"
    feature = "payroll.reports"


# --- components and structures ------------------------------------------------------------------


class ComponentListView(_Structures):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(COMPONENT_MANAGE)}

    @extend_schema(
        operation_id="payrollComponentsList",
        summary="Salary components",
        parameters=params(("include_inactive", bool, "Include inactive components")),
        responses={200: _Component.__class__(many=True), 403: error_response("PERMISSION_DENIED")},
    )
    def get(self, request: Request) -> Response:
        _any_scope(request, COMPONENT_MANAGE, STRUCTURE_MANAGE, SALARY_MANAGE, RUN_PROCESS)
        found = query(request, {"include_inactive"})
        rows = config.components(include_inactive=bool_param(found, "include_inactive"))
        return Response(plain([component_body(c) for c in rows]))

    @extend_schema(
        operation_id="payrollComponentsCreate",
        summary="Create a salary component",
        request=_ComponentWrite,
        responses={
            201: _Component,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        created = config.create_component(body(request), actor=actor(request))
        return Response(plain(component_body(created)), status=201)


class ComponentDetailView(_Structures):
    access = {
        "GET": AUTHENTICATED,
        "PATCH": RequiresPermission(COMPONENT_MANAGE),
        "DELETE": RequiresPermission(COMPONENT_MANAGE),
    }

    @extend_schema(
        operation_id="payrollComponentsGet",
        summary="A salary component",
        responses={200: _Component, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, component_id: str) -> Response:
        _any_scope(request, COMPONENT_MANAGE, STRUCTURE_MANAGE, SALARY_MANAGE, RUN_PROCESS)
        found = config.get_component(component_id)
        if found is None:
            raise NotFound("Component not found.")
        return Response(plain(component_body(found)))

    @extend_schema(
        operation_id="payrollComponentsUpdate",
        summary="Update a salary component",
        request=_ComponentWrite,
        responses={
            200: _Component,
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, component_id: str) -> Response:
        updated = config.update_component(component_id, body(request), actor=actor(request))
        return Response(plain(component_body(updated)))

    @extend_schema(
        operation_id="payrollComponentsDelete",
        summary="Delete an unused salary component",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("DEPENDENCY_VIOLATION"),
        },
    )
    def delete(self, request: Request, component_id: str) -> Response:
        config.delete_component(component_id, actor=actor(request))
        return Response(status=204)


class PayrollSettingsView(_Structures):
    """Company-wide payroll settings: how overtime is paid and the rules per job title."""

    access = {"GET": AUTHENTICATED, "PUT": RequiresPermission(COMPONENT_MANAGE)}

    @extend_schema(
        operation_id="payrollSettingsGet",
        summary="Payroll settings (how overtime is paid)",
        responses={200: _PayrollSettings, 403: error_response("PERMISSION_DENIED")},
    )
    def get(self, request: Request) -> Response:
        _any_scope(request, COMPONENT_MANAGE, STRUCTURE_MANAGE, SALARY_MANAGE, RUN_PROCESS)
        return Response(plain(settings_body(overtime.get_settings())))

    @extend_schema(
        operation_id="payrollSettingsUpdate",
        summary="Change how overtime is paid",
        request=_PayrollSettingsWrite,
        responses={200: _PayrollSettings, 400: error_response("VALIDATION_ERROR")},
    )
    def put(self, request: Request) -> Response:
        updated = overtime.update_settings(body(request), actor=actor(request))
        return Response(plain(settings_body(updated)))


class OvertimeRuleListView(_Structures):
    access = {"POST": RequiresPermission(COMPONENT_MANAGE)}

    @extend_schema(
        operation_id="payrollOvertimeRulesCreate",
        summary="Add an overtime rule for a job title",
        request=_OvertimeRuleWrite,
        responses={
            201: _OvertimeRule,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        created = overtime.create_rule(body(request), actor=actor(request))
        return Response(plain(overtime_rule_body(created)), status=201)


class OvertimeRuleDetailView(_Structures):
    access = {
        "PATCH": RequiresPermission(COMPONENT_MANAGE),
        "DELETE": RequiresPermission(COMPONENT_MANAGE),
    }

    @extend_schema(
        operation_id="payrollOvertimeRulesUpdate",
        summary="Change an overtime rule",
        request=_OvertimeRuleWrite,
        responses={
            200: _OvertimeRule,
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, rule_id: str) -> Response:
        updated = overtime.update_rule(rule_id, body(request), actor=actor(request))
        return Response(plain(overtime_rule_body(updated)))

    @extend_schema(
        operation_id="payrollOvertimeRulesDelete",
        summary="Remove an overtime rule",
        responses={204: None, 404: error_response("NOT_FOUND")},
    )
    def delete(self, request: Request, rule_id: str) -> Response:
        overtime.delete_rule(rule_id, actor=actor(request))
        return Response(status=204)


# --- statutory settings: income tax, provident fund, gratuity, bonuses --------------------------


class StatutorySettingsView(_Structures):
    """Income tax switch, provident fund and gratuity settings (all "to confirm" defaults)."""

    access = {"GET": AUTHENTICATED, "PUT": RequiresPermission(COMPONENT_MANAGE)}

    @extend_schema(
        operation_id="payrollStatutoryGet",
        summary="Income tax switch, provident fund and gratuity settings",
        responses={200: _Statutory, 403: error_response("PERMISSION_DENIED")},
    )
    def get(self, request: Request) -> Response:
        _any_scope(request, COMPONENT_MANAGE, STRUCTURE_MANAGE, SALARY_MANAGE, RUN_PROCESS)
        return Response(plain(statutory_body(overtime.get_settings())))

    @extend_schema(
        operation_id="payrollStatutoryUpdate",
        summary="Change the income tax switch, provident fund or gratuity settings",
        request=_StatutoryWrite,
        responses={200: _Statutory, 400: error_response("VALIDATION_ERROR")},
    )
    def put(self, request: Request) -> Response:
        updated = statutory_config.update_statutory(body(request), actor=actor(request))
        return Response(plain(statutory_body(updated)))


class AttendanceEffectsView(_Structures):
    """What lateness, half days and unapproved absence cost in pay (all off by default)."""

    access = {"GET": AUTHENTICATED, "PUT": RequiresPermission(COMPONENT_MANAGE)}

    @extend_schema(
        operation_id="payrollAttendanceEffectsGet",
        summary="Attendance effects on pay",
        responses={200: _AttendanceEffects, 403: error_response("PERMISSION_DENIED")},
    )
    def get(self, request: Request) -> Response:
        _any_scope(request, COMPONENT_MANAGE, STRUCTURE_MANAGE, SALARY_MANAGE, RUN_PROCESS)
        return Response(plain(attendance_pay.body(attendance_pay.get_settings())))

    @extend_schema(
        operation_id="payrollAttendanceEffectsUpdate",
        summary="Change the attendance effects on pay",
        request=_AttendanceEffectsWrite,
        responses={200: _AttendanceEffects, 400: error_response("VALIDATION_ERROR")},
    )
    def put(self, request: Request) -> Response:
        updated = attendance_pay.update(body(request), actor=actor(request))
        return Response(plain(attendance_pay.body(updated)))


class TaxYearListView(_Structures):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(COMPONENT_MANAGE)}

    @extend_schema(
        operation_id="payrollTaxYearsList",
        summary="Income tax years, newest first",
        responses={200: _TaxYear.__class__(many=True), 403: error_response("PERMISSION_DENIED")},
    )
    def get(self, request: Request) -> Response:
        _any_scope(request, COMPONENT_MANAGE, STRUCTURE_MANAGE, SALARY_MANAGE, RUN_PROCESS)
        rows = list(statutory_config.tax_years())
        names = {str(c.pk): c.name for c in SalaryComponent.objects.all()}
        return Response(plain([tax_year_body(y, names) for y in rows]))

    @extend_schema(
        operation_id="payrollTaxYearsCreate",
        summary="Add a tax year with its slabs",
        request=_TaxYearWrite,
        responses={
            201: _TaxYear,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        created = statutory_config.create_tax_year(body(request), actor=actor(request))
        return Response(plain(tax_year_body(created)), status=201)


class TaxYearDetailView(_Structures):
    access = {
        "GET": AUTHENTICATED,
        "PATCH": RequiresPermission(COMPONENT_MANAGE),
        "DELETE": RequiresPermission(COMPONENT_MANAGE),
    }

    @extend_schema(
        operation_id="payrollTaxYearsGet",
        summary="A tax year",
        responses={200: _TaxYear, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, year_id: str) -> Response:
        _any_scope(request, COMPONENT_MANAGE, STRUCTURE_MANAGE, SALARY_MANAGE, RUN_PROCESS)
        found = statutory_config.get_tax_year(year_id)
        if found is None:
            raise NotFound("Tax year not found.")
        return Response(plain(tax_year_body(found)))

    @extend_schema(
        operation_id="payrollTaxYearsUpdate",
        summary="Change a tax year",
        request=_TaxYearWrite,
        responses={
            200: _TaxYear,
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, year_id: str) -> Response:
        updated = statutory_config.update_tax_year(year_id, body(request), actor=actor(request))
        return Response(plain(tax_year_body(updated)))

    @extend_schema(
        operation_id="payrollTaxYearsDelete",
        summary="Delete a tax year nobody has declared for",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("DEPENDENCY_VIOLATION"),
        },
    )
    def delete(self, request: Request, year_id: str) -> Response:
        statutory_config.delete_tax_year(year_id, actor=actor(request))
        return Response(status=204)


class BonusTypeListView(_Structures):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(COMPONENT_MANAGE)}

    @extend_schema(
        operation_id="payrollBonusTypesList",
        summary="Bonus types",
        parameters=params(("include_inactive", bool, "Include inactive bonus types")),
        responses={200: _BonusType.__class__(many=True), 403: error_response("PERMISSION_DENIED")},
    )
    def get(self, request: Request) -> Response:
        _any_scope(request, COMPONENT_MANAGE, STRUCTURE_MANAGE, SALARY_MANAGE, RUN_PROCESS)
        found = query(request, {"include_inactive"})
        rows = statutory_config.bonus_types(active_only=not bool_param(found, "include_inactive"))
        return Response(plain([bonus_type_body(b) for b in rows]))

    @extend_schema(
        operation_id="payrollBonusTypesCreate",
        summary="Add a bonus type",
        request=_BonusTypeWrite,
        responses={
            201: _BonusType,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        created = statutory_config.create_bonus_type(body(request), actor=actor(request))
        return Response(plain(bonus_type_body(created)), status=201)


class BonusTypeDetailView(_Structures):
    access = {
        "PATCH": RequiresPermission(COMPONENT_MANAGE),
        "DELETE": RequiresPermission(COMPONENT_MANAGE),
    }

    @extend_schema(
        operation_id="payrollBonusTypesUpdate",
        summary="Change a bonus type",
        request=_BonusTypeWrite,
        responses={
            200: _BonusType,
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, bonus_id: str) -> Response:
        updated = statutory_config.update_bonus_type(bonus_id, body(request), actor=actor(request))
        return Response(plain(bonus_type_body(updated)))

    @extend_schema(
        operation_id="payrollBonusTypesDelete",
        summary="Delete a bonus type no run uses",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("DEPENDENCY_VIOLATION"),
        },
    )
    def delete(self, request: Request, bonus_id: str) -> Response:
        statutory_config.delete_bonus_type(bonus_id, actor=actor(request))
        return Response(status=204)


class TaxDeclarationListView(_Structures):
    access = RequiresPermission(COMPONENT_MANAGE)

    @extend_schema(
        operation_id="payrollTaxDeclarationsList",
        summary="Tax declarations of an employee, one row per tax year",
        responses={200: _Declaration.__class__(many=True), 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        _employee_in_scope(scope(request, COMPONENT_MANAGE), employee_id)
        made = {d.tax_year_id: d for d in statutory_config.declarations_of(employee_id)}
        return Response(
            plain([declaration_body(y, made.get(y.pk)) for y in statutory_config.tax_years()])
        )


class TaxDeclarationDetailView(_Structures):
    access = RequiresPermission(COMPONENT_MANAGE)

    @extend_schema(
        operation_id="payrollTaxDeclarationsSave",
        summary="Save the tax declaration of an employee for a tax year",
        request=_DeclarationWrite,
        responses={
            200: _Declaration,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
        },
    )
    def put(self, request: Request, employee_id: str, year_id: str) -> Response:
        employee = _employee_in_scope(scope(request, COMPONENT_MANAGE), employee_id)
        saved = statutory_config.save_declaration(
            employee.pk, year_id, body(request), user=request.user, actor=actor(request)
        )
        return Response(plain(declaration_body(saved.tax_year, saved)))


class EmployeePfLedgerView(_Runs):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="payrollEmployeePfLedger",
        summary="Provident fund ledger of an employee (yours, or in your run scope)",
        responses={200: _PfLedger, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        employee = find_employee(employee_id, include_inactive=True)
        own = employee is not None and getattr(request.user, "employee_id", None) == employee.pk
        if employee is None or not (own or scope(request, RUN_VIEW).contains_employee(employee)):
            raise NotFound("Employee not found.")
        return Response(plain(statutory_config.pf_ledger(employee, organization_today())))


class EmployeeGratuityView(_Runs):
    access = RequiresPermission(RUN_VIEW)

    @extend_schema(
        operation_id="payrollEmployeeGratuity",
        summary="Gratuity accrued by an employee today",
        responses={200: _Gratuity, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        employee = _employee_in_scope(scope(request, RUN_VIEW), employee_id)
        today = organization_today()
        basic = statutory_config.current_basics([employee.pk], today).get(employee.pk)
        absences = statutory_config.gratuity_absences([employee.pk]).get(employee.pk, 0)
        return Response(
            plain(statutory_config.gratuity_of(employee, basic, today, absence_days=absences))
        )


class GratuityReportView(_Runs):
    access = RequiresPermission(RUN_VIEW)

    @extend_schema(
        operation_id="payrollGratuityReport",
        summary="Gratuity accrued by each employee in scope",
        parameters=[
            *PAGE_DOC,
            *params(
                ("q", str, "Search name or code"),
                ("department", str, "Department ID (with sub-departments)"),
                ("branch", str, "Branch ID"),
            ),
        ],
        responses={
            200: paged("PayrollGratuityPage", _GratuityRow),
            400: error_response("INVALID_FILTER"),
        },
    )
    def get(self, request: Request) -> Response:
        found = query(request, {*PAGE_PARAMS, "q", "department", "branch"})
        people = (
            people_employees(
                q=found.get("q") or None,
                department_id=uuid_param(found, "department"),
                include_sub_departments=True,
                branch_id=uuid_param(found, "branch"),
            )
            .filter(scope(request, RUN_VIEW).employee_q())
            .order_by("first_name", "last_name", "employee_code")
        )
        today = organization_today()
        basics: dict[Any, Decimal] = {}
        absences: dict[Any, int] = {}

        def prepare(rows: list[Any]) -> None:
            basics.update(statutory_config.current_basics([r.pk for r in rows], today))
            absences.update(statutory_config.gratuity_absences([r.pk for r in rows]))

        def serialize(e: Any) -> Any:
            return plain(
                {
                    "employee": _employee_summary(e),
                    "gratuity": statutory_config.gratuity_of(
                        e, basics.get(e.pk), today, absence_days=absences.get(e.pk, 0)
                    ),
                }
            )

        return page(request, self, people, serialize, prepare=prepare)


class StructureListView(_Structures):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(STRUCTURE_MANAGE)}

    @extend_schema(
        operation_id="payrollStructuresList",
        summary="Salary structures",
        parameters=params(("include_inactive", bool, "Include inactive structures")),
        responses={200: _Structure.__class__(many=True), 403: error_response("PERMISSION_DENIED")},
    )
    def get(self, request: Request) -> Response:
        _any_scope(request, STRUCTURE_MANAGE, SALARY_MANAGE, SALARY_VIEW)
        found = query(request, {"include_inactive"})
        rows = config.structures(include_inactive=bool_param(found, "include_inactive"))
        return Response(plain([structure_body(s) for s in rows]))

    @extend_schema(
        operation_id="payrollStructuresCreate",
        summary="Create a salary structure",
        request=_StructureWrite,
        responses={
            201: _Structure,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        created = config.create_structure(body(request), actor=actor(request))
        return Response(plain(structure_body(_structure(created.pk))), status=201)


def _structure(structure_id: Any) -> SalaryStructure:
    found = config.structures().filter(pk=structure_id).first()
    if found is None:
        raise NotFound("Structure not found.")
    result: SalaryStructure = found
    return result


class StructureDetailView(_Structures):
    access = {
        "GET": AUTHENTICATED,
        "PATCH": RequiresPermission(STRUCTURE_MANAGE),
        "DELETE": RequiresPermission(STRUCTURE_MANAGE),
    }

    @extend_schema(
        operation_id="payrollStructuresGet",
        summary="A salary structure",
        responses={200: _Structure, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, structure_id: str) -> Response:
        _any_scope(request, STRUCTURE_MANAGE, SALARY_MANAGE, SALARY_VIEW)
        if config.get_structure(structure_id) is None:
            raise NotFound("Structure not found.")
        return Response(plain(structure_body(_structure(structure_id))))

    @extend_schema(
        operation_id="payrollStructuresUpdate",
        summary="Update a salary structure (lines are replaced when given)",
        request=_StructureWrite,
        responses={
            200: _Structure,
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, structure_id: str) -> Response:
        updated = config.update_structure(structure_id, body(request), actor=actor(request))
        return Response(plain(structure_body(_structure(updated.pk))))

    @extend_schema(
        operation_id="payrollStructuresDelete",
        summary="Delete an unused salary structure",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("DEPENDENCY_VIOLATION"),
        },
    )
    def delete(self, request: Request, structure_id: str) -> Response:
        config.delete_structure(structure_id, actor=actor(request))
        return Response(status=204)


# --- salaries -----------------------------------------------------------------------------------


class SalaryListView(_Structures):
    access = RequiresPermission(SALARY_VIEW)

    @extend_schema(
        operation_id="payrollSalariesList",
        summary="Current salary of each employee in scope",
        parameters=[
            *PAGE_DOC,
            *params(
                ("q", str, "Search name or code"),
                ("department", str, "Department ID (with sub-departments)"),
                ("branch", str, "Branch ID"),
            ),
        ],
        responses={
            200: paged("PayrollSalaryPage", _SalaryRow),
            400: error_response("INVALID_FILTER"),
        },
    )
    def get(self, request: Request) -> Response:
        found = query(request, {*PAGE_PARAMS, "q", "department", "branch"})
        people = (
            people_employees(
                q=found.get("q") or None,
                department_id=uuid_param(found, "department"),
                include_sub_departments=True,
                branch_id=uuid_param(found, "branch"),
            )
            .filter(scope(request, SALARY_VIEW).employee_q())
            .order_by("first_name", "last_name", "employee_code")
        )
        current: dict[Any, EmployeeSalary] = {}

        def prepare(rows: list[Any]) -> None:
            for salary in (
                EmployeeSalary.objects.filter(
                    employee_id__in=[r.pk for r in rows], effective_to__isnull=True
                )
                .select_related("structure")
                .prefetch_related("overrides__component")
            ):
                current[salary.employee_id] = salary

        def serialize(e: Any) -> Any:
            salary = current.get(e.pk)
            return plain(
                {
                    "employee": _employee_summary(e),
                    "salary": salary_body(salary) if salary else None,
                }
            )

        _audit_read(request, "salary.view", "payroll.salary", "list", filters=sorted(found))
        return page(request, self, people, serialize, prepare=prepare)


class EmployeeSalaryView(_Structures):
    access = {"GET": RequiresPermission(SALARY_VIEW), "POST": RequiresPermission(SALARY_MANAGE)}

    @extend_schema(
        operation_id="payrollEmployeeSalaryHistory",
        summary="Salary history of an employee",
        responses={200: _Salary.__class__(many=True), 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        _employee_in_scope(scope(request, SALARY_VIEW), employee_id)
        _audit_read(request, "salary.view", "payroll.salary", employee_id)
        return Response(plain([salary_body(s) for s in config.salary_history(employee_id)]))

    @extend_schema(
        operation_id="payrollEmployeeSalaryAssign",
        summary="Ask for a salary from a date; a second person approves it before it counts",
        request=_SalaryWrite,
        responses={
            202: _SalaryChange,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("OWN_SALARY"),
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request, employee_id: str) -> Response:
        employee = _employee_in_scope(scope(request, SALARY_MANAGE), employee_id)
        change = salary_changes.request_change(
            employee.pk, body(request), user=request.user, actor=actor(request)
        )
        return Response(
            plain(_change_body(_reload(change), request, scope(request, SALARY_APPROVE))),
            status=202,
        )


def _account(user_id: Any, user: Any) -> dict[str, Any]:
    return {"id": user_id, "name": (user.display_name or user.email) if user else ""}


def _reload(change: SalaryChange) -> SalaryChange:
    fresh = salary_changes.get_change(change.pk)
    if fresh is None:
        raise NotFound("Salary change not found.")
    return fresh


def _change_body(c: SalaryChange, request: Request, approve_scope: ScopeSet) -> dict[str, Any]:
    """The salary change as one reader may see it. The amounts (the salary in force, the proposed
    basic, structure and overrides) go only to a holder of ``payroll.salary.view`` or ``approve``
    over this person; the person who asked for it, with neither right, sees the status (F2)."""
    reveal = salary_changes.may_see_salary(request.user, c.employee)
    names = {
        str(k): (n, code)
        for k, n, code in SalaryComponent.objects.filter(
            pk__in=[o["component_id"] for o in c.proposed.get("overrides", [])]
        ).values_list("pk", "name", "code")
    }
    structure = SalaryStructure.objects.filter(pk=c.proposed.get("structure_id")).first()
    pending = c.status == SalaryChange.Status.PENDING
    own = config.is_own(request.user, c.employee_id)
    user_id = request.user.pk
    return {
        "id": c.pk,
        "employee": _employee_summary(c.employee),
        "status": c.status,
        "effective_from": c.effective_from,
        "reason": c.reason,
        "requested_by": _account(c.requested_by_id, c.requested_by),
        "requested_at": c.created_at,
        "decided_by": _account(c.decided_by_id, c.decided_by) if c.decided_by_id else None,
        "decided_at": c.decided_at,
        "decision_note": c.decision_note,
        "amounts_visible": reveal,
        "current": c.current if reveal else {},
        "proposed": {
            "structure": None,
            "basic": "",
            "effective_from": c.effective_from.isoformat(),
            "overrides": [],
        }
        if not reveal
        else {
            "structure": {"id": c.proposed.get("structure_id"), "name": structure.name}
            if structure
            else None,
            "basic": c.proposed.get("basic"),
            "effective_from": c.proposed.get("effective_from"),
            "overrides": [
                {
                    "component": {
                        "id": o["component_id"],
                        "name": names.get(o["component_id"], ("", ""))[0],
                        "code": names.get(o["component_id"], ("", ""))[1],
                    },
                    "amount": o.get("amount"),
                    "percent": o.get("percent"),
                }
                for o in c.proposed.get("overrides", [])
            ],
        },
        "can": {
            "approve": pending
            and not own
            and c.requested_by_id != user_id
            and approve_scope.contains_employee(c.employee),
            "reject": pending
            and not own
            and c.requested_by_id != user_id
            and approve_scope.contains_employee(c.employee),
            "cancel": pending and c.requested_by_id == user_id,
        },
    }


class SalaryChangeListView(_Structures):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="payrollSalaryChangesList",
        summary="Salary changes you asked for, or may approve or see",
        parameters=[
            *PAGE_DOC,
            *params(
                ("status", str, "pending (default), approved, rejected, cancelled or all"),
                ("employee", str, "Employee ID"),
                ("mine", bool, "Only the changes you asked for"),
            ),
        ],
        responses={200: paged("PayrollSalaryChangePage", _SalaryChange)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {*PAGE_PARAMS, "status", "employee", "mine"})
        status = choice_param(
            found, "status", ["pending", "approved", "rejected", "cancelled", "all"], "pending"
        )
        approve_scope = scope(request, SALARY_APPROVE)
        view_scope = scope(request, SALARY_VIEW)
        visible = Q(requested_by=request.user)
        if not bool_param(found, "mine"):
            for held in (approve_scope, view_scope):
                if held.all:
                    visible |= Q(pk__isnull=False)
                elif not held.empty:
                    visible |= held.employee_q("employee__")
        queryset = salary_changes.changes_queryset().filter(visible)
        if status != "all":
            queryset = queryset.filter(status=status)
        employee = uuid_param(found, "employee")
        if employee is not None:
            queryset = queryset.filter(employee_id=employee)
        return page(
            request,
            self,
            queryset.order_by("-created_at", "id"),
            lambda c: plain(_change_body(c, request, approve_scope)),
        )


class SalaryChangeDecisionView(_Structures):
    """Shared plumbing: the change is looked up inside the caller's approval scope (404 outside)."""

    def _change(self, request: Request, change_id: str) -> SalaryChange:
        found = salary_changes.get_change(change_id)
        if found is None:
            raise NotFound("Salary change not found.")
        in_scope_or_404(
            scope(request, SALARY_APPROVE).contains_employee(found.employee),
            "Salary change not found.",
        )
        return found

    def _respond(self, request: Request, change: SalaryChange) -> Response:
        return Response(
            plain(_change_body(_reload(change), request, scope(request, SALARY_APPROVE)))
        )


class SalaryChangeApproveView(SalaryChangeDecisionView):
    access = RequiresPermission(SALARY_APPROVE)

    @extend_schema(
        operation_id="payrollSalaryChangesApprove",
        summary="Approve a salary change (applies it)",
        request=_SalaryDecision,
        responses={
            200: _SalaryChange,
            403: error_response("OWN_SALARY"),
            404: error_response("NOT_FOUND"),
            409: error_response("SAME_PERSON or STATE_INVALID"),
        },
    )
    def post(self, request: Request, change_id: str) -> Response:
        found = self._change(request, change_id)
        data = body(request)
        config.unknown_fields(data, {"note"})
        change = salary_changes.approve(
            found.pk, user=request.user, note=data.get("note") or "", actor=actor(request)
        )
        return self._respond(request, change)


class SalaryChangeRejectView(SalaryChangeDecisionView):
    access = RequiresPermission(SALARY_APPROVE)

    @extend_schema(
        operation_id="payrollSalaryChangesReject",
        summary="Reject a salary change (a note is required)",
        request=_SalaryDecision,
        responses={
            200: _SalaryChange,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("SAME_PERSON or STATE_INVALID"),
        },
    )
    def post(self, request: Request, change_id: str) -> Response:
        found = self._change(request, change_id)
        data = body(request)
        config.unknown_fields(data, {"note"})
        change = salary_changes.reject(
            found.pk, user=request.user, note=data.get("note") or "", actor=actor(request)
        )
        return self._respond(request, change)


class SalaryChangeCancelView(SalaryChangeDecisionView):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="payrollSalaryChangesCancel",
        summary="Withdraw a salary change you asked for",
        request=None,
        responses={
            200: _SalaryChange,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, change_id: str) -> Response:
        change = salary_changes.cancel(change_id, user=request.user, actor=actor(request))
        return self._respond(request, change)


# --- runs ---------------------------------------------------------------------------------------


class RunListView(_Runs):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(RUN_PROCESS)}

    @extend_schema(
        operation_id="payrollRunsList",
        summary="Payroll runs, newest month first",
        parameters=PAGE_DOC,
        responses={200: paged("PayrollRunPage", _Run), 403: error_response("PERMISSION_DENIED")},
    )
    def get(self, request: Request) -> Response:
        query(request, PAGE_PARAMS)
        scope_set = _any_scope(request, RUN_VIEW, RUN_PROCESS, RUN_FINALIZE)
        # The snapshot of a run holds every line it used and can be megabytes; the list needs
        # three small keys of it, so only those are read from the database.
        queryset = (
            PayrollRun.objects.select_related("period")
            .defer("snapshot")
            .annotate(
                snap_warnings=KeyTransform("warnings", "snapshot"),
                snap_skipped=KeyTransform("skipped", "snapshot"),
                snap_modules=KeyTransform("modules_used", "snapshot"),
            )
            .order_by("-period__year", "-period__month")
        )
        extras: dict[str, Any] = {}

        def prepare(rows: list[Any]) -> None:
            extras.update(run_extras([r.pk for r in rows], scope_set))

        return page(
            request,
            self,
            queryset,
            lambda r: plain(
                run_body(
                    r,
                    scope_set,
                    viewer_id=request.user.pk,
                    extras=extras,
                    snapshot={
                        "warnings": r.snap_warnings or [],
                        "skipped": r.snap_skipped or [],
                        "modules_used": r.snap_modules or [],
                    },
                )
            ),
            prepare=prepare,
        )

    @extend_schema(
        operation_id="payrollRunsCreate",
        summary="Start the payroll run of a month",
        request=_RunCreate,
        responses={
            201: _Run,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        _require_all(request, RUN_PROCESS)
        data = body(request)
        config.unknown_fields(data, {"year", "month"})
        created = runs.create_run(
            data.get("year"), data.get("month"), user=request.user, actor=actor(request)
        )
        return Response(
            plain(run_body(_fresh_run(created.pk), viewer_id=request.user.pk)), status=201
        )


class RunDetailView(_Runs):
    access = {"GET": AUTHENTICATED, "DELETE": RequiresPermission(RUN_PROCESS)}

    @extend_schema(
        operation_id="payrollRunsGet",
        summary="A payroll run",
        responses={200: _Run, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, run_id: str) -> Response:
        scope_set = _any_scope(request, RUN_VIEW, RUN_PROCESS, RUN_FINALIZE)
        return Response(plain(run_body(_run_or_404(run_id), scope_set, viewer_id=request.user.pk)))

    @extend_schema(
        operation_id="payrollRunsDiscard",
        summary="Discard a run that is not finalized",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("RUN_FINALIZED"),
        },
    )
    def delete(self, request: Request, run_id: str) -> Response:
        _require_all(request, RUN_PROCESS)
        runs.discard_run(run_id, actor=actor(request))
        return Response(status=204)


class RunCalculateView(_Runs):
    access = RequiresPermission(RUN_PROCESS)

    @extend_schema(
        operation_id="payrollRunsCalculate",
        summary="Calculate (or recalculate) a run; large runs are queued (202)",
        request=_Calculate,
        responses={
            200: _Run,
            202: _Run,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("RUN_FINALIZED or RUN_CALCULATING"),
        },
    )
    def post(self, request: Request, run_id: str) -> Response:
        _require_all(request, RUN_PROCESS)
        data = body(request)
        config.unknown_fields(data, {"bonus_type_ids"})
        run = runs.request_calculation(
            run_id,
            user=request.user,
            actor=actor(request),
            bonus_type_ids=data.get("bonus_type_ids"),
        )
        fresh = _fresh_run(run.pk)
        code = 202 if fresh.status == PayrollRun.Status.CALCULATING else 200
        return Response(plain(run_body(fresh, viewer_id=request.user.pk)), status=code)


class RunFinalizeView(_Runs):
    access = RequiresPermission(RUN_FINALIZE)

    @extend_schema(
        operation_id="payrollRunsFinalize",
        summary="Finalize a calculated run (locks it)",
        request=_Finalize,
        responses={
            200: _Run,
            403: error_response("SELF_PAYROLL"),
            404: error_response("NOT_FOUND"),
            409: error_response("RUN_NOT_CALCULATED, RUN_STALE, RUN_FINALIZED or RUN_CALCULATING"),
        },
    )
    def post(self, request: Request, run_id: str) -> Response:
        _require_all(request, RUN_FINALIZE)
        data = body(request)
        config.unknown_fields(data, {"confirm_own_line"})
        confirm = data.get("confirm_own_line", False)
        if not isinstance(confirm, bool):
            raise ValidationFailed(
                details=[
                    {
                        "field": "confirm_own_line",
                        "code": "INVALID",
                        "message": "Use true or false.",
                    }
                ]
            )
        run = runs.finalize_run(
            run_id, user=request.user, confirm_own_line=confirm, actor=actor(request)
        )
        return Response(plain(run_body(_fresh_run(run.pk), viewer_id=request.user.pk)))


class RunPublishView(_Payslips):
    access = RequiresPermission(RUN_FINALIZE)

    @extend_schema(
        operation_id="payrollRunsPublish",
        summary="Generate and publish the payslips of a finalized run (a background job)",
        request=None,
        responses={
            202: _Run,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, run_id: str) -> Response:
        _require_all(request, RUN_FINALIZE)
        run = runs.request_publish(run_id, user=request.user, actor=actor(request))
        return Response(plain(run_body(_fresh_run(run.pk), viewer_id=request.user.pk)), status=202)


class RunLinesView(_Runs):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="payrollRunLines",
        summary="Pay lines of a run with their item breakdown",
        parameters=[
            *PAGE_DOC,
            *params(
                ("q", str, "Search name or code"),
                ("department", str, "Department ID (with sub-departments)"),
                ("branch", str, "Branch ID"),
                ("warnings", bool, "Only lines with warnings"),
            ),
        ],
        responses={200: paged("PayrollRunLinePage", _Line), 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, run_id: str) -> Response:
        scope_set = _any_scope(request, RUN_VIEW, RUN_PROCESS, RUN_FINALIZE)
        run = _run_or_404(run_id)
        found = query(request, {*PAGE_PARAMS, "q", "department", "branch", "warnings"})
        queryset = runs.lines_of(run).filter(scope_set.employee_q("employee__"))
        for word in (found.get("q") or "").split()[:5]:
            queryset = queryset.filter(
                Q(employee_name__icontains=word) | Q(employee_code__icontains=word)
            )
        # The month's placement stored on the line (a later transfer does not move the line).
        department = uuid_param(found, "department")
        if department is not None:
            queryset = queryset.filter(
                department_id__in=subtree_ids(department, include_inactive=True)
            )
        branch = uuid_param(found, "branch")
        if branch is not None:
            queryset = queryset.filter(branch_id=branch)
        if bool_param(found, "warnings"):
            queryset = queryset.exclude(warnings=[])
        queryset = queryset.prefetch_related("items").order_by("employee_code")
        return page(request, self, queryset, lambda line: plain(line_body(line)))


class RunLineDetailView(_Runs):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="payrollRunLineGet",
        summary="One pay line of a run",
        responses={200: _Line, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, run_id: str, line_id: str) -> Response:
        scope_set = _any_scope(request, RUN_VIEW, RUN_PROCESS, RUN_FINALIZE)
        run = _run_or_404(run_id)
        try:
            line = runs.lines_of(run).prefetch_related("items").filter(pk=line_id).first()
        except Exception:  # not a UUID
            line = None
        if line is None or not scope_set.contains_employee(line.employee):
            raise NotFound("Line not found.")  # out of scope reads as absent
        return Response(plain(line_body(line)))


class RunAdjustmentsView(_Runs):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(RUN_PROCESS)}

    @extend_schema(
        operation_id="payrollRunAdjustmentsList",
        summary="Adjustments (bonuses and one-offs) of a run",
        responses={200: _Adjustment.__class__(many=True), 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, run_id: str) -> Response:
        scope_set = _any_scope(request, RUN_VIEW, RUN_PROCESS, RUN_FINALIZE)
        run = _run_or_404(run_id)
        rows = (
            RunAdjustment.objects.filter(run=run)
            .filter(scope_set.employee_q("employee__"))
            .select_related("employee", "employee__department", "employee__branch")
        )
        return Response(plain([adjustment_body(a) for a in rows]))

    @extend_schema(
        operation_id="payrollRunAdjustmentsAdd",
        summary="Add a bonus or one-off earning or deduction to a run",
        request=_AdjustmentWrite,
        responses={
            201: _Adjustment,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("RUN_FINALIZED"),
        },
    )
    def post(self, request: Request, run_id: str) -> Response:
        _require_all(request, RUN_PROCESS)
        created = runs.add_adjustment(
            run_id, body(request), user=request.user, actor=actor(request)
        )
        fresh = RunAdjustment.objects.select_related(
            "employee", "employee__department", "employee__branch"
        ).get(pk=created.pk)
        return Response(plain(adjustment_body(fresh)), status=201)


class RunAdjustmentDetailView(_Runs):
    access = RequiresPermission(RUN_PROCESS)

    @extend_schema(
        operation_id="payrollRunAdjustmentsRemove",
        summary="Remove an adjustment from a run that is not finalized",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("RUN_FINALIZED"),
        },
    )
    def delete(self, request: Request, run_id: str, adjustment_id: str) -> Response:
        _require_all(request, RUN_PROCESS)
        runs.remove_adjustment(run_id, adjustment_id, actor=actor(request))
        return Response(status=204)


# --- inputs -------------------------------------------------------------------------------------


def _form_flag(value: Any) -> bool | None:
    """An optional true/false from a form field (``None`` when it was not sent)."""
    if value in (None, ""):
        return None
    if str(value).lower() in ("true", "1"):
        return True
    if str(value).lower() in ("false", "0"):
        return False
    raise ValidationFailed(
        details=[{"field": "has_header", "code": "INVALID", "message": "Use true or false."}]
    )


def _month_from_path(month: str) -> tuple[int, int]:
    parsed = _month_param({"month": month})
    if parsed is None:
        raise NotFound("Month not found.")
    return parsed


class PeriodInputsView(_Runs):
    access = {"GET": RequiresPermission(INPUT_MANAGE), "PUT": RequiresPermission(INPUT_MANAGE)}

    @extend_schema(
        operation_id="payrollInputsGet",
        summary="Inputs of a month per employee: each source, the winner and every override",
        parameters=[
            *PAGE_DOC,
            *params(
                ("q", str, "Search name or code"),
                ("department", str, "Department ID (with sub-departments)"),
                ("branch", str, "Branch ID"),
            ),
        ],
        responses={
            200: paged("PayrollInputPage", _InputRow),
            400: error_response("INVALID_FILTER"),
        },
    )
    def get(self, request: Request, month: str) -> Response:
        year, mon = _month_from_path(month)
        found = query(request, {*PAGE_PARAMS, "q", "department", "branch"})
        start, end = month_bounds(year, mon)
        people = (
            inputs.period_employees(
                start,
                end,
                q=found.get("q") or None,
                department_id=uuid_param(found, "department"),
                include_sub_departments=True,
                branch_id=uuid_param(found, "branch"),
            )
            .filter(scope(request, INPUT_MANAGE).employee_q())
            .order_by("first_name", "last_name", "employee_code")
        )
        period = PayrollPeriod.objects.filter(year=year, month=mon).first()
        grid: dict[Any, dict[str, Any]] = {}

        def prepare(rows: list[Any]) -> None:
            frozen = None
            if period is not None and period.status == PayrollPeriod.Status.FINALIZED:
                # A finalized month shows what its run used, not today's live numbers.
                frozen = dict(
                    RunLine.objects.filter(
                        run__period=period, employee_id__in=[r.pk for r in rows]
                    ).values_list("employee_id", "inputs")
                )
            for row in inputs.grid(year, mon, period, rows, frozen=frozen):
                grid[row["employee"].pk] = row

        def serialize(e: Any) -> Any:
            row = grid[e.pk]
            return plain(
                {
                    "employee": _employee_summary(e),
                    "by_source": row["by_source"],
                    "values": row["values"],
                    "sources": row["sources"],
                    "overrides": row["overrides"],
                }
            )

        response = page(request, self, people, serialize, prepare=prepare)
        response.data["period"] = {
            "month": f"{year:04d}-{mon:02d}",
            "status": period.status if period else "open",
        }
        return response

    @extend_schema(
        operation_id="payrollInputsSave",
        summary="Save manual inputs (null clears a value)",
        request=_InputsWrite,
        responses={
            200: inline_serializer("PayrollInputsSaved", {"changed": serializers.IntegerField()}),
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("RUN_FINALIZED"),
        },
    )
    def put(self, request: Request, month: str) -> Response:
        year, mon = _month_from_path(month)
        data = body(request)
        config.unknown_fields(data, {"rows"})
        scope_set = scope(request, INPUT_MANAGE)
        period = inputs.get_or_create_period(year, mon)
        changed = inputs.save_manual(
            period,
            data.get("rows"),
            allowed=scope_set.contains_employee,
            user=request.user,
            actor=actor(request),
        )
        return Response({"changed": changed})


# --- imports ------------------------------------------------------------------------------------


class ImportFieldsView(_Imports):
    access = RequiresPermission(IMPORT_MANAGE)

    @extend_schema(
        operation_id="payrollImportFields",
        summary="The fields a file column can be mapped to",
        parameters=params(("kind", str, "attendance or adjustments")),
        responses={200: _ImportField.__class__(many=True), 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        _require_all(request, IMPORT_MANAGE)
        found = query(request, {"kind"})
        kind = choice_param(found, "kind", list(importing.TARGETS), "attendance")
        return Response(importing.target_fields(kind))


class ImportSampleView(_Imports):
    access = RequiresPermission(IMPORT_MANAGE)

    @extend_schema(
        operation_id="payrollImportSample",
        summary="A sample file for an import: your payroll employees with empty value columns",
        parameters=params(
            ("kind", str, "attendance or adjustments"),
            ("branch", str, "Only this office (ID)"),
            ("department", str, "Only this department and below (ID)"),
            ("month", str, "Month YYYY-MM (default: this month)"),
        ),
        responses={
            (200, "text/csv"): OpenApiTypes.STR,
            400: error_response("INVALID_FILTER"),
            404: error_response("NOT_FOUND"),
        },
    )
    def get(self, request: Request) -> HttpResponse:
        _require_all(request, IMPORT_MANAGE)
        found = query(request, {"kind", "branch", "department", "month"})
        if not found.get("kind"):
            raise InvalidFilter(
                details=[{"field": "kind", "code": "REQUIRED", "message": "Choose a kind."}]
            )
        kind = choice_param(found, "kind", list(importing.TARGETS), "")
        branch_id = uuid_param(found, "branch")
        branch = None
        if branch_id is not None:
            branch = find_branch(branch_id)
            if branch is None:
                raise NotFound("Office not found.")
        department_id = uuid_param(found, "department")
        if department_id is not None and find_department(department_id) is None:
            raise NotFound("Department not found.")
        year, mon = _month_param(found) or (
            (today := organization_today()).year,
            today.month,
        )
        people = importing.sample_employees(
            (year, mon), branch_id=branch_id, department_id=department_id
        )
        content = importing.sample_csv(kind, people)
        place = slugify(branch.name) if branch is not None else "all"
        name = f"payroll-{kind}-sample-{place or 'all'}-{year:04d}-{mon:02d}.csv"
        response = HttpResponse(content, content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = content_disposition_header(True, name)
        response["Cache-Control"] = "private, no-store"
        response["X-Content-Type-Options"] = "nosniff"
        return response


class ImportTemplateListView(_Imports):
    access = {"GET": RequiresPermission(IMPORT_MANAGE), "POST": RequiresPermission(IMPORT_MANAGE)}

    @extend_schema(
        operation_id="payrollImportTemplatesList",
        summary="Reusable import templates",
        responses={200: _Template.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        _require_all(request, IMPORT_MANAGE)
        return Response([template_body(t) for t in ImportTemplate.objects.all()])

    @extend_schema(
        operation_id="payrollImportTemplatesCreate",
        summary="Save a column mapping as a template",
        request=_TemplateWrite,
        responses={
            201: _Template,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        _require_all(request, IMPORT_MANAGE)
        created = importing.create_template(body(request), actor=actor(request))
        return Response(template_body(created), status=201)


class ImportTemplateDetailView(_Imports):
    access = {
        "GET": RequiresPermission(IMPORT_MANAGE),
        "PATCH": RequiresPermission(IMPORT_MANAGE),
        "DELETE": RequiresPermission(IMPORT_MANAGE),
    }

    @extend_schema(
        operation_id="payrollImportTemplatesGet",
        summary="An import template",
        responses={200: _Template, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, template_id: str) -> Response:
        _require_all(request, IMPORT_MANAGE)
        found = importing.get_template(template_id)
        if found is None:
            raise NotFound("Import template not found.")
        return Response(template_body(found))

    @extend_schema(
        operation_id="payrollImportTemplatesUpdate",
        summary="Update an import template",
        request=_TemplateWrite,
        responses={
            200: _Template,
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, template_id: str) -> Response:
        _require_all(request, IMPORT_MANAGE)
        updated = importing.update_template(template_id, body(request), actor=actor(request))
        return Response(template_body(updated))

    @extend_schema(
        operation_id="payrollImportTemplatesDelete",
        summary="Delete an import template",
        responses={204: None, 404: error_response("NOT_FOUND")},
    )
    def delete(self, request: Request, template_id: str) -> Response:
        _require_all(request, IMPORT_MANAGE)
        importing.delete_template(template_id, actor=actor(request))
        return Response(status=204)


class ImportListView(_Imports):
    access = {"GET": RequiresPermission(IMPORT_MANAGE), "POST": RequiresPermission(IMPORT_MANAGE)}
    parser_classes = [MultiPartParser, JSONParser]

    @extend_schema(
        operation_id="payrollImportsList",
        summary="Import history",
        parameters=[
            *PAGE_DOC,
            *params(
                ("kind", str, "attendance or adjustments"),
                ("status", str, "uploaded, validated, committed or failed"),
                ("month", str, "Month as YYYY-MM"),
            ),
        ],
        responses={200: paged("PayrollImportPage", _Batch), 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        _require_all(request, IMPORT_MANAGE)
        found = query(request, {*PAGE_PARAMS, "kind", "status", "month"})
        queryset = ImportBatch.objects.select_related("period", "template")
        if found.get("kind"):
            queryset = queryset.filter(
                kind=choice_param(found, "kind", list(importing.TARGETS), "")
            )
        if found.get("status"):
            statuses = [s for s, _ in ImportBatch.Status.choices]
            queryset = queryset.filter(status=choice_param(found, "status", statuses, ""))
        month = _month_param(found)
        if month:
            queryset = queryset.filter(period__year=month[0], period__month=month[1])
        return page(request, self, queryset, lambda b: plain(batch_body(b, detail=False)))

    @extend_schema(
        operation_id="payrollImportsUpload",
        summary="Upload a CSV or Excel file (nothing is imported yet)",
        request={"multipart/form-data": _Upload},
        responses={
            201: _Batch,
            400: error_response("VALIDATION_ERROR"),
            413: error_response("FILE_TOO_LARGE"),
            429: error_response("UPLOAD_LIMIT_REACHED"),
        },
    )
    def post(self, request: Request) -> Response:
        _require_all(request, IMPORT_MANAGE)
        upload = request.FILES.get("file")
        if upload is None:
            raise ValidationFailed(
                details=[
                    {"field": "file", "code": "REQUIRED", "message": "This field is required."}
                ]
            )
        data: Any = request.data
        # Import files are spreadsheets read whole in memory: they keep their own small limit,
        # whatever the installation allows for ordinary attachments.
        limit = min(importing.IMPORT_MAX_BYTES, settings.ORGFLOW_FILES_MAX_BYTES)
        if (upload.size or 0) > limit:
            raise PayloadTooLarge(f"An import file can be at most {limit // (1024 * 1024)} MB.")
        content = upload.read(limit + 1)
        batch = importing.upload(
            user=request.user,
            filename=upload.name or "import",
            content=content,
            kind=data.get("kind"),
            month=data.get("month"),
            template_id=data.get("template_id") or None,
            sheet=data.get("sheet_name") or None,
            has_header=_form_flag(data.get("has_header")),
            actor=actor(request),
        )
        return Response(plain(batch_body(_batch_or_404(batch.pk))), status=201)


class ImportDetailView(_Imports):
    access = RequiresPermission(IMPORT_MANAGE)

    @extend_schema(
        operation_id="payrollImportsGet",
        summary="An import with its mapping, preview and row problems",
        responses={200: _Batch, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, batch_id: str) -> Response:
        _require_all(request, IMPORT_MANAGE)
        found = importing.get_batch(batch_id)
        if found is None:
            raise NotFound("Import not found.")
        return Response(plain(batch_body(found)))


class ImportValidateView(_Imports):
    access = RequiresPermission(IMPORT_MANAGE)

    @extend_schema(
        operation_id="payrollImportsValidate",
        summary="Map columns, check every row and preview the first 50",
        request=_Validate,
        responses={
            200: _Batch,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID or RUN_FINALIZED"),
        },
    )
    def post(self, request: Request, batch_id: str) -> Response:
        _require_all(request, IMPORT_MANAGE)
        batch = importing.validate(batch_id, body(request), user=request.user, actor=actor(request))
        return Response(plain(batch_body(_batch_or_404(batch.pk))))


class ImportCommitView(_Imports):
    access = RequiresPermission(IMPORT_MANAGE)

    @extend_schema(
        operation_id="payrollImportsCommit",
        summary="Write the valid rows (committing twice changes nothing)",
        request=_Commit,
        responses={
            200: _Batch,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID or RUN_FINALIZED"),
        },
    )
    def post(self, request: Request, batch_id: str) -> Response:
        _require_all(request, IMPORT_MANAGE)
        data = body(request)
        config.unknown_fields(data, {"skip_invalid"})
        skip = data.get("skip_invalid", False)
        if not isinstance(skip, bool):
            raise ValidationFailed(
                details=[
                    {"field": "skip_invalid", "code": "INVALID", "message": "Use true or false."}
                ]
            )
        batch, _ = importing.commit(
            batch_id, skip_invalid=skip, user=request.user, actor=actor(request)
        )
        return Response(plain(batch_body(_batch_or_404(batch.pk))))


# --- payslips -----------------------------------------------------------------------------------


def _payslip_page(request: Request, view: Any, employee_id: Any) -> Response:
    query(request, PAGE_PARAMS)
    return page(
        request,
        view,
        payslips.payslips_of(employee_id),
        lambda p: plain(payslip_body(p, detail=False)),
    )


class MyPayslipsView(_Payslips):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="payrollMyPayslips",
        summary="My published payslips, newest month first",
        parameters=PAGE_DOC,
        responses={200: paged("PayrollPayslipPage", _Payslip)},
    )
    def get(self, request: Request) -> Response:
        employee_id = getattr(request.user, "employee_id", None)
        # An account without an employee has no payslips: an empty list, not an error.
        return _payslip_page(request, self, employee_id)


class EmployeePayslipsView(_Payslips):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="payrollEmployeePayslips",
        summary="Published payslips of an employee (yours, or in your payslip scope)",
        parameters=PAGE_DOC,
        responses={
            200: paged("PayrollEmployeePayslipPage", _Payslip),
            404: error_response("NOT_FOUND"),
        },
    )
    def get(self, request: Request, employee_id: str) -> Response:
        employee = find_employee(employee_id, include_inactive=True)
        own = employee is not None and getattr(request.user, "employee_id", None) == employee.pk
        if employee is None or not (
            own or scope(request, PAYSLIP_VIEW).contains_employee(employee)
        ):
            raise NotFound("Employee not found.")
        return _payslip_page(request, self, employee.pk)


def _visible_payslip(request: Request, payslip_id: str) -> Payslip:
    found = payslips.get_payslip(payslip_id)
    if found is None or not may_view_payslip(request.user, found):
        raise NotFound("Payslip not found.")
    return found


class PayslipDetailView(_Payslips):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="payrollPayslipGet",
        summary="A published payslip with its items",
        responses={200: _Payslip, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, payslip_id: str) -> Response:
        found = _visible_payslip(request, payslip_id)
        if found.run_line.employee_id != getattr(request.user, "employee_id", None):
            _audit_read(request, "payslip.view", "payroll.payslip", found.pk)
        return Response(plain(payslip_body(found)))


class PayslipDownloadView(_Payslips):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="payrollPayslipDownload",
        summary="Download the payslip PDF",
        responses={(200, "application/pdf"): OpenApiTypes.BINARY, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, payslip_id: str) -> HttpResponseBase:
        payslip = _visible_payslip(request, payslip_id)
        if payslip.file_id is None:
            raise NotFound("Payslip not found.")
        if payslip.run_line.employee_id != getattr(request.user, "employee_id", None):
            _audit_read(request, "payslip.download", "payroll.payslip", payslip.pk)
        return files.attachment_response(
            files.open_for_download(str(payslip.file_id), request.user, read_content=False),
            content_type="application/pdf",
        )


# --- reports ------------------------------------------------------------------------------------


def _report_run(request: Request, found: Mapping[str, str]) -> tuple[PayrollRun, Q]:
    scope_q = scope(request, REPORT_VIEW).employee_q("employee__")
    return _run_or_404(uuid_param(found, "run")), scope_q


class RunSummaryReportView(_Reports):
    access = RequiresPermission(REPORT_VIEW)

    @extend_schema(
        operation_id="payrollReportRunSummary",
        summary="Run totals per department or branch",
        parameters=params(("run", str, "Payroll run ID"), ("group", str, "department or branch")),
        responses={
            200: _Report,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"run", "group"})
        run, scope_q = _report_run(request, found)
        group = choice_param(found, "group", reports.GROUPS, "department")
        return Response(plain(reports.run_summary(run, scope_q, group)))


class ComponentTotalsReportView(_Reports):
    access = RequiresPermission(REPORT_VIEW)

    @extend_schema(
        operation_id="payrollReportComponents",
        summary="Totals per salary component for a run",
        parameters=params(("run", str, "Payroll run ID")),
        responses={
            200: _Report,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"run"})
        run, scope_q = _report_run(request, found)
        return Response(plain(reports.component_totals(run, scope_q)))


class MonthOverMonthReportView(_Reports):
    access = RequiresPermission(REPORT_VIEW)

    @extend_schema(
        operation_id="payrollReportMonthOverMonth",
        summary="Gross, deductions and net per month with the change on the month before",
        parameters=params(("from", str, "First month YYYY-MM"), ("to", str, "Last month YYYY-MM")),
        responses={200: _Report, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"from", "to"})
        start = _month_param(found, "from") or (2000, 1)
        end = _month_param(found, "to") or (2100, 12)
        scope_q = scope(request, REPORT_VIEW).employee_q("employee__")
        return Response(plain(reports.month_over_month(start, end, scope_q)))


class ReportExportView(_Reports):
    access = RequiresPermission(REPORT_VIEW)

    @extend_schema(
        operation_id="payrollReportExport",
        summary="A report as CSV (cells that could run as formulas are neutralized)",
        parameters=params(
            ("report", str, "run-summary, components, lines or month-over-month"),
            ("run", str, "Payroll run ID (not for month-over-month)"),
            ("group", str, "department or branch (run-summary)"),
            ("from", str, "First month YYYY-MM (month-over-month)"),
            ("to", str, "Last month YYYY-MM (month-over-month)"),
        ),
        responses={(200, "text/csv"): OpenApiTypes.STR, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request) -> HttpResponse:
        found = query(request, {"report", "run", "group", "from", "to"})
        kind = choice_param(
            found,
            "report",
            ["run-summary", "components", "lines", "month-over-month"],
            "run-summary",
        )
        scope_q = scope(request, REPORT_VIEW).employee_q("employee__")
        if kind == "month-over-month":
            start = _month_param(found, "from") or (2000, 1)
            end = _month_param(found, "to") or (2100, 12)
            report = reports.month_over_month(start, end, scope_q)
        else:
            run, scope_q = _report_run(request, found)
            if kind == "run-summary":
                group = choice_param(found, "group", reports.GROUPS, "department")
                report = reports.run_summary(run, scope_q, group)
            elif kind == "components":
                report = reports.component_totals(run, scope_q)
            else:
                report = reports.lines_report(run, scope_q)
        response = HttpResponse(reports.to_csv(report), content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = content_disposition_header(True, f"payroll-{kind}.csv")
        response["Cache-Control"] = "private, no-store"
        response["X-Content-Type-Options"] = "nosniff"
        return response
