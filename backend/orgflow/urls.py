from django.urls import include, path

from orgflow.modules.modules.interface import enforce_route_declarations
from orgflow.system.views import HealthView, SystemInfoView

urlpatterns = [
    path("api/v1/health", HealthView.as_view(), name="health"),
    path("api/v1/system/info", SystemInfoView.as_view(), name="system-info"),
    path("api/v1/", include("orgflow.modules.accounts.urls")),
    path("api/v1/", include("orgflow.modules.organization.urls")),
    path("api/v1/", include("orgflow.modules.people.urls")),
    path("api/v1/", include("orgflow.modules.audit.urls")),
    path("api/v1/", include("orgflow.modules.modules.urls")),
    path("api/v1/", include("orgflow.modules.files.urls")),
    path("api/v1/", include("orgflow.modules.notifications.urls")),
    path("api/v1/", include("orgflow.modules.printing.urls")),
    path("api/v1/", include("orgflow.modules.approvals.urls")),
    path("api/v1/", include("orgflow.modules.leave.urls")),
    path("api/v1/", include("orgflow.modules.hr.urls")),
    path("api/v1/", include("orgflow.modules.attendance.urls")),
    path("api/v1/", include("orgflow.modules.payroll.urls")),
    path("api/v1/", include("orgflow.modules.requisitions.urls")),
    path("api/v1/", include("orgflow.modules.recruitment.urls")),
    path("api/v1/", include("orgflow.modules.performance.urls")),
    path("api/v1/", include("orgflow.modules.training.urls")),
    path("api/v1/", include("orgflow.modules.finance.urls")),
    path("api/v1/", include("orgflow.modules.sales.urls")),
    path("api/v1/", include("orgflow.modules.announcements.urls")),
    path("api/v1/", include("orgflow.modules.messaging.urls")),
    path("api/v1/", include("orgflow.modules.documents.urls")),
    path("api/v1/", include("orgflow.modules.calendar.urls")),
    path("api/v1/", include("orgflow.modules.tasks.urls")),
    path("api/v1/", include("orgflow.modules.projects.urls")),
    path("api/v1/", include("orgflow.modules.forms.urls")),
    path("api/v1/", include("orgflow.modules.jobs.urls")),
]

# Every route must declare its module/feature and access; an undeclared route stops the process.
enforce_route_declarations(urlpatterns)

handler400 = "orgflow.common.errors.handler400"
handler403 = "orgflow.common.errors.handler403"
handler404 = "orgflow.common.errors.handler404"
handler500 = "orgflow.common.errors.handler500"
