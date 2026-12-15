"""Audit action codes (authorization-model.md section 7 and conceptual-data-model.md section 6).

Codes are ``<entity>.<verb>`` in lowercase with underscores. ``KNOWN_ACTIONS`` documents the codes
in use. ``record`` accepts any well-formed code, so a module can add codes for its own features; a
module adding a code also adds it here (reviewed change).
"""

import re

ACTION_CODE = re.compile(r"[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+")

_ENTRIES: tuple[tuple[str, str], ...] = (
    # Roles and assignments (P1-F)
    ("role.create", "A role was created."),
    ("role.update", "A role's name, description or permissions changed."),
    ("role.deactivate", "A role was deactivated."),
    ("role.reactivate", "A role was reactivated."),
    ("role.delete", "A role was deleted (only when unassigned)."),
    ("role_assignment.add", "A role was assigned to a user."),
    ("role_assignment.remove", "A role assignment was removed."),
    ("role_assignment_target.add", "An access target was added to a role assignment."),
    ("role_assignment_target.remove", "An access target was removed from a role assignment."),
    # Users and sessions (P1-E, P1-F)
    ("user.create", "A user account was created."),
    ("user.update", "A user account was changed."),
    ("user.activate", "A user account was activated."),
    ("user.deactivate", "A user account was deactivated."),
    ("user.link_employee", "A user account was linked to or unlinked from an employee."),
    ("user.reset_password", "An administrator reset a user's password."),
    ("user.change_password", "A user changed their own password."),
    ("user.reset_password_self", "A user reset their password through the emailed link."),
    ("session.revoke_all", "All sessions and tokens of a user were revoked."),
    (
        "token.reuse_detected",
        "A rotated refresh token was presented again; its family was revoked.",
    ),
    # Module configuration (P1-G)
    ("module.enable", "A module was enabled."),
    ("module.disable", "A module was disabled."),
    ("feature.enable", "A feature was enabled."),
    ("feature.disable", "A feature was disabled."),
    # Organization and people (P1-D)
    ("organization.create", "The organization was set up."),
    ("organization.update", "The organization profile or settings changed."),
    ("department.create", "A department was created."),
    ("department.update", "A department was changed."),
    ("department.deactivate", "A department was deactivated."),
    ("department.reactivate", "A department was reactivated."),
    ("branch.create", "A branch was created."),
    ("branch.update", "A branch was changed."),
    ("branch.deactivate", "A branch was deactivated."),
    ("branch.reactivate", "A branch was reactivated."),
    ("employee.create", "An employee record was created."),
    ("employee.update", "An employee record was changed."),
    ("employee.deactivate", "An employee record was deactivated."),
    ("employee.reactivate", "An employee record was reactivated."),
    ("employee.transfer", "An employee's primary department or branch changed."),
    ("job_title.create", "A job title was used for the first time and added to the list."),
    # Files (P2-A)
    ("file.upload", "A file was uploaded for a registered purpose."),
    ("file.purge", "An upload that was never attached to a record was deleted."),
    # Approvals (P2-A)
    ("approval_workflow.create", "A default approval workflow was created on first use."),
    ("approval_workflow.update", "An approval workflow's levels or switch changed."),
    ("approval.submit", "A record was submitted for approval."),
    ("approval.resubmit", "A rejected request was submitted again as a new request."),
    ("approval.level_open", "An approval level opened and its approvers were resolved."),
    ("approval.approve", "An approver approved a level."),
    ("approval.reject", "An approver rejected the request."),
    ("approval.cancel", "An open request was withdrawn."),
    ("approval.block", "A level had no approver; the request is blocked."),
    (
        "approval.reroute",
        "An approver's pending steps were re-resolved (account deactivated, or on leave).",
    ),
    ("approval.comment", "A comment was added to a request."),
    # Leave (P2-A)
    ("leave_type.create", "A leave type was created."),
    ("leave_type.update", "A leave type was changed."),
    ("leave_type.delete", "An unused leave type was deleted."),
    ("holiday.create", "A holiday was added."),
    ("holiday.update", "A holiday was changed."),
    ("holiday.delete", "A holiday was removed."),
    ("leave_application.create", "A leave application was submitted."),
    ("leave_application.approve", "A leave application was approved."),
    ("leave_application.reject", "A leave application was rejected."),
    ("leave_application.cancel", "A leave application was cancelled."),
    ("leave_balance.adjust", "A leave balance was adjusted by hand."),
    # HR records (P2-B)
    ("hr_section.create", "An HR profile section was added."),
    ("hr_section.update", "An HR profile section was renamed, activated or deactivated."),
    ("hr_section.delete", "An empty HR profile section was deleted."),
    ("hr_section.reorder", "The order of the HR profile sections changed."),
    ("hr_field.create", "An HR profile field was added."),
    ("hr_field.update", "An HR profile field's settings or options changed."),
    ("hr_field.delete", "An HR profile field without values was deleted."),
    ("hr_field.reorder", "The order of the fields in an HR section changed."),
    ("hr_profile.update", "HR profile values of an employee changed (private values masked)."),
    ("hr_document_type.create", "An HR document type was added."),
    ("hr_document_type.update", "An HR document type was changed."),
    ("hr_document_type.delete", "An unused HR document type was deleted."),
    ("hr_document.create", "A document was added to an employee's file."),
    ("hr_document.update", "An employee document's title or dates changed."),
    ("hr_document.delete", "A document was removed from an employee's file."),
    ("employment_event.create", "A note or confirmation was added to the employment history."),
    ("onboarding_template.create", "An onboarding template was added."),
    ("onboarding_template.update", "An onboarding template was changed."),
    ("onboarding_template.delete", "An onboarding template was deleted."),
    ("onboarding_checklist.start", "An onboarding checklist was started for an employee."),
    ("onboarding_checklist.complete", "All tasks of an onboarding checklist are done."),
    ("onboarding_checklist.reopen", "A finished onboarding checklist has open tasks again."),
    ("onboarding_checklist.cancel", "An onboarding checklist was cancelled."),
    ("onboarding_task.update", "An onboarding task was marked done or not done, or noted."),
    # Attendance (P2-D). Routine check-ins and check-outs are not audited: the record is the trail.
    ("attendance_record.manual", "An attendance record was added on behalf of an employee."),
    ("job.retry", "A failed background job was queued again."),
    ("attendance_record.auto_close", "An open check-in was closed automatically (incomplete)."),
    ("attendance_correction.create", "An attendance correction was requested."),
    ("attendance_correction.approve", "An attendance correction was approved and applied."),
    ("attendance_correction.reject", "An attendance correction was rejected."),
    ("attendance_correction.cancel", "An attendance correction was withdrawn."),
    ("attendance_shift.create", "A shift was created."),
    ("attendance_shift.update", "A shift was changed."),
    ("attendance_shift.delete", "An unused shift was deleted."),
    ("attendance_shift_assignment.create", "An employee was given a shift."),
    ("attendance_shift_assignment.update", "A shift assignment was ended or changed."),
    ("attendance_shift_assignment.delete", "A shift assignment that had not started was removed."),
    ("attendance_settings.update", "Attendance settings changed."),
    ("attendance_geofence.set", "The check-in area of a branch was set or changed."),
    ("attendance_geofence.remove", "The check-in area of a branch was removed."),
)

KNOWN_ACTIONS: dict[str, str] = dict(_ENTRIES)
