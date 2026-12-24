from django.urls import path

from orgflow.modules.payroll import api

urlpatterns = [
    path("payroll/components", api.ComponentListView.as_view(), name="payroll-components"),
    path(
        "payroll/components/<str:component_id>",
        api.ComponentDetailView.as_view(),
        name="payroll-component",
    ),
    path("payroll/settings", api.PayrollSettingsView.as_view(), name="payroll-settings"),
    path(
        "payroll/settings/overtime-rules",
        api.OvertimeRuleListView.as_view(),
        name="payroll-overtime-rules",
    ),
    path(
        "payroll/settings/overtime-rules/<str:rule_id>",
        api.OvertimeRuleDetailView.as_view(),
        name="payroll-overtime-rule",
    ),
    path(
        "payroll/settings/statutory",
        api.StatutorySettingsView.as_view(),
        name="payroll-settings-statutory",
    ),
    path("payroll/tax-years", api.TaxYearListView.as_view(), name="payroll-tax-years"),
    path(
        "payroll/tax-years/<str:year_id>", api.TaxYearDetailView.as_view(), name="payroll-tax-year"
    ),
    path("payroll/bonus-types", api.BonusTypeListView.as_view(), name="payroll-bonus-types"),
    path(
        "payroll/bonus-types/<str:bonus_id>",
        api.BonusTypeDetailView.as_view(),
        name="payroll-bonus-type",
    ),
    path(
        "payroll/employees/<str:employee_id>/tax-declarations",
        api.TaxDeclarationListView.as_view(),
        name="payroll-tax-declarations",
    ),
    path(
        "payroll/employees/<str:employee_id>/tax-declarations/<str:year_id>",
        api.TaxDeclarationDetailView.as_view(),
        name="payroll-tax-declaration",
    ),
    path(
        "payroll/employees/<str:employee_id>/pf-ledger",
        api.EmployeePfLedgerView.as_view(),
        name="payroll-employee-pf-ledger",
    ),
    path(
        "payroll/employees/<str:employee_id>/gratuity",
        api.EmployeeGratuityView.as_view(),
        name="payroll-employee-gratuity",
    ),
    path("payroll/gratuity", api.GratuityReportView.as_view(), name="payroll-gratuity"),
    path("payroll/structures", api.StructureListView.as_view(), name="payroll-structures"),
    path(
        "payroll/structures/<str:structure_id>",
        api.StructureDetailView.as_view(),
        name="payroll-structure",
    ),
    path("payroll/salaries", api.SalaryListView.as_view(), name="payroll-salaries"),
    path(
        "payroll/employees/<str:employee_id>/salary",
        api.EmployeeSalaryView.as_view(),
        name="payroll-employee-salary",
    ),
    path(
        "payroll/salary-changes", api.SalaryChangeListView.as_view(), name="payroll-salary-changes"
    ),
    path(
        "payroll/salary-changes/<str:change_id>/approve",
        api.SalaryChangeApproveView.as_view(),
        name="payroll-salary-change-approve",
    ),
    path(
        "payroll/salary-changes/<str:change_id>/reject",
        api.SalaryChangeRejectView.as_view(),
        name="payroll-salary-change-reject",
    ),
    path(
        "payroll/salary-changes/<str:change_id>/cancel",
        api.SalaryChangeCancelView.as_view(),
        name="payroll-salary-change-cancel",
    ),
    path(
        "payroll/employees/<str:employee_id>/payslips",
        api.EmployeePayslipsView.as_view(),
        name="payroll-employee-payslips",
    ),
    path("payroll/runs", api.RunListView.as_view(), name="payroll-runs"),
    path("payroll/runs/<str:run_id>", api.RunDetailView.as_view(), name="payroll-run"),
    path(
        "payroll/runs/<str:run_id>/calculate",
        api.RunCalculateView.as_view(),
        name="payroll-run-calculate",
    ),
    path(
        "payroll/runs/<str:run_id>/finalize",
        api.RunFinalizeView.as_view(),
        name="payroll-run-finalize",
    ),
    path(
        "payroll/runs/<str:run_id>/publish",
        api.RunPublishView.as_view(),
        name="payroll-run-publish",
    ),
    path("payroll/runs/<str:run_id>/lines", api.RunLinesView.as_view(), name="payroll-run-lines"),
    path(
        "payroll/runs/<str:run_id>/lines/<str:line_id>",
        api.RunLineDetailView.as_view(),
        name="payroll-run-line",
    ),
    path(
        "payroll/runs/<str:run_id>/adjustments",
        api.RunAdjustmentsView.as_view(),
        name="payroll-run-adjustments",
    ),
    path(
        "payroll/runs/<str:run_id>/adjustments/<str:adjustment_id>",
        api.RunAdjustmentDetailView.as_view(),
        name="payroll-run-adjustment",
    ),
    path(
        "payroll/periods/<str:month>/inputs",
        api.PeriodInputsView.as_view(),
        name="payroll-period-inputs",
    ),
    path("payroll/import-fields", api.ImportFieldsView.as_view(), name="payroll-import-fields"),
    path(
        "payroll/import-templates",
        api.ImportTemplateListView.as_view(),
        name="payroll-import-templates",
    ),
    path(
        "payroll/import-templates/<str:template_id>",
        api.ImportTemplateDetailView.as_view(),
        name="payroll-import-template",
    ),
    path("payroll/imports", api.ImportListView.as_view(), name="payroll-imports"),
    path("payroll/imports/sample", api.ImportSampleView.as_view(), name="payroll-import-sample"),
    path("payroll/imports/<str:batch_id>", api.ImportDetailView.as_view(), name="payroll-import"),
    path(
        "payroll/imports/<str:batch_id>/validate",
        api.ImportValidateView.as_view(),
        name="payroll-import-validate",
    ),
    path(
        "payroll/imports/<str:batch_id>/commit",
        api.ImportCommitView.as_view(),
        name="payroll-import-commit",
    ),
    path("payroll/me/payslips", api.MyPayslipsView.as_view(), name="payroll-my-payslips"),
    path(
        "payroll/payslips/<str:payslip_id>",
        api.PayslipDetailView.as_view(),
        name="payroll-payslip",
    ),
    path(
        "payroll/payslips/<str:payslip_id>/download",
        api.PayslipDownloadView.as_view(),
        name="payroll-payslip-download",
    ),
    path(
        "payroll/reports/run-summary",
        api.RunSummaryReportView.as_view(),
        name="payroll-report-run-summary",
    ),
    path(
        "payroll/reports/components",
        api.ComponentTotalsReportView.as_view(),
        name="payroll-report-components",
    ),
    path(
        "payroll/reports/month-over-month",
        api.MonthOverMonthReportView.as_view(),
        name="payroll-report-month-over-month",
    ),
    path("payroll/reports/export", api.ReportExportView.as_view(), name="payroll-report-export"),
]
