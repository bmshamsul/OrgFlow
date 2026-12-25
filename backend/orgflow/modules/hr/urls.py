from django.urls import path

from orgflow.modules.hr import api

urlpatterns = [
    # configuration
    path("hr/fields", api.FieldListView.as_view(), name="hr-fields"),
    path("hr/fields/types", api.FieldTypesView.as_view(), name="hr-field-types"),
    path("hr/fields/reorder", api.FieldReorderView.as_view(), name="hr-fields-reorder"),
    path("hr/fields/<str:field_id>", api.FieldDetailView.as_view(), name="hr-field"),
    path("hr/sections", api.SectionListView.as_view(), name="hr-sections"),
    path("hr/sections/reorder", api.SectionReorderView.as_view(), name="hr-sections-reorder"),
    path("hr/sections/<str:section_id>", api.SectionDetailView.as_view(), name="hr-section"),
    path("hr/document-types", api.DocumentTypeListView.as_view(), name="hr-document-types"),
    path(
        "hr/document-types/<str:type_id>",
        api.DocumentTypeDetailView.as_view(),
        name="hr-document-type",
    ),
    # profile values
    path("hr/values/validate", api.ValuesValidateView.as_view(), name="hr-values-validate"),
    path(
        "hr/employees/<str:employee_id>/profile",
        api.EmployeeProfileView.as_view(),
        name="hr-employee-profile",
    ),
    path(
        "hr/employees/<str:employee_id>/values",
        api.EmployeeValuesView.as_view(),
        name="hr-employee-values",
    ),
    path(
        "hr/employees/<str:employee_id>/requests",
        api.EmployeeRequestsView.as_view(),
        name="hr-employee-requests",
    ),
    path(
        "hr/employees/<str:employee_id>/requests/<str:request_id>/cancel",
        api.EmployeeRequestCancelView.as_view(),
        name="hr-employee-request-cancel",
    ),
    path(
        "hr/employees/<str:employee_id>/notes",
        api.EmployeeNotesView.as_view(),
        name="hr-employee-notes",
    ),
    path(
        "hr/employees/<str:employee_id>/notes/rights",
        api.EmployeeNoteRightsView.as_view(),
        name="hr-employee-note-rights",
    ),
    path("hr/me/requests", api.MyRequestsView.as_view(), name="hr-my-requests"),
    path("hr/me/profile", api.MyProfileView.as_view(), name="hr-my-profile"),
    path("hr/me/values", api.MyValuesView.as_view(), name="hr-my-values"),
    # documents
    path(
        "hr/employees/<str:employee_id>/documents",
        api.EmployeeDocumentsView.as_view(),
        name="hr-employee-documents",
    ),
    path(
        "hr/documents/expiring", api.ExpiringDocumentsView.as_view(), name="hr-documents-expiring"
    ),
    path("hr/documents/<str:document_id>", api.DocumentDetailView.as_view(), name="hr-document"),
    path("hr/me/documents", api.MyDocumentsView.as_view(), name="hr-my-documents"),
    # exits and offboarding
    path("hr/exit-types", api.ExitTypeListView.as_view(), name="hr-exit-types"),
    path("hr/exit-types/<str:type_id>", api.ExitTypeDetailView.as_view(), name="hr-exit-type"),
    path(
        "hr/employees/<str:employee_id>/exit",
        api.EmployeeExitView.as_view(),
        name="hr-employee-exit",
    ),
    path(
        "hr/employees/<str:employee_id>/exit/cancel",
        api.EmployeeExitCancelView.as_view(),
        name="hr-employee-exit-cancel",
    ),
    # equipment
    path(
        "hr/employees/<str:employee_id>/equipment",
        api.EmployeeEquipmentView.as_view(),
        name="hr-employee-equipment",
    ),
    path(
        "hr/employees/<str:employee_id>/equipment/<str:equipment_id>",
        api.EmployeeEquipmentDetailView.as_view(),
        name="hr-employee-equipment-item",
    ),
    path("hr/me/equipment", api.MyEquipmentView.as_view(), name="hr-my-equipment"),
    # history
    path(
        "hr/employees/<str:employee_id>/history",
        api.EmployeeHistoryView.as_view(),
        name="hr-employee-history",
    ),
    path("hr/me/history", api.MyHistoryView.as_view(), name="hr-my-history"),
    # onboarding
    path("hr/onboarding/templates", api.TemplateListView.as_view(), name="hr-onboarding-templates"),
    path(
        "hr/onboarding/templates/<str:template_id>",
        api.TemplateDetailView.as_view(),
        name="hr-onboarding-template",
    ),
    path(
        "hr/employees/<str:employee_id>/onboarding",
        api.EmployeeOnboardingView.as_view(),
        name="hr-employee-onboarding",
    ),
    path(
        "hr/onboarding/checklists/<str:checklist_id>/cancel",
        api.ChecklistCancelView.as_view(),
        name="hr-onboarding-checklist-cancel",
    ),
    path("hr/onboarding/tasks/<str:task_id>", api.TaskView.as_view(), name="hr-onboarding-task"),
    path("hr/me/onboarding/tasks", api.MyTasksView.as_view(), name="hr-my-onboarding-tasks"),
]
