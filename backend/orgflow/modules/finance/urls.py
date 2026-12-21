from django.urls import path

from orgflow.modules.finance import api, api_advances, api_budgets, api_reports

urlpatterns = [
    # categories and settings
    path("finance/categories", api.CategoryListView.as_view(), name="finance-categories"),
    path(
        "finance/categories/<str:category_id>",
        api.CategoryDetailView.as_view(),
        name="finance-category",
    ),
    path("finance/settings", api.SettingsView.as_view(), name="finance-settings"),
    # my claims
    path("finance/expenses/me", api.MyListView.as_view(), name="finance-expenses-my"),
    path(
        "finance/expenses/me/<str:claim_id>",
        api.MyDetailView.as_view(),
        name="finance-expense-my",
    ),
    path(
        "finance/expenses/me/<str:claim_id>/submit",
        api.MySubmitView.as_view(),
        name="finance-expense-my-submit",
    ),
    path(
        "finance/expenses/me/<str:claim_id>/cancel",
        api.MyCancelView.as_view(),
        name="finance-expense-my-cancel",
    ),
    path(
        "finance/expenses/me/<str:claim_id>/resubmit",
        api.MyResubmitView.as_view(),
        name="finance-expense-my-resubmit",
    ),
    path(
        "finance/expenses/me/<str:claim_id>/pdf",
        api.MyPdfView.as_view(),
        name="finance-expense-my-pdf",
    ),
    # claims in scope
    path("finance/expenses", api.ListView.as_view(), name="finance-expenses"),
    path("finance/expenses/<str:claim_id>", api.DetailView.as_view(), name="finance-expense"),
    path("finance/expenses/<str:claim_id>/pdf", api.PdfView.as_view(), name="finance-expense-pdf"),
    # reimbursements
    path(
        "finance/reimbursements/payable",
        api.PayableView.as_view(),
        name="finance-reimbursements-payable",
    ),
    path("finance/reimbursements", api.PaymentListView.as_view(), name="finance-reimbursements"),
    path(
        "finance/reimbursements/<str:payment_id>",
        api.PaymentDetailView.as_view(),
        name="finance-reimbursement",
    ),
    path(
        "finance/reimbursements/<str:payment_id>/pdf",
        api.PaymentPdfView.as_view(),
        name="finance-reimbursement-pdf",
    ),
    # budgets
    path("finance/budgets", api_budgets.ListView.as_view(), name="finance-budgets"),
    path(
        "finance/budgets/<str:budget_id>", api_budgets.DetailView.as_view(), name="finance-budget"
    ),
    path(
        "finance/budgets/<str:budget_id>/lines",
        api_budgets.LineListView.as_view(),
        name="finance-budget-lines",
    ),
    path(
        "finance/budgets/<str:budget_id>/lines/<str:line_id>",
        api_budgets.LineDetailView.as_view(),
        name="finance-budget-line",
    ),
    # advances
    path("finance/advances/me", api_advances.MyListView.as_view(), name="finance-advances-my"),
    path(
        "finance/advances/me/<str:advance_id>",
        api_advances.MyDetailView.as_view(),
        name="finance-advance-my",
    ),
    path(
        "finance/advances/me/<str:advance_id>/cancel",
        api_advances.MyCancelView.as_view(),
        name="finance-advance-my-cancel",
    ),
    path(
        "finance/advances/me/<str:advance_id>/resubmit",
        api_advances.MyResubmitView.as_view(),
        name="finance-advance-my-resubmit",
    ),
    path(
        "finance/advances/me/<str:advance_id>/pdf",
        api_advances.MyPdfView.as_view(),
        name="finance-advance-my-pdf",
    ),
    path("finance/advances", api_advances.ListView.as_view(), name="finance-advances"),
    path(
        "finance/advances/<str:advance_id>",
        api_advances.DetailView.as_view(),
        name="finance-advance",
    ),
    path(
        "finance/advances/<str:advance_id>/pdf",
        api_advances.PdfView.as_view(),
        name="finance-advance-pdf",
    ),
    path(
        "finance/advances/<str:advance_id>/pay",
        api_advances.PayView.as_view(),
        name="finance-advance-pay",
    ),
    path(
        "finance/advances/<str:advance_id>/repayments",
        api_advances.RepaymentView.as_view(),
        name="finance-advance-repay",
    ),
    path(
        "finance/advances/<str:advance_id>/settle",
        api_advances.SettleView.as_view(),
        name="finance-advance-settle",
    ),
    # reports
    path(
        "finance/reports/expenses",
        api_reports.ExpensesView.as_view(),
        name="finance-report-expenses",
    ),
    path("finance/reports/unpaid", api_reports.UnpaidView.as_view(), name="finance-report-unpaid"),
    path(
        "finance/reports/budgets", api_reports.BudgetsView.as_view(), name="finance-report-budgets"
    ),
    path(
        "finance/reports/advances",
        api_reports.AdvancesView.as_view(),
        name="finance-report-advances",
    ),
    path("finance/reports/export", api_reports.ExportView.as_view(), name="finance-report-export"),
]
