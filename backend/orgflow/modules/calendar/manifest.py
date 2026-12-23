from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

# Calendar (Phase 7, CAL-01..05). Personal calendars, an organization calendar, department
# calendars, events with simple repetition, invitations and reminders. Holidays and approved leave
# (Leave) and task due dates (Tasks) are shown on the calendar when those modules are on; Calendar
# asks them through providers they register and never imports them. Times are stored in UTC and
# shown in the organization's time zone.
MANIFEST = ModuleManifest(
    key="calendar",
    kind="optional",
    name="Calendar",
    description="Events, invitations and reminders on personal, department and organization "
    "calendars.",
    requires=("people",),
    optional=("tasks", "leave"),
    consumes={"notifications": (), "jobs": (), "audit": ()},
    features=(
        FeatureSpec("events", "Events"),
        FeatureSpec("invitations", "Invitations", requires_features=("calendar.events",)),
    ),
    permissions=(
        PermissionSpec(
            "calendar.event.create",
            "Make events on your own calendar and invite people to them.",
            label="Make own events",
        ),
        PermissionSpec(
            "calendar.organization.manage",
            "Make and change events on the company calendar.",
            label="Manage the company calendar",
        ),
        PermissionSpec(
            "calendar.department.manage",
            "Make and change events on the calendars of the departments in reach.",
            label="Manage department calendars",
        ),
    ),
)
