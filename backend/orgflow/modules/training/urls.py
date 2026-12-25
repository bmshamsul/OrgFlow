from django.urls import path

from orgflow.modules.training import api

urlpatterns = [
    path("training/courses", api.CourseListView.as_view(), name="training-courses"),
    path(
        "training/courses/<str:course_id>", api.CourseDetailView.as_view(), name="training-course"
    ),
    path(
        "training/courses/<str:course_id>/sessions",
        api.CourseSessionsView.as_view(),
        name="training-course-sessions",
    ),
    path("training/sessions", api.SessionListView.as_view(), name="training-sessions"),
    path(
        "training/sessions/<str:session_id>",
        api.SessionDetailView.as_view(),
        name="training-session",
    ),
    path(
        "training/sessions/<str:session_id>/cancel",
        api.SessionCancelView.as_view(),
        name="training-session-cancel",
    ),
    path(
        "training/sessions/<str:session_id>/complete",
        api.SessionCompleteView.as_view(),
        name="training-session-complete",
    ),
    path(
        "training/sessions/<str:session_id>/enrolments",
        api.SessionEnrolmentsView.as_view(),
        name="training-session-enrolments",
    ),
    path("training/enrolments", api.EnrolmentListView.as_view(), name="training-enrolments"),
    path(
        "training/enrolments/<str:enrolment_id>",
        api.EnrolmentDetailView.as_view(),
        name="training-enrolment",
    ),
    path(
        "training/enrolments/<str:enrolment_id>/cancel",
        api.EnrolmentCancelView.as_view(),
        name="training-enrolment-cancel",
    ),
    path(
        "training/enrolments/<str:enrolment_id>/attendance",
        api.EnrolmentAttendanceView.as_view(),
        name="training-enrolment-attendance",
    ),
    path(
        "training/enrolments/<str:enrolment_id>/completion",
        api.EnrolmentCompletionView.as_view(),
        name="training-enrolment-completion",
    ),
    path("training/requests", api.RequestListView.as_view(), name="training-requests"),
    path(
        "training/requests/<str:request_id>",
        api.RequestDetailView.as_view(),
        name="training-request",
    ),
    path(
        "training/requests/<str:request_id>/cancel",
        api.RequestCancelView.as_view(),
        name="training-request-cancel",
    ),
    path("training/certificates", api.CertificateListView.as_view(), name="training-certificates"),
    path(
        "training/certificates/<str:certificate_id>/file",
        api.CertificateFileView.as_view(),
        name="training-certificate-file",
    ),
    path(
        "training/employees/<str:employee_id>/history",
        api.EmployeeHistoryView.as_view(),
        name="training-employee-history",
    ),
    path(
        "training/reports/summary", api.ReportSummaryView.as_view(), name="training-report-summary"
    ),
    path(
        "training/reports/summary/export",
        api.ReportExportView.as_view(),
        name="training-report-export",
    ),
]
