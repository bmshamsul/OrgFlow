from django.urls import path

from orgflow.modules.people import api

urlpatterns = [
    path("me/contact", api.MyContactView.as_view(), name="me-contact"),
    path("employees", api.EmployeeListView.as_view(), name="employees"),
    path("employees/summary", api.EmployeeSummaryView.as_view(), name="employees-summary"),
    path("employees/next-code", api.NextEmployeeCodeView.as_view(), name="employees-next-code"),
    path("reports/employees", api.EmployeeReportView.as_view(), name="report-employees"),
    path(
        "reports/employees/export",
        api.EmployeeReportExportView.as_view(),
        name="report-employees-export",
    ),
    path("job-titles", api.JobTitleListView.as_view(), name="job-titles"),
    path(
        "employees/manager-suggestions",
        api.ManagerSuggestionsView.as_view(),
        name="employees-manager-suggestions",
    ),
    path("employees/<str:employee_id>", api.EmployeeDetailView.as_view(), name="employee-detail"),
    path(
        "employees/<str:employee_id>/transfer",
        api.EmployeeTransferView.as_view(),
        name="employee-transfer",
    ),
    path(
        "employees/<str:employee_id>/deactivate",
        api.EmployeeDeactivateView.as_view(),
        name="employee-deactivate",
    ),
    path(
        "employees/<str:employee_id>/reactivate",
        api.EmployeeReactivateView.as_view(),
        name="employee-reactivate",
    ),
]
