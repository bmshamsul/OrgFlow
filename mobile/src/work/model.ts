/** Shapes and helpers of the Phase 4 screens (requisitions, tasks, projects, forms). The generated
 * client types most nested objects as open records; these are the shapes the server sends. */
import { isFileRef, type Draft, type FieldDef as HrField, type FieldOption } from "../hr/model";

export type Page<T> = { count: number; page: number; page_size: number; results: T[] };
export type Person = { id: string; employee_code?: string; full_name: string };
export type Attachment = { id: string; name: string; size: number };

// --- field definitions (requisition types and forms) ----------------------------------------------

export type FieldDef = {
  key: string;
  label: string;
  type: string;
  required: boolean;
  help: string;
  options: FieldOption[];
  retired: boolean;
};

export const REQUISITION_FIELD_TYPES = [
  "text",
  "long_text",
  "number",
  "decimal",
  "date",
  "single_choice",
  "yes_no",
];
export const FORM_FIELD_TYPES = [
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
  "file",
];
export const isChoice = (type: string): boolean =>
  type === "single_choice" || type === "multi_choice";

export const blankField = (): FieldDef => ({
  key: "",
  label: "",
  type: "text",
  required: false,
  help: "",
  options: [],
  retired: false,
});

/** A definition in the shape the shared HR field input takes. */
export function asHrField(def: FieldDef): HrField {
  return {
    id: def.key,
    key: def.key,
    label: def.label,
    help_text: def.help,
    section_id: "",
    field_type: def.type as HrField["field_type"],
    options: def.options,
    validation: {},
    required: def.required,
    on_onboarding: false,
    private: false,
    employee_can_edit: true,
    is_active: !def.retired,
    is_system: false,
    order: 0,
  };
}

export type Drafts = Record<string, Draft>;

export function draftFrom(defs: FieldDef[], values: Record<string, unknown>): Drafts {
  const draft: Drafts = {};
  for (const def of defs) {
    const stored = values[def.key];
    if (stored === undefined || stored === null) continue;
    if (def.type === "yes_no") draft[def.key] = Boolean(stored);
    else if (def.type === "multi_choice")
      draft[def.key] = Array.isArray(stored) ? stored.map(String) : [];
    else if (def.type === "file") draft[def.key] = { id: String(stored), name: "", size: 0 };
    else draft[def.key] = String(stored);
  }
  return draft;
}

const blank = (value: Draft | undefined): boolean =>
  value === undefined ||
  value === null ||
  (typeof value === "string" && value.trim() === "") ||
  (Array.isArray(value) && value.length === 0);

/** What is sent: answered fields only; retired fields never. */
export function valuesPayload(defs: FieldDef[], draft: Drafts): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const def of defs) {
    if (def.retired) continue;
    const value = draft[def.key];
    if (blank(value) && value !== false) continue;
    out[def.key] = isFileRef(value) ? value.id : typeof value === "string" ? value.trim() : value;
  }
  return out;
}

export const activeFields = (defs: FieldDef[]): FieldDef[] => defs.filter((d) => !d.retired);

// --- requisitions -------------------------------------------------------------------------------------

export const CATEGORIES = ["purchase", "equipment", "resource", "department", "custom"];
export const REQUISITION_STATUSES = [
  "draft",
  "submitted",
  "approved",
  "rejected",
  "cancelled",
  "fulfilled",
];

export type RequisitionType = {
  id: string;
  name: string;
  category: string;
  description: string;
  is_active: boolean;
  amount_required: boolean;
  in_use: boolean;
  fields: FieldDef[];
};

export type Requisition = {
  id: string;
  number: string;
  requisition_type: { id: string; name: string; category: string; amount_required: boolean };
  requester: Person & {
    department: { id: string; name: string } | null;
    branch: { id: string; name: string } | null;
  };
  title: string;
  description: string;
  values: Record<string, unknown>;
  value_rows: { key: string; label: string; value: string }[];
  amount: string | null;
  currency: string;
  needed_by: string | null;
  status: string;
  submitted_at: string | null;
  fulfilled_at: string | null;
  note: string;
  approval_request_id: string | null;
  resubmission_of: string | null;
  created_at: string;
  can_edit: boolean;
  can_cancel: boolean;
  can_resubmit: boolean;
  can_fulfil: boolean;
  attachments?: Attachment[];
  history?: {
    from_status: string;
    to_status: string;
    note: string;
    by: string | null;
    by_name?: string;
    at: string;
  }[];
  comments?: {
    id: string;
    author: string;
    author_name?: string;
    body: string;
    created_at: string;
  }[];
};

// --- tasks ----------------------------------------------------------------------------------------------

export const TASK_STATUSES = ["todo", "in_progress", "blocked", "done", "cancelled"];
export const PRIORITIES = ["low", "normal", "high", "urgent"];
export const TASK_VIEWS = ["today", "upcoming", "overdue", "all", "assigned_by_me", "watching"];

export type Task = {
  id: string;
  title: string;
  status: string;
  priority: string;
  due_on: string | null;
  due_time: string | null;
  is_overdue: boolean;
  completed_at: string | null;
  assignee: Person | null;
  created_by: { id: string; name: string };
  context: { type: string; id: string; label: string } | null;
  checklist_total: number;
  checklist_done: number;
  can_edit: boolean;
  can_progress: boolean;
  created_at: string;
  description?: string;
  watchers?: Person[];
  checklist?: { id?: string; text: string; done: boolean }[];
  comments?: {
    id: string;
    author: { id: string; name: string };
    body: string;
    created_at: string;
  }[];
  attachments?: Attachment[];
};
export type TaskList = { id: string; name: string; position: number; count: number };

// --- projects ---------------------------------------------------------------------------------------------

export const PROJECT_STATUSES = ["planned", "active", "on_hold", "completed", "cancelled"];
export const MEMBER_ROLES = ["manager", "member", "viewer"];
export type Progress = {
  tasks_total: number;
  tasks_done: number;
  tasks_overdue: number;
  milestones_total: number;
  milestones_done: number;
  percent: number;
};
export type Project = {
  id: string;
  code: string;
  name: string;
  status: string;
  owner: Person;
  department: { id: string; name: string } | null;
  start_on: string | null;
  due_on: string | null;
  my_role: string | null;
  member_count: number;
  progress: Progress;
  can_edit: boolean;
  can_manage_members: boolean;
  can_add_tasks: boolean;
  description?: string;
  members?: { employee: Person; role: string }[];
  milestones?: { id: string; name: string; due_on: string | null; done: boolean }[];
};
export type ProjectReport = {
  by_status: { status: string; count: number }[];
  projects: {
    id: string;
    code: string;
    name: string;
    status: string;
    owner: string;
    due_on: string | null;
    tasks_total: number;
    tasks_done: number;
    tasks_overdue: number;
    progress: number;
  }[];
  workload: {
    employee_id: string | null;
    name: string;
    open: number;
    done: number;
    overdue: number;
  }[];
};

// --- forms ---------------------------------------------------------------------------------------------------

export const AUDIENCES = ["everyone", "departments", "branches", "access_levels"];
export type FormDef = {
  id: string;
  name: string;
  description: string;
  audience: string;
  audience_ids: string[];
  is_active: boolean;
  accepts_submissions: boolean;
  requires_approval: boolean;
  fields: FieldDef[];
  submission_count?: number;
};
export type OpenForm = {
  id: string;
  name: string;
  description: string;
  requires_approval: boolean;
  fields: FieldDef[];
};
export type Submission = {
  id: string;
  form: { id: string; name: string };
  submitter: { id: string; name: string; employee_code: string };
  department: { id: string; name: string } | null;
  branch: { id: string; name: string } | null;
  status: string;
  approval_request_id: string | null;
  created_at: string;
  can_cancel: boolean;
  answers?: { key: string; label: string; type: string; value: unknown }[];
  attachments?: Attachment[];
};

/** A submission of a form without approval is simply sent; only one with a request waits. */
export const submissionStatus = (s: {
  status: string;
  approval_request_id: string | null;
}): string => (s.status === "submitted" && !s.approval_request_id ? "sent" : s.status);

export const money = (amount: string | null, currency: string): string =>
  amount === null
    ? ""
    : `${currency ? `${currency} ` : ""}${Number(amount).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const savedValues = (fields: FieldDef[]): Record<string, ReadonlySet<string>> =>
  Object.fromEntries(fields.map((f) => [f.key, new Set(f.options.map((o) => o.value))]));
