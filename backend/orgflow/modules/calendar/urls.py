from django.urls import path

from orgflow.modules.calendar import api

urlpatterns = [
    path("calendar/events", api.EventListView.as_view(), name="calendar-events"),
    path("calendar/invitations", api.InvitationListView.as_view(), name="calendar-invitations"),
    path("calendar/people", api.PeopleView.as_view(), name="calendar-people"),
    path("calendar/export.ics", api.ExportView.as_view(), name="calendar-export"),
    path("calendar/events/<str:event_id>", api.EventDetailView.as_view(), name="calendar-event"),
    path(
        "calendar/events/<str:event_id>/invitees",
        api.InviteView.as_view(),
        name="calendar-event-invitees",
    ),
    path(
        "calendar/events/<str:event_id>/invitees/<str:user_id>",
        api.InviteeView.as_view(),
        name="calendar-event-invitee",
    ),
    path(
        "calendar/events/<str:event_id>/respond",
        api.RespondView.as_view(),
        name="calendar-event-respond",
    ),
]
