from django.urls import path

from orgflow.modules.attendance import api

urlpatterns = [
    path("attendance/me/today", api.MyTodayView.as_view(), name="attendance-my-today"),
    path("attendance/me/check-in", api.MyCheckInView.as_view(), name="attendance-my-check-in"),
    path("attendance/me/check-out", api.MyCheckOutView.as_view(), name="attendance-my-check-out"),
    path("attendance/me/history", api.MyHistoryView.as_view(), name="attendance-my-history"),
    path(
        "attendance/me/corrections",
        api.MyCorrectionsView.as_view(),
        name="attendance-my-corrections",
    ),
    path(
        "attendance/me/corrections/<str:correction_id>",
        api.MyCorrectionDetailView.as_view(),
        name="attendance-my-correction",
    ),
    path(
        "attendance/me/corrections/<str:correction_id>/cancel",
        api.MyCorrectionCancelView.as_view(),
        name="attendance-my-correction-cancel",
    ),
    path("attendance/board", api.BoardView.as_view(), name="attendance-board"),
    path(
        "attendance/employees/<str:employee_id>/history",
        api.EmployeeHistoryView.as_view(),
        name="attendance-employee-history",
    ),
    path(
        "attendance/employees/<str:employee_id>/records",
        api.EmployeeRecordsView.as_view(),
        name="attendance-employee-records",
    ),
    path("attendance/corrections", api.CorrectionListView.as_view(), name="attendance-corrections"),
    path(
        "attendance/corrections/<str:correction_id>",
        api.CorrectionDetailView.as_view(),
        name="attendance-correction",
    ),
    path(
        "attendance/corrections/<str:correction_id>/cancel",
        api.CorrectionCancelView.as_view(),
        name="attendance-correction-cancel",
    ),
    path("attendance/shifts", api.ShiftListView.as_view(), name="attendance-shifts"),
    path(
        "attendance/shifts/<str:shift_id>", api.ShiftDetailView.as_view(), name="attendance-shift"
    ),
    path(
        "attendance/shift-assignments",
        api.AssignmentListView.as_view(),
        name="attendance-shift-assignments",
    ),
    path(
        "attendance/shift-assignments/<str:assignment_id>",
        api.AssignmentDetailView.as_view(),
        name="attendance-shift-assignment",
    ),
    path("attendance/settings", api.SettingsView.as_view(), name="attendance-settings"),
    path("attendance/policy", api.PolicyView.as_view(), name="attendance-policy"),
    path(
        "attendance/shifts/<str:shift_id>/policy",
        api.ShiftPolicyView.as_view(),
        name="attendance-shift-policy",
    ),
    path(
        "attendance/me/explanations",
        api.MyExplanationsView.as_view(),
        name="attendance-my-explanations",
    ),
    path(
        "attendance/explanations",
        api.ExplanationListView.as_view(),
        name="attendance-explanations",
    ),
    path("attendance/geofences", api.GeofenceListView.as_view(), name="attendance-geofences"),
    path(
        "attendance/branches/<str:branch_id>/geofence",
        api.GeofenceDetailView.as_view(),
        name="attendance-geofence",
    ),
    path("attendance/reports/monthly", api.MonthlyReportView.as_view(), name="attendance-report"),
    path(
        "attendance/reports/monthly/export",
        api.MonthlyReportExportView.as_view(),
        name="attendance-report-export",
    ),
    path("attendance/inputs", api.InputsView.as_view(), name="attendance-inputs"),
]
