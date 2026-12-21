from django.urls import path

from orgflow.modules.leave import api

urlpatterns = [
    path("leave/types", api.LeaveTypeListView.as_view(), name="leave-types"),
    path("leave/types/<str:type_id>", api.LeaveTypeDetailView.as_view(), name="leave-type"),
    path("leave/holidays", api.HolidayListView.as_view(), name="leave-holidays"),
    path("leave/holidays/<str:holiday_id>", api.HolidayDetailView.as_view(), name="leave-holiday"),
    path("leave/me/balances", api.MyBalancesView.as_view(), name="leave-my-balances"),
    path("leave/me/applications", api.MyApplicationsView.as_view(), name="leave-my-applications"),
    path(
        "leave/me/applications/preview",
        api.MyPreviewView.as_view(),
        name="leave-my-applications-preview",
    ),
    path(
        "leave/me/applications/<str:application_id>",
        api.MyApplicationDetailView.as_view(),
        name="leave-my-application",
    ),
    path(
        "leave/me/applications/<str:application_id>/pdf",
        api.MyApplicationPdfView.as_view(),
        name="leave-my-application-pdf",
    ),
    path(
        "leave/me/applications/<str:application_id>/cancel",
        api.MyApplicationCancelView.as_view(),
        name="leave-my-application-cancel",
    ),
    path(
        "leave/me/applications/<str:application_id>/resubmit",
        api.MyApplicationResubmitView.as_view(),
        name="leave-my-application-resubmit",
    ),
    path("leave/applications", api.ApplicationListView.as_view(), name="leave-applications"),
    path(
        "leave/applications/preview",
        api.ApplicationPreviewView.as_view(),
        name="leave-applications-preview",
    ),
    path(
        "leave/applications/<str:application_id>",
        api.ApplicationDetailView.as_view(),
        name="leave-application",
    ),
    path(
        "leave/applications/<str:application_id>/pdf",
        api.ApplicationPdfView.as_view(),
        name="leave-application-pdf",
    ),
    path(
        "leave/applications/<str:application_id>/cancel",
        api.ApplicationCancelView.as_view(),
        name="leave-application-cancel",
    ),
    path("leave/calendar", api.CalendarView.as_view(), name="leave-calendar"),
    path(
        "leave/employees/<str:employee_id>/balances",
        api.EmployeeBalancesView.as_view(),
        name="leave-employee-balances",
    ),
    path(
        "leave/employees/<str:employee_id>/ledger",
        api.EmployeeLedgerView.as_view(),
        name="leave-employee-ledger",
    ),
    path(
        "leave/employees/<str:employee_id>/adjustments",
        api.EmployeeAdjustmentView.as_view(),
        name="leave-employee-adjustments",
    ),
    path("leave/reports/summary", api.ReportSummaryView.as_view(), name="leave-report"),
    path(
        "leave/reports/summary/export", api.ReportExportView.as_view(), name="leave-report-export"
    ),
]
