"""HR records: configurable profile fields and their values, document types and documents,
employment history and onboarding checklists. Private: other modules use
``orgflow.modules.hr.interface``.

Profile fields are data, not columns (PO decision 2026-12-14): the administrator defines sections
and fields (type, required, shown at onboarding, private, editable by the employee) and the values
live in one JSON column per employee and field, validated by the field's type on the server.
"""

from django.db import models
from django.db.models.functions import Length, Lower

from orgflow.common.models import BaseModel

FIELD_TYPES = (
    "text",
    "long_text",
    "number",
    "decimal",
    "date",
    "yes_no",
    "single_choice",
    "multi_choice",
    "email",
    "phone",
    "url",
    "country",
    "file",
)


class HrFieldSection(BaseModel):
    key = models.SlugField(max_length=50, unique=True, allow_unicode=False)
    name = models.CharField(max_length=100)
    order = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)
    is_system = models.BooleanField(default=False)

    class Meta:
        ordering = ("order", "name", "id")
        constraints = [models.UniqueConstraint(Lower("name"), name="uniq_hrsection_name")]


class HrField(BaseModel):
    key = models.CharField(max_length=50, unique=True)  # immutable
    label = models.CharField(max_length=100)
    help_text = models.CharField(max_length=300, blank=True, default="")
    section = models.ForeignKey(HrFieldSection, on_delete=models.PROTECT, related_name="fields")
    field_type = models.CharField(max_length=15)
    # Choices: [{"value": "female", "label": "Female", "retired": false}, ...]
    options = models.JSONField(default=list, blank=True)
    # Simple limits: min_length/max_length (text) or min/max (number, decimal).
    validation = models.JSONField(default=dict, blank=True)
    required = models.BooleanField(default=False)
    on_onboarding = models.BooleanField(default=False)
    private = models.BooleanField(default=False)
    employee_can_edit = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    is_system = models.BooleanField(default=False)
    order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ("order", "label", "id")
        constraints = [
            models.CheckConstraint(
                condition=models.Q(field_type__in=FIELD_TYPES), name="chk_hrfield_type"
            ),
            models.UniqueConstraint(Lower("label"), name="uniq_hrfield_label"),
        ]


class HrFieldValue(BaseModel):
    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="hr_values"
    )
    field = models.ForeignKey(HrField, on_delete=models.PROTECT, related_name="values")
    value = models.JSONField(null=True)
    updated_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["employee", "field"], name="uniq_hrvalue_employee_field"
            )
        ]
        indexes = [models.Index(fields=["field"], name="idx_hrvalue_field")]


class HrDocumentType(BaseModel):
    name = models.CharField(max_length=100)
    private = models.BooleanField(default=False)
    requires_expiry = models.BooleanField(default=False)
    # Every active employee is expected to have a document of this type; the profile is not
    # complete without it (computed, see completion.py).
    required = models.BooleanField(default=False, db_default=False)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("name", "id")
        constraints = [models.UniqueConstraint(Lower("name"), name="uniq_hrdoctype_name")]


class EmployeeDocument(BaseModel):
    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="hr_documents"
    )
    document_type = models.ForeignKey(
        HrDocumentType, on_delete=models.PROTECT, related_name="documents"
    )
    title = models.CharField(max_length=150)
    file_id = models.UUIDField()  # files purpose hr.document; linked to this row
    issued_on = models.DateField(null=True, blank=True)
    expires_on = models.DateField(null=True, blank=True)
    uploaded_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("-created_at", "id")
        indexes = [
            models.Index(fields=["employee", "is_active"], name="idx_hrdoc_employee"),
            models.Index(fields=["expires_on"], name="idx_hrdoc_expires"),
        ]


class EmploymentEvent(BaseModel):
    class Kind(models.TextChoices):
        JOINED = "joined", "Joined"
        TRANSFER = "transfer", "Transfer"
        MANAGER_CHANGE = "manager_change", "Reporting line change"
        JOB_TITLE_CHANGE = "job_title_change", "Job title change"
        STATUS_CHANGE = "status_change", "Status change"
        CONFIRMATION = "confirmation", "Confirmation"
        NOTE = "note", "Note"

    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="employment_events"
    )
    kind = models.CharField(max_length=20, choices=Kind.choices)
    effective_date = models.DateField()
    details = models.JSONField(default=dict, blank=True)
    created_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ("-effective_date", "-created_at", "-id")
        indexes = [models.Index(fields=["employee", "effective_date"], name="idx_hrevent_employee")]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(
                    kind__in=[
                        "joined",
                        "transfer",
                        "manager_change",
                        "job_title_change",
                        "status_change",
                        "confirmation",
                        "note",
                    ]
                ),
                name="chk_hrevent_kind",
            )
        ]


class OnboardingTemplate(BaseModel):
    name = models.CharField(max_length=100)
    purpose = models.CharField(max_length=11, default="onboarding", db_default="onboarding")
    is_active = models.BooleanField(default=True)
    # The template started automatically for every new employee (at most one).
    is_default = models.BooleanField(default=False)

    class Meta:
        ordering = ("name", "id")
        constraints = [
            models.UniqueConstraint(Lower("name"), name="uniq_onbtemplate_name"),
            models.UniqueConstraint(
                fields=["is_default"],
                condition=models.Q(is_default=True),
                name="uniq_onbtemplate_default",
            ),
        ]


ASSIGNEE_RULES = ("hr", "line_manager", "employee", "specific_user")
# ``manual``: done with a completion note (and an optional file). The other kinds finish by
# themselves from evidence and have no done button:
# ``profile``: the employee's profile is complete; ``equipment``: equipment is recorded for the
# employee; ``account``: the employee has an active sign-in account; ``document``: a document of
# the task's type exists for the employee.
# ``settlement`` (offboarding only): the employee's final settlement is approved or paid.
# In an offboarding checklist ``equipment`` is done when nothing is left unreturned and ``account``
# when the sign-in account is inactive (the same kinds, read the other way round).
TASK_KINDS = ("manual", "profile", "equipment", "account", "document", "settlement")
AUTOMATIC_KINDS = ("profile", "equipment", "account", "document", "settlement")
PURPOSES = ("onboarding", "offboarding")
EQUIPMENT_KINDS = ("laptop", "desktop", "phone", "sim", "id_card", "access_card", "other")
EQUIPMENT_CONDITIONS = ("new", "good", "used")


class OnboardingTaskTemplate(BaseModel):
    template = models.ForeignKey(OnboardingTemplate, on_delete=models.CASCADE, related_name="tasks")
    order = models.PositiveIntegerField(default=0)
    title = models.CharField(max_length=150)
    description = models.CharField(max_length=500, blank=True, default="")
    assignee_rule = models.CharField(max_length=15)
    kind = models.CharField(max_length=10, default="manual", db_default="manual")
    # kind "document": the type that finishes the task; kind "equipment": the equipment kind
    # that finishes it (empty: any equipment).
    document_type = models.ForeignKey(
        "hr.HrDocumentType", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    equipment_kind = models.CharField(max_length=12, blank=True, default="", db_default="")
    assignee_user = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    due_offset_days = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ("order", "id")
        constraints = [
            models.CheckConstraint(
                condition=models.Q(assignee_rule__in=list(ASSIGNEE_RULES)),
                name="chk_onbtasktemplate_rule",
            ),
            models.CheckConstraint(
                condition=models.Q(kind__in=list(TASK_KINDS)), name="chk_onbtasktemplate_kind"
            ),
        ]


class OnboardingChecklist(BaseModel):
    class Status(models.TextChoices):
        IN_PROGRESS = "in_progress", "In progress"
        COMPLETE = "complete", "Complete"
        CANCELLED = "cancelled", "Cancelled"

    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="onboarding_checklists"
    )
    template = models.ForeignKey(
        OnboardingTemplate, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    template_name = models.CharField(max_length=100)  # snapshot: the template may change later
    purpose = models.CharField(max_length=11, default="onboarding", db_default="onboarding")
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.IN_PROGRESS)
    started_on = models.DateField()
    started_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [models.Index(fields=["employee", "status"], name="idx_onbchecklist_employee")]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(status__in=["in_progress", "complete", "cancelled"]),
                name="chk_onbchecklist_status",
            ),
            models.UniqueConstraint(
                fields=["employee", "template"],
                condition=models.Q(status="in_progress"),
                name="uniq_onbchecklist_open",
            ),
        ]


class OnboardingTask(BaseModel):
    checklist = models.ForeignKey(
        OnboardingChecklist, on_delete=models.CASCADE, related_name="tasks"
    )
    order = models.PositiveIntegerField(default=0)
    title = models.CharField(max_length=150)
    description = models.CharField(max_length=500, blank=True, default="")
    assignee_rule = models.CharField(max_length=15)
    kind = models.CharField(max_length=10, default="manual", db_default="manual")
    document_type = models.ForeignKey(
        "hr.HrDocumentType", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    equipment_kind = models.CharField(max_length=12, blank=True, default="", db_default="")
    # Evidence of a manual task: the file attached when it was marked done (files purpose
    # hr.onboarding_evidence, linked to this task).
    done_file_id = models.UUIDField(null=True, blank=True)
    # Resolved when the checklist starts (line manager, specific user, the employee's account).
    # Empty means "the people who manage onboarding for this employee".
    assignee_user = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    due_on = models.DateField(null=True, blank=True)
    done_at = models.DateTimeField(null=True, blank=True)
    done_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    note = models.CharField(max_length=500, blank=True, default="")
    # An equipment or account task HR closed as "not needed for this employee": done_at is set
    # too, so the checklist can finish; the automatic settling leaves such a task alone.
    waived_at = models.DateTimeField(null=True, blank=True)
    waived_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    waive_reason = models.CharField(max_length=500, blank=True, default="", db_default="")
    # Reminders already sent (the due-soon notice once; the overdue notice once a day, at most 3).
    due_reminded_on = models.DateField(null=True, blank=True)
    overdue_reminders = models.PositiveSmallIntegerField(default=0, db_default=0)
    overdue_reminded_on = models.DateField(null=True, blank=True)

    class Meta:
        ordering = ("order", "id")
        indexes = [models.Index(fields=["assignee_user", "done_at"], name="idx_onbtask_assignee")]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(kind__in=list(TASK_KINDS)), name="chk_onbtask_kind"
            )
        ]


class DocumentExpiryReminder(BaseModel):
    """A reminder already sent: one per document, expiry date and bucket (30 or 7 days), so a
    renewed document (new expiry date) is reminded again and nothing is sent twice."""

    document = models.ForeignKey(
        EmployeeDocument, on_delete=models.CASCADE, related_name="expiry_reminders"
    )
    expires_on = models.DateField()
    bucket = models.PositiveSmallIntegerField()
    sent_on = models.DateField()

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["document", "expires_on", "bucket"], name="uniq_docexpiry_reminder"
            )
        ]


class ProfileRequest(BaseModel):
    """HR asks an employee to fill profile fields and upload documents. It closes by itself when
    every item is satisfied (a value exists, a document of the type exists)."""

    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="profile_requests"
    )
    requested_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    note = models.CharField(max_length=500, blank=True, default="")
    closed_at = models.DateTimeField(null=True, blank=True)
    # "completed" (every item satisfied) or "cancelled"; empty while open.
    closed_reason = models.CharField(max_length=10, blank=True, default="")

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [models.Index(fields=["employee", "closed_at"], name="idx_profreq_employee")]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(closed_reason__in=["", "completed", "cancelled"]),
                name="chk_profreq_reason",
            )
        ]


class ProfileRequestItem(BaseModel):
    class Kind(models.TextChoices):
        FIELD = "field", "Field"
        DOCUMENT = "document", "Document"

    request = models.ForeignKey(ProfileRequest, on_delete=models.CASCADE, related_name="items")
    kind = models.CharField(max_length=10, choices=Kind.choices)
    field = models.ForeignKey(
        HrField, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    document_type = models.ForeignKey(
        HrDocumentType, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    satisfied_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("kind", "created_at", "id")
        constraints = [
            models.CheckConstraint(
                condition=(
                    models.Q(kind="field", field__isnull=False, document_type__isnull=True)
                    | models.Q(kind="document", field__isnull=True, document_type__isnull=False)
                ),
                name="chk_profreqitem_target",
            ),
            models.UniqueConstraint(
                fields=["request", "field"],
                condition=models.Q(field__isnull=False),
                name="uniq_profreqitem_field",
            ),
            models.UniqueConstraint(
                fields=["request", "document_type"],
                condition=models.Q(document_type__isnull=False),
                name="uniq_profreqitem_doctype",
            ),
        ]


class EmployeeEquipment(BaseModel):
    """Equipment issued to an employee (laptop, phone, access card ...). A serial number or asset
    tag is issued to one person at a time: unique among the records not yet returned."""

    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="hr_equipment"
    )
    kind = models.CharField(max_length=12)
    make_model = models.CharField(max_length=150)
    serial_or_tag = models.CharField(max_length=100)
    issued_on = models.DateField()
    condition = models.CharField(max_length=5, default="good")
    note = models.CharField(max_length=500, blank=True, default="")
    returned_on = models.DateField(null=True, blank=True)
    return_note = models.CharField(max_length=500, blank=True, default="")
    created_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ("-issued_on", "-created_at", "id")
        indexes = [models.Index(fields=["employee", "returned_on"], name="idx_hrequip_employee")]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(kind__in=list(EQUIPMENT_KINDS)), name="chk_hrequip_kind"
            ),
            models.CheckConstraint(
                condition=models.Q(condition__in=list(EQUIPMENT_CONDITIONS)),
                name="chk_hrequip_condition",
            ),
            models.UniqueConstraint(
                Lower("serial_or_tag"),
                condition=models.Q(returned_on__isnull=True),
                name="uniq_hrequip_issued_serial",
            ),
        ]


class EmployeeNote(BaseModel):
    """A note about an employee, written by HR or by someone above them in the reporting line
    (PO decision 2026-12-21 08:52). Append-only: never edited or deleted, and the runtime
    database role may only read and add rows (migration hr.0008). The author's name is kept as
    written so the record stays readable if the account changes."""

    class Visibility(models.TextChoices):
        SHARED = "shared", "Shared"
        PRIVATE = "private", "Only me"

    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="hr_notes"
    )
    author = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    author_name = models.CharField(max_length=200)
    author_job_title = models.CharField(max_length=200, blank=True, default="")
    body = models.TextField()
    # "shared": HR with the right and the people above the employee. "private": only the author.
    visibility = models.CharField(
        max_length=10, choices=Visibility.choices, default=Visibility.SHARED
    )

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [models.Index(fields=["employee", "-created_at"], name="idx_hrnote_employee")]
        constraints = [
            models.CheckConstraint(
                condition=models.lookups.GreaterThanOrEqual(Length("body"), 1)
                & models.lookups.LessThanOrEqual(Length("body"), 2000),
                name="chk_hrnote_body_length",
            )
        ]


class HrExitType(BaseModel):
    """A way employment ends (resignation, termination, ...). HR keeps the list; Payroll's final
    settlement settings refer to ``key`` (for example which types are paid gratuity)."""

    key = models.CharField(max_length=40)
    name = models.CharField(max_length=80)
    order = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("order", "name", "id")
        constraints = [
            models.UniqueConstraint(fields=["key"], name="uniq_hrexittype_key"),
            models.UniqueConstraint(Lower("name"), name="uniq_hrexittype_name"),
        ]


class EmployeeExit(BaseModel):
    """One employee's exit: when notice was given, the last working day, and the private reason
    and interview notes (only with ``hr.private.view``). Employment ends on the last working day
    (``ended_at`` is set when the people service deactivated the employee)."""

    class Status(models.TextChoices):
        PLANNED = "planned", "Planned"
        ENDED = "ended", "Employment ended"
        CANCELLED = "cancelled", "Cancelled"

    employee = models.ForeignKey("people.Employee", on_delete=models.PROTECT, related_name="exits")
    exit_type = models.ForeignKey(HrExitType, on_delete=models.PROTECT, related_name="+")
    notice_given_on = models.DateField(null=True, blank=True)
    last_working_day = models.DateField()
    reason = models.CharField(max_length=1000, blank=True, default="")
    rehire_eligible = models.BooleanField(null=True, blank=True)
    interview_notes = models.CharField(max_length=4000, blank=True, default="")
    deactivate_account = models.BooleanField(default=True)
    replacement_manager = models.ForeignKey(
        "people.Employee", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PLANNED)
    ended_at = models.DateTimeField(null=True, blank=True)
    account_deactivated_at = models.DateTimeField(null=True, blank=True)
    checklist_id = models.UUIDField(null=True, blank=True)
    started_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ("-created_at", "id")
        indexes = [models.Index(fields=["status", "last_working_day"], name="idx_exit_status_day")]
        constraints = [
            models.UniqueConstraint(
                fields=["employee"],
                condition=models.Q(status__in=["planned", "ended"]),
                name="uniq_exit_one_per_employee",
            ),
            models.CheckConstraint(
                condition=models.Q(status__in=["planned", "ended", "cancelled"]),
                name="chk_exit_status",
            ),
        ]
