/** HR records: the shapes the HR API returns (the generated client types these as loose objects),
 * and the pure helpers that turn a field definition and a stored value into a form draft, a
 * request value and a sentence. Nothing here touches the network or the screen. */

export type FieldTypeKey =
  | "text"
  | "long_text"
  | "number"
  | "decimal"
  | "date"
  | "yes_no"
  | "single_choice"
  | "multi_choice"
  | "email"
  | "phone"
  | "url"
  | "country"
  | "file";

export type FieldOption = { value: string; label: string; retired?: boolean };

export type FieldDef = {
  id: string;
  key: string;
  label: string;
  help_text: string;
  section_id: string;
  field_type: FieldTypeKey;
  options: FieldOption[];
  validation: Record<string, unknown>;
  required: boolean;
  on_onboarding: boolean;
  private: boolean;
  employee_can_edit: boolean;
  is_active: boolean;
  is_system: boolean;
  order: number;
  /** Whether the caller may change the field (profile and definition replies only). */
  editable?: boolean;
};

export type SectionDef = {
  id: string;
  key: string;
  name: string;
  order: number;
  is_active: boolean;
};

export type Definitions = { sections: SectionDef[]; fields: FieldDef[] };

export type FileRef = {
  id: string;
  name: string;
  size: number;
  content_type?: string;
  previewable?: boolean;
  can_download?: boolean;
};

export type ProfileField = FieldDef & {
  value: unknown;
  file?: FileRef | null;
  editable: boolean;
};

export type ProfileSection = { id: string; key: string; name: string; fields: ProfileField[] };

export type Completeness = {
  required: number;
  filled: number;
  missing: string[];
  complete: boolean;
};

/** One gap in a profile: a field, a document type or a check of another module (the salary). */
export type CompletionItem = {
  kind: "field" | "document" | "check";
  key: string;
  label: string;
  /** Who can close the gap: HR, or the employee (requested items and fields they may edit). */
  who: "hr" | "employee";
  requested: boolean;
};

/** Computed by the server; there is no button for it. */
export type Completion = {
  complete: boolean;
  missing: CompletionItem[];
  /** Gaps the viewer may not see by name (private fields and documents). */
  hidden: number;
  filled: number;
  total: number;
  percent: number;
};

export type Profile = {
  employee: { id: string; employee_code: string; full_name: string } | null;
  sections: ProfileSection[];
  completeness: Completeness;
  completion?: Completion;
  can_edit: boolean;
  /** False when the person has no active account: HR fills in and uploads for them. */
  can_sign_in?: boolean;
};

export type RequestItem = {
  id: string;
  kind: "field" | "document";
  key: string;
  label: string;
  satisfied: boolean;
  satisfied_at: string | null;
  /** The field definition (only in the employee's own list). */
  field?: FieldDef;
  document_type?: { id: string; name: string; private: boolean; requires_expiry: boolean };
};

export type ProfileRequest = {
  id: string;
  employee_id: string;
  status: "open" | "completed" | "cancelled";
  note: string;
  requested_by: { id: string; display_name: string } | null;
  created_at: string;
  closed_at: string | null;
  items: RequestItem[];
};

/** How many items of the open requests are still to do. */
export function openItemCount(requests: ProfileRequest[] | null | undefined): number {
  return (requests ?? [])
    .filter((r) => r.status === "open")
    .reduce((sum, r) => sum + r.items.filter((i) => !i.satisfied).length, 0);
}

export type FieldType = {
  type: FieldTypeKey;
  label: string;
  has_options: boolean;
  limits: string[];
};

export type DocumentType = {
  id: string;
  name: string;
  private: boolean;
  requires_expiry: boolean;
  required?: boolean;
  is_active: boolean;
};

export type HrDocument = {
  id: string;
  employee: { id: string; employee_code?: string; full_name?: string };
  document_type: { id: string; name: string; private: boolean };
  title: string;
  issued_on: string | null;
  expires_on: string | null;
  expired: boolean;
  file: FileRef | null;
  created_at: string;
};

export type Person = { id: string; display_name: string };

export type HistoryEvent = {
  id: string;
  kind: string;
  effective_date: string;
  details: Record<string, unknown>;
  created_by: Person | null;
  created_at: string;
};

export type AssigneeRule = "hr" | "line_manager" | "employee" | "specific_user";
export const ASSIGNEE_RULES: AssigneeRule[] = ["hr", "line_manager", "employee", "specific_user"];

export type TaskKind = "manual" | "profile" | "equipment" | "account" | "document" | "settlement";
export const TASK_KINDS: TaskKind[] = ["manual", "equipment", "account", "document", "profile"];
export const EQUIPMENT_KINDS = [
  "laptop",
  "desktop",
  "phone",
  "sim",
  "id_card",
  "access_card",
  "other",
] as const;
export const EQUIPMENT_CONDITIONS = ["new", "good", "used"] as const;

export type Equipment = {
  id: string;
  employee_id: string;
  kind: string;
  make_model: string;
  serial_or_tag: string;
  issued_on: string;
  condition: string;
  note: string;
  returned_on: string | null;
  return_note: string;
  status: "issued" | "returned";
  created_at: string;
};

/** What finished a task, as far as the viewer may see it. */
export type TaskEvidence = {
  equipment?: Equipment | null;
  account_email?: string | null;
  document?: { id: string; title: string; file: FileRef | null } | null;
  file?: FileRef | null;
};

export type OnboardingTask = {
  id: string;
  checklist_id: string;
  employee?: { id: string; employee_code?: string; full_name?: string };
  title: string;
  description: string;
  assignee_rule: AssigneeRule;
  /** Anything but "manual" has no done button: it finishes by itself from evidence. */
  kind?: TaskKind;
  document_type?: { id: string; name: string } | null;
  equipment_kind?: string;
  evidence?: TaskEvidence | null;
  assignee: Person | null;
  due_on: string | null;
  overdue: boolean;
  done_at: string | null;
  done_by: Person | null;
  note: string;
  /** HR closed the task as not needed for this employee (equipment and account tasks). */
  not_needed?: { at: string; by: Person | null; reason: string } | null;
};

export type Checklist = {
  id: string;
  employee: { id: string; employee_code?: string; full_name?: string };
  template_name: string;
  purpose?: "onboarding" | "offboarding";
  status: string;
  started_on: string;
  progress: { done: number; total: number };
  tasks: OnboardingTask[];
};

export type TemplateTask = {
  title: string;
  description: string;
  assignee_rule: AssigneeRule;
  assignee_user: Person | null;
  due_offset_days: number;
  kind?: TaskKind;
  document_type?: { id: string; name: string } | null;
  equipment_kind?: string;
};

export type Template = {
  id: string;
  name: string;
  purpose?: "onboarding" | "offboarding";
  is_active: boolean;
  is_default: boolean;
  tasks: TemplateTask[];
};

// --- values ---------------------------------------------------------------------------------

/** What a form holds for one field while the person edits it. Text-like fields hold a string,
 * yes/no holds true, false or null (not answered), multiple choice holds the chosen values and a
 * file holds the uploaded file (or null). */
export type Draft = string | boolean | string[] | FileRef | null;

export const isFileRef = (value: unknown): value is FileRef =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  typeof (value as FileRef).id === "string";

/** The draft a form starts from for a stored value. */
export function draftOf(field: FieldDef, value: unknown, file?: FileRef | null): Draft {
  switch (field.field_type) {
    case "yes_no":
      return typeof value === "boolean" ? value : null;
    case "multi_choice":
      return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
    case "file":
      return typeof value === "string" && value ? (file ?? { id: value, name: "", size: 0 }) : null;
    default:
      return value === null || value === undefined ? "" : String(value);
  }
}

/** The value to send for a draft: empty drafts clear the field (null). */
export function payloadOf(field: FieldDef, draft: Draft): unknown {
  switch (field.field_type) {
    case "yes_no":
      return typeof draft === "boolean" ? draft : null;
    case "multi_choice":
      return Array.isArray(draft) && draft.length ? draft : null;
    case "file":
      return isFileRef(draft) ? draft.id : null;
    default:
      return typeof draft === "string" && draft.trim() ? draft.trim() : null;
  }
}

/** Whether a draft differs from the one the form started from. */
export function changed(field: FieldDef, before: Draft, after: Draft): boolean {
  const a = payloadOf(field, before);
  const b = payloadOf(field, after);
  return JSON.stringify(a) !== JSON.stringify(b);
}

/** Option labels: the options a person may choose now, plus the retired one they already hold. */
export function choosableOptions(field: FieldDef, current: Draft): FieldOption[] {
  const held = new Set(
    Array.isArray(current) ? current : typeof current === "string" ? [current] : [],
  );
  return field.options.filter((o) => !o.retired || held.has(o.value));
}

export const optionLabel = (field: FieldDef, value: string): string =>
  field.options.find((o) => o.value === value)?.label ?? value;

/** "Unset" test used by the completeness hint and by required checks on the phone. */
export function isBlank(draft: Draft): boolean {
  if (draft === null) return true;
  if (typeof draft === "string") return !draft.trim();
  if (Array.isArray(draft)) return draft.length === 0;
  return false;
}

/** Option value for a typed label: lowercase letters, digits and underscores, unique among
 * ``taken``. The server fixes the pattern `[a-z0-9][a-z0-9_]{0,39}`. */
export function optionValueFor(label: string, taken: Set<string>): string {
  const base =
    label
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 34) || "option";
  let value = /^[a-z0-9]/.test(base) ? base : `o_${base}`;
  let n = 2;
  while (taken.has(value)) {
    value = `${base.slice(0, 34)}_${n}`;
    n += 1;
  }
  return value;
}

/** Server error details keyed `values.<field key>` to a map by field key. */
export function valueErrors(errors: Record<string, string>): Record<string, string> {
  const found: Record<string, string> = {};
  for (const [name, message] of Object.entries(errors))
    if (name.startsWith("values.")) found[name.slice("values.".length)] = message;
  return found;
}

/** The section a draft belongs to, from the definitions (used to place errors in steps). */
export function sectionOfKey(fields: FieldDef[], key: string): string | null {
  return fields.find((f) => f.key === key)?.section_id ?? null;
}

/** A note about an employee (append-only). */
export type EmployeeNote = {
  id: string;
  body: string;
  visibility?: "shared" | "private";
  author: { id: string | null; display_name: string; job_title: string };
  created_at: string;
};

export type NoteRights = { can_read: boolean; can_add: boolean };
