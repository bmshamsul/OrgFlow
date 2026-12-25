/** Shapes, loaders and value helpers shared by the HR screens (settings, profile, add employee). */
import {
  hrDocumentTypesList,
  hrEmployeeRequestsList,
  hrFieldsList,
  hrFieldTypesList,
  hrMyRequestsList,
  hrOnboardingTemplatesList,
  type Me,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";

import { call } from "./api";
import { can, featureOn, moduleOn } from "./permissions";
import { useSession } from "./session";

/** The API types many nested objects as free-form maps; these are the shapes it really sends. */
export type HrOption = { value: string; label: string; retired?: boolean };
export type HrFieldDef = {
  id: string;
  key: string;
  label: string;
  help_text: string;
  section_id: string;
  field_type: string;
  options: HrOption[];
  validation: Record<string, unknown>;
  required: boolean;
  on_onboarding: boolean;
  private: boolean;
  employee_can_edit: boolean;
  is_active: boolean;
  is_system: boolean;
  order: number;
  editable?: boolean;
};
export type HrSectionDef = {
  id: string;
  key: string;
  name: string;
  order: number;
  is_active: boolean;
};
export type HrDefinitionSet = { sections: HrSectionDef[]; fields: HrFieldDef[] };
export type StoredFile = { id: string; name: string; size: number };
export type ProfileItem = HrFieldDef & {
  editable: boolean;
  value: unknown;
  file?: StoredFile | null;
};
export type ProfileSectionData = { id: string; key: string; name: string; fields: ProfileItem[] };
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
export type HrProfileData = {
  employee: { id: string; employee_code: string; full_name: string } | null;
  sections: ProfileSectionData[];
  completeness: { required: number; filled: number; missing: string[]; complete: boolean };
  completion: Completion;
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
  field?: HrFieldDef;
  document_type?: { id: string; name: string; private: boolean; requires_expiry: boolean };
};
export type ProfileRequestRow = {
  id: string;
  employee_id: string;
  status: "open" | "completed" | "cancelled";
  note: string;
  requested_by: PersonLabel | null;
  created_at: string;
  closed_at: string | null;
  items: RequestItem[];
};
export type PersonLabel = { id: string; display_name: string };
export type HrDocumentRow = {
  id: string;
  title: string;
  document_type: { id: string; name: string; private: boolean };
  issued_on: string | null;
  expires_on: string | null;
  expired: boolean;
  file: StoredFile | null;
  created_at: string;
};
export type HrEventRow = {
  id: string;
  kind: string;
  effective_date: string;
  details: Record<string, string | undefined>;
  created_by: PersonLabel | null;
  created_at: string;
};
export type HrTaskKind = "manual" | "profile" | "equipment" | "account" | "document" | "settlement";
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
export type HrEquipment = {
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
export type HrTaskEvidence = {
  equipment?: HrEquipment | null;
  account_email?: string | null;
  document?: {
    id: string;
    title: string;
    file: (StoredFile & { previewable?: boolean }) | null;
  } | null;
  file?: StoredFile | null;
};
export type HrTaskRow = {
  id: string;
  checklist_id: string;
  title: string;
  description: string;
  assignee_rule: string;
  /** Anything but "manual" has no done button: it finishes by itself from evidence. */
  kind?: HrTaskKind;
  document_type?: { id: string; name: string } | null;
  equipment_kind?: string;
  /** What finished the task, as far as the viewer may see it. */
  evidence?: HrTaskEvidence | null;
  assignee: PersonLabel | null;
  due_on: string | null;
  overdue: boolean;
  done_at: string | null;
  done_by: PersonLabel | null;
  note: string;
  /** HR closed the task as not needed for this employee (equipment and account tasks). */
  not_needed?: { at: string; by: PersonLabel | null; reason: string } | null;
  employee?: { id: string; employee_code?: string; full_name?: string };
};
export type HrChecklist = {
  id: string;
  employee: { id: string; full_name: string };
  template_name: string;
  purpose?: "onboarding" | "offboarding";
  status: string;
  started_on: string;
  progress: { done: number; total: number };
  tasks: HrTaskRow[];
};
export type HrTemplateTask = {
  title: string;
  description: string;
  assignee_rule: string;
  assignee_user: PersonLabel | null;
  due_offset_days: number;
  kind?: HrTaskKind;
  document_type?: { id: string; name: string } | null;
  equipment_kind?: string;
};
export type HrTemplate = {
  id: string;
  name: string;
  purpose?: "onboarding" | "offboarding";
  is_active: boolean;
  is_default: boolean;
  tasks: HrTemplateTask[];
};
export type HrDocType = {
  id: string;
  name: string;
  private: boolean;
  requires_expiry: boolean;
  required?: boolean;
  is_active: boolean;
};
export type HrFieldTypeInfo = {
  type: string;
  label: string;
  has_options: boolean;
  limits: string[];
};

export function as<T>(value: unknown): T {
  return value as T;
}

// --- availability ---------------------------------------------------------------------------------

export function hrOn(me: Me | null | undefined, feature?: string): boolean {
  return moduleOn(me, "hr") && (feature ? featureOn(me, "hr", feature) : true);
}

/** Module, feature and permission together (visibility only; the server enforces each call). */
export function hrAllowed(
  me: Me | null | undefined,
  feature: string,
  permission?: string,
): boolean {
  return hrOn(me, feature) && (permission ? can(me, permission) : true);
}

export function useHrOn(feature?: string): boolean {
  const { me } = useSession();
  return hrOn(me, feature);
}

// --- loaders --------------------------------------------------------------------------------------

export function useFieldTypes(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["hr", "field-types"],
    staleTime: 300_000,
    queryFn: (): Promise<HrFieldTypeInfo[]> => call(hrFieldTypesList()),
  });
}

/** Open requests HR made to the signed-in person. */
export function useMyRequests(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["hr", "requests", "me"],
    retry: false,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<ProfileRequestRow[]> =>
      as<ProfileRequestRow[]>(await call(hrMyRequestsList())),
  });
}

/** Requests made to one employee (HR's view, newest first). */
export function useEmployeeRequests(employeeId: string, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["hr", "requests", employeeId],
    retry: false,
    queryFn: async (): Promise<ProfileRequestRow[]> =>
      as<ProfileRequestRow[]>(
        await call(hrEmployeeRequestsList({ path: { employee_id: employeeId } })),
      ),
  });
}

/** How many items of the open requests are still to do. */
export function openItemCount(requests: ProfileRequestRow[] | undefined): number {
  return (requests ?? [])
    .filter((r) => r.status === "open")
    .reduce((sum, r) => sum + r.items.filter((i) => !i.satisfied).length, 0);
}

export function useHrDefinitions(enabled = true, includeInactive = false) {
  return useQuery({
    enabled,
    queryKey: ["hr", "definitions", { includeInactive }],
    queryFn: async (): Promise<HrDefinitionSet> =>
      as<HrDefinitionSet>(
        await call(hrFieldsList({ query: { include_inactive: includeInactive || undefined } })),
      ),
  });
}

/** The fields asked when adding an employee (only the ones the caller may fill in). */
export function useOnboardingFields(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["hr", "onboarding-fields"],
    queryFn: async (): Promise<HrDefinitionSet> =>
      as<HrDefinitionSet>(await call(hrFieldsList({ query: { onboarding: true } }))),
  });
}

export function useDocumentTypes(enabled = true, includeInactive = false) {
  return useQuery({
    enabled,
    queryKey: ["hr", "document-types", { includeInactive }],
    queryFn: async (): Promise<HrDocType[]> =>
      as<HrDocType[]>(
        await call(
          hrDocumentTypesList({ query: { include_inactive: includeInactive || undefined } }),
        ),
      ),
  });
}

export function useTemplates(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["hr", "templates"],
    queryFn: async (): Promise<HrTemplate[]> =>
      as<HrTemplate[]>(await call(hrOnboardingTemplatesList())),
  });
}

// --- values ---------------------------------------------------------------------------------------

/** A draft value as held by the form controls: strings for text-like inputs, booleans for yes/no,
 * string lists for several choices, a stored file for files. */
export type DraftValue = string | boolean | string[] | StoredFile | null;
export type Draft = Record<string, DraftValue>;

/** The choices to offer: active ones, plus the one the person already has even if it was retired. */
export function offeredOptions(field: HrFieldDef, current: DraftValue): HrOption[] {
  const held = new Set(
    Array.isArray(current) ? current : typeof current === "string" ? [current] : [],
  );
  return field.options.filter((o) => !o.retired || held.has(o.value));
}

export function draftFromItem(item: ProfileItem): DraftValue {
  const stored = item.value;
  switch (item.field_type) {
    case "yes_no":
      return typeof stored === "boolean" ? stored : null;
    case "multi_choice":
      return Array.isArray(stored) ? (stored as string[]) : [];
    case "file":
      return item.file ?? null;
    case "number":
    case "decimal":
      return stored === null || stored === undefined ? "" : String(stored);
    default:
      return typeof stored === "string" ? stored : "";
  }
}

export function emptyDraft(field: HrFieldDef): DraftValue {
  if (field.field_type === "yes_no") return null;
  if (field.field_type === "multi_choice") return [];
  if (field.field_type === "file") return null;
  return "";
}

export function isBlank(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  return Array.isArray(value) && value.length === 0;
}

/** What the server is sent for a draft value (empty clears the field). */
export function payloadValue(field: HrFieldDef, value: DraftValue | undefined): unknown {
  if (value === undefined || isBlank(value)) return null;
  if (field.field_type === "file") return (value as StoredFile).id;
  if (typeof value === "string") return value.trim();
  return value;
}

/** Same value as the stored one? Used to send only what changed. */
export function sameValue(field: HrFieldDef, draft: DraftValue | undefined, item: ProfileItem) {
  return JSON.stringify(payloadValue(field, draft)) === JSON.stringify(normalizeStored(item));
}

function normalizeStored(item: ProfileItem): unknown {
  const value = item.value;
  if (isBlank(value)) return null;
  if (typeof value === "string") return value.trim();
  return value;
}

/** The message the server gave for a field, from ``values.<key>`` detail entries. */
export function valueError(errors: Record<string, string>, key: string): string | undefined {
  return errors[`values.${key}`] ?? errors[key];
}

/** Section groups of the add-employee flow: personal in step 1, employment in step 2, the rest in
 * "More details". */
export function stepOfSection(key: string): "personal" | "job" | "more" {
  return key === "personal" ? "personal" : key === "employment" ? "job" : "more";
}

export function bySection(set: HrDefinitionSet | undefined, group: "personal" | "job" | "more") {
  if (!set) return [];
  return set.sections
    .filter((s) => s.is_active && stepOfSection(s.key) === group)
    .map((s) => ({
      section: s,
      fields: set.fields.filter((f) => f.section_id === s.id && f.is_active),
    }))
    .filter((group) => group.fields.length > 0);
}

/** "Blood group" becomes "blood_group" (an option value: lowercase letters, digits, underscores). */
export function optionValue(label: string, taken: Set<string>): string {
  const base =
    label
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 36) || "option";
  const start = /^[a-z0-9]/.test(base) ? base : `o_${base}`;
  let candidate = start;
  for (let n = 2; taken.has(candidate); n += 1) candidate = `${start}_${n}`;
  return candidate;
}
