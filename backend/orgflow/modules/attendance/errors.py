"""Attendance errors with stable codes (api-standards.md 9)."""

from orgflow.common.errors import Conflict, PermissionDenied


class AlreadyCheckedIn(Conflict):
    code = "ALREADY_CHECKED_IN"
    default_message = "You are already checked in. Check out first."


class NotCheckedIn(Conflict):
    code = "NOT_CHECKED_IN"
    default_message = "You are not checked in."


class RecordOverlaps(Conflict):
    code = "RECORD_OVERLAPS"
    default_message = (
        "This overlaps attendance already recorded. Ask for a correction of that day instead."
    )


class WebCheckinDisabled(PermissionDenied):
    code = "WEB_CHECKIN_DISABLED"
    default_message = "Check-in from the web is not switched on. Use the mobile app."


class SelfRecord(PermissionDenied):
    code = "SELF_RECORD"
    default_message = (
        "You cannot add attendance records for yourself. Ask for a correction, "
        "which someone else approves."
    )
