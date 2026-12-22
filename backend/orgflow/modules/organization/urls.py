from django.urls import path

from orgflow.modules.organization import api

urlpatterns = [
    path("organization", api.OrganizationView.as_view(), name="organization"),
    path("reference-data", api.ReferenceDataView.as_view(), name="reference-data"),
    path("departments", api.DepartmentListView.as_view(), name="departments"),
    path(
        "departments/<str:department_id>",
        api.DepartmentDetailView.as_view(),
        name="department-detail",
    ),
    path(
        "departments/<str:department_id>/deactivate",
        api.DepartmentDeactivateView.as_view(),
        name="department-deactivate",
    ),
    path(
        "departments/<str:department_id>/reactivate",
        api.DepartmentReactivateView.as_view(),
        name="department-reactivate",
    ),
    path("reports/overview", api.CompanyOverviewView.as_view(), name="report-overview"),
    path(
        "reports/departments",
        api.DepartmentReportChoicesView.as_view(),
        name="report-departments",
    ),
    path(
        "reports/departments/<str:department_id>",
        api.DepartmentReportView.as_view(),
        name="report-department",
    ),
    path(
        "reports/departments/<str:department_id>/export",
        api.DepartmentReportExportView.as_view(),
        name="report-department-export",
    ),
    path("branches", api.BranchListView.as_view(), name="branches"),
    path("branches/<str:branch_id>", api.BranchDetailView.as_view(), name="branch-detail"),
    path(
        "branches/<str:branch_id>/deactivate",
        api.BranchDeactivateView.as_view(),
        name="branch-deactivate",
    ),
    path(
        "branches/<str:branch_id>/reactivate",
        api.BranchReactivateView.as_view(),
        name="branch-reactivate",
    ),
]
