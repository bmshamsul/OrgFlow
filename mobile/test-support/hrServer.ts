/** HR records endpoints for the Android tests, layered on FakeServer through its ``override`` hook
 * (install after the administration and leave handlers). Assertions read ``fake.calls``. */
import type { FakeServer, Recorded } from "./fakeServer";

type Json = Record<string, unknown>;
type Reply = { status: number; body?: unknown };

const failure = (status: number, code: string, message: string, details: Json[] = []): Reply => ({
  status,
  body: { error: { code, message, details, request_id: "r" } },
});

export const HR_MODULES = [
  { key: "people", features: ["people.directory"] },
  { key: "organization", features: [] },
  { key: "hr", features: ["hr.profiles", "hr.documents", "hr.history", "hr.onboarding"] },
];

export const hrField = (key: string, label: string, type: string, extra: Json = {}): Json => ({
  id: `f-${key}`,
  key,
  label,
  help_text: "",
  section_id: "s1",
  field_type: type,
  options: [],
  validation: {},
  required: false,
  on_onboarding: false,
  private: false,
  employee_can_edit: false,
  is_active: true,
  is_system: false,
  order: 10,
  ...extra,
});

export const choices = (...pairs: [string, string][]): Json[] =>
  pairs.map(([value, label]) => ({ value, label, retired: false }));

export type HrFake = {
  sections: Json[];
  fields: Json[];
  /** Stored values by employee ID, then field key. */
  values: Record<string, Record<string, unknown>>;
  /** The caller may change private fields of other employees. */
  documents: Json[];
  documentTypes: Json[];
  events: Json[];
  /** Notes about employees (the fake does not filter by person). */
  notes: Json[];
  /** What the caller may do with notes about an employee. */
  noteRights: { can_read: boolean; can_add: boolean };
  /** The employee has an active account (false: HR fills in and uploads everything). */
  canSignIn: boolean;
  checklists: Json[];
  /** Equipment issued to employees (all of them; the fake does not filter by person). */
  equipment: Json[];
  templates: Json[];
  myTasks: Json[];
  /** Requests HR made, as the API sends them (open ones are the employee's own list). */
  requests: Json[];
  /** The computed completion of every profile (absent: the profile carries none). */
  completion: Json | null;
  contact: { personal_email: string; personal_phone: string };
  files: Record<string, { name: string; size: number }>;
  /** Nothing is editable for the caller (a reader without hr.profile.update). */
  readOnly: boolean;
  /** Saving values answers with a count only, as for a caller who may save but not view. */
  countOnly: boolean;
  fail: Map<string, Reply>;
  calls: (method: string, pattern: RegExp) => Recorded[];
};

const FIELD_TYPES = [
  ["text", "Short text", false, ["min_length", "max_length"]],
  ["long_text", "Long text", false, ["min_length", "max_length"]],
  ["number", "Whole number", false, ["min", "max"]],
  ["decimal", "Decimal number", false, ["min", "max"]],
  ["date", "Date", false, []],
  ["yes_no", "Yes or no", false, []],
  ["single_choice", "One choice", true, []],
  ["multi_choice", "Several choices", true, []],
  ["email", "Email address", false, []],
  ["phone", "Phone number", false, []],
  ["url", "Web address", false, []],
  ["country", "Country", false, []],
  ["file", "File", false, []],
] as const;

const empty = (value: unknown): boolean =>
  value === null ||
  value === undefined ||
  (typeof value === "string" && !value.trim()) ||
  (Array.isArray(value) && value.length === 0);

export function installHr(server: FakeServer): HrFake {
  const fake: HrFake = {
    sections: [
      { id: "s1", key: "personal", name: "Personal", order: 10, is_active: true },
      { id: "s2", key: "employment", name: "Employment", order: 20, is_active: true },
    ],
    fields: [],
    values: {},
    documents: [],
    documentTypes: [
      { id: "dt1", name: "Certificate", private: false, requires_expiry: false, is_active: true },
      { id: "dt2", name: "Contract", private: true, requires_expiry: true, is_active: true },
    ],
    events: [],
    notes: [],
    noteRights: { can_read: false, can_add: false },
    canSignIn: true,
    checklists: [],
    equipment: [],
    templates: [],
    myTasks: [],
    requests: [],
    completion: null,
    contact: { personal_email: "ana@home.test", personal_phone: "" },
    files: {},
    readOnly: false,
    countOnly: false,
    fail: new Map(),
    calls: (method, pattern) =>
      server.requests.filter((r) => r.method === method && pattern.test(r.path)),
  };
  const page = (rows: unknown[]) => ({ count: rows.length, page: 1, page_size: 20, results: rows });
  let counter = 900;
  const previous = server.override;
  const find = (rows: Json[], id: string | undefined) => rows.find((x) => x.id === id);

  /** The same checks the server makes on a value, in short. */
  const problems = (values: Json, onboarding: boolean): Json[] => {
    const found: Json[] = [];
    for (const [key, value] of Object.entries(values)) {
      const field = fake.fields.find((f) => f.key === key);
      if (!field) {
        found.push({ field: `values.${key}`, code: "UNKNOWN_FIELD", message: "Unknown field." });
        continue;
      }
      if (field.field_type === "number" && !empty(value) && !/^-?\d+$/.test(String(value)))
        found.push({ field: `values.${key}`, code: "INVALID", message: "Enter a whole number." });
      if (field.field_type === "email" && !empty(value) && !String(value).includes("@"))
        found.push({
          field: `values.${key}`,
          code: "INVALID",
          message: "Enter a valid email address.",
        });
    }
    for (const field of fake.fields) {
      if (!field.required || !field.is_active) continue;
      const inScope = onboarding
        ? field.on_onboarding === true
        : Object.keys(values).some(
            (k) => fake.fields.find((f) => f.key === k)?.section_id === field.section_id,
          );
      if (
        inScope &&
        empty(values[String(field.key)]) &&
        !found.some((x) => x.field === `values.${field.key}`)
      )
        found.push({
          field: `values.${field.key}`,
          code: "REQUIRED",
          message: "This field is required.",
        });
    }
    return found;
  };

  const profile = (employeeId: string, own: boolean): Json => {
    const stored = fake.values[employeeId] ?? {};
    const shown = fake.fields.filter((f) => f.is_active);
    const sections = fake.sections
      .map((s) => ({
        id: s.id,
        key: s.key,
        name: s.name,
        fields: shown
          .filter((f) => f.section_id === s.id)
          .map((f) => ({
            ...f,
            value: stored[String(f.key)] ?? null,
            editable: own ? f.employee_can_edit === true : !fake.readOnly,
          })),
      }))
      .filter((s) => s.fields.length);
    const required = shown.filter((f) => f.required);
    const missing = required.filter((f) => empty(stored[String(f.key)])).map((f) => f.key);
    return {
      employee: { id: employeeId, employee_code: "E00005", full_name: "Ben Okoye" },
      sections,
      completeness: {
        required: required.length,
        filled: required.length - missing.length,
        missing,
        complete: missing.length === 0,
      },
      ...(fake.completion ? { completion: fake.completion } : {}),
      ...(own ? {} : { can_sign_in: fake.canSignIn }),
      can_edit: sections.some((s) => s.fields.some((f) => f.editable)),
    };
  };

  server.override = (r) => {
    const key = `${r.method} ${r.path.split("?")[0]}`;
    const queued = fake.fail.get(key);
    if (queued) {
      fake.fail.delete(key);
      return queued;
    }
    const path = r.path.split("?")[0] ?? "";
    const query = new URLSearchParams(r.path.split("?")[1]);
    const body = (r.body ?? {}) as Json;
    const url = /^\/api\/v1\/hr\/(.*)$/.exec(path)?.[1];
    if (path === "/api/v1/me/contact") {
      if (r.method === "PATCH") fake.contact = { ...fake.contact, ...body } as typeof fake.contact;
      if (r.method === "PATCH" && fake.contact.personal_email === "bad")
        return failure(400, "VALIDATION_ERROR", "Check the values.", [
          { field: "personal_email", code: "INVALID", message: "Enter a valid email address." },
        ]);
      return { status: 200, body: fake.contact };
    }
    if (url === undefined) {
      const stored = /^\/api\/v1\/files\/([^/]+)$/.exec(path)?.[1];
      if (r.method === "GET" && stored) {
        return fake.files[stored]
          ? { status: 200, body: "file-bytes" }
          : failure(404, "NOT_FOUND", "The file was not found.");
      }
      if (r.method === "POST" && path === "/api/v1/files") {
        counter += 1;
        const id = `hf${counter}`;
        fake.files[id] = { name: "scan.pdf", size: 2048 };
        return { status: 201, body: { id, name: "scan.pdf", size: 2048 } };
      }
      return previous?.(r);
    }
    const parts = url.split("/");

    if (r.method === "GET") {
      if (url === "fields/types")
        return {
          status: 200,
          body: FIELD_TYPES.map(([type, label, has_options, limits]) => ({
            type,
            label,
            has_options,
            limits,
          })),
        };
      if (url === "fields") {
        const onboarding = query.get("onboarding") === "true";
        const inactive = query.get("include_inactive") === "true";
        return {
          status: 200,
          body: {
            sections: fake.sections,
            fields: fake.fields.filter(
              (f) => (inactive || f.is_active) && (!onboarding || f.on_onboarding === true),
            ),
          },
        };
      }
      if (parts[0] === "fields" && parts[1]) {
        const found = find(fake.fields, parts[1]);
        return found ? { status: 200, body: found } : failure(404, "NOT_FOUND", "Field not found.");
      }
      if (url === "document-types")
        return {
          status: 200,
          body:
            query.get("include_inactive") === "true"
              ? fake.documentTypes
              : fake.documentTypes.filter((x) => x.is_active),
        };
      if (url === "me/profile") return { status: 200, body: profile("e1", true) };
      if (url === "me/requests")
        return { status: 200, body: fake.requests.filter((x) => x.status === "open") };
      if (parts[0] === "employees" && parts[2] === "requests")
        return { status: 200, body: fake.requests };
      if (parts[0] === "employees" && parts[2] === "profile")
        return { status: 200, body: profile(parts[1] ?? "", false) };
      if (url === "documents/expiring")
        return {
          status: 200,
          body: page(
            fake.documents
              .filter((d) => d.expires_on)
              .map((d) => ({ ...d, employee: { id: "e5", full_name: "Mira Das" } })),
          ),
        };
      if (url === "me/documents" || (parts[0] === "employees" && parts[2] === "documents"))
        return { status: 200, body: page(fake.documents) };
      if (parts[0] === "employees" && parts[2] === "notes" && parts[3] === "rights")
        return { status: 200, body: fake.noteRights };
      if (parts[0] === "employees" && parts[2] === "notes")
        return { status: 200, body: page(fake.notes) };
      if (url === "me/history" || (parts[0] === "employees" && parts[2] === "history"))
        return { status: 200, body: page(fake.events) };
      if (parts[0] === "employees" && parts[2] === "onboarding")
        return { status: 200, body: fake.checklists };
      if (url === "me/equipment" || (parts[0] === "employees" && parts[2] === "equipment"))
        return { status: 200, body: fake.equipment };
      if (url === "me/onboarding/tasks")
        return {
          status: 200,
          body:
            query.get("include_done") === "true"
              ? fake.myTasks
              : fake.myTasks.filter((x) => !x.done_at),
        };
      if (url === "onboarding/templates") return { status: 200, body: fake.templates };
      if (parts[0] === "onboarding" && parts[1] === "templates" && parts[2]) {
        const found = find(fake.templates, parts[2]);
        return found ? { status: 200, body: found } : failure(404, "NOT_FOUND", "Not found.");
      }
    }

    if (r.method === "POST") {
      if (
        parts[0] === "employees" &&
        parts[2] === "requests" &&
        parts[3] &&
        parts[4] === "cancel"
      ) {
        const found = find(fake.requests, parts[3]);
        if (!found) return failure(404, "NOT_FOUND", "Request not found.");
        found.status = "cancelled";
        return { status: 200, body: found };
      }
      if (parts[0] === "employees" && parts[2] === "equipment") {
        counter += 1;
        const created = {
          id: `q${counter}`,
          employee_id: parts[1],
          note: "",
          returned_on: null,
          return_note: "",
          status: "issued",
          created_at: "2026-12-20T10:00:00Z",
          ...body,
        };
        fake.equipment.push(created);
        return { status: 201, body: created };
      }
      if (parts[0] === "employees" && parts[2] === "requests") {
        counter += 1;
        const created = {
          id: `rq${counter}`,
          employee_id: parts[1],
          status: "open",
          note: body.note ?? "",
          requested_by: { id: "u2", display_name: "Hana HR" },
          created_at: "2026-12-20T10:00:00Z",
          closed_at: null,
          items: [
            ...((body.fields ?? []) as string[]).map((key, i) => ({
              id: `ri${counter}-f${i}`,
              kind: "field",
              key,
              label: String(fake.fields.find((f) => f.key === key)?.label ?? key),
              satisfied: false,
              satisfied_at: null,
            })),
            ...((body.document_types ?? []) as string[]).map((id, i) => ({
              id: `ri${counter}-d${i}`,
              kind: "document",
              key: id,
              label: String(find(fake.documentTypes, id)?.name ?? id),
              satisfied: false,
              satisfied_at: null,
            })),
          ],
        };
        fake.requests.unshift(created);
        return { status: 201, body: created };
      }
      if (url === "me/documents") {
        counter += 1;
        const type = find(fake.documentTypes, String(body.document_type_id)) as Json;
        const file = fake.files[String(body.file_id)];
        const created = {
          id: `d${counter}`,
          employee: { id: "e1" },
          document_type: { id: type.id, name: type.name, private: type.private },
          title: type.name,
          issued_on: null,
          expires_on: body.expires_on ?? null,
          expired: false,
          file: file ? { id: body.file_id, ...file } : null,
          created_at: "2026-12-20T11:00:00Z",
        };
        fake.documents.unshift(created);
        for (const request of fake.requests)
          for (const item of request.items as Json[])
            if (item.kind === "document" && item.key === body.document_type_id)
              item.satisfied = true;
        return { status: 201, body: created };
      }
      if (url === "values/validate") {
        const found = problems((body.values ?? {}) as Json, body.onboarding === true);
        return found.length
          ? failure(400, "VALIDATION_ERROR", "Check the values.", found)
          : { status: 200, body: { ok: true } };
      }
      if (url === "sections") {
        counter += 1;
        const created = {
          id: `s${counter}`,
          key: String(body.name ?? "").toLowerCase(),
          name: body.name,
          order: 99,
          is_active: true,
        };
        fake.sections.push(created);
        return { status: 201, body: created };
      }
      if (url === "sections/reorder") {
        const ids = body.ids as string[];
        fake.sections = ids.map((id, i) => ({
          ...(find(fake.sections, id) as Json),
          order: (i + 1) * 10,
        }));
        return { status: 200, body: fake.sections };
      }
      if (url === "fields/reorder") {
        const ids = body.ids as string[];
        ids.forEach((id, i) => Object.assign(find(fake.fields, id) ?? {}, { order: (i + 1) * 10 }));
        return { status: 200, body: ids.map((id) => find(fake.fields, id)) };
      }
      if (url === "fields") {
        counter += 1;
        const label = String(body.label ?? "");
        const created = hrField(
          label.toLowerCase().replace(/\W+/g, "_"),
          label,
          String(body.field_type),
          { ...body, id: `f${counter}`, is_system: false, order: 99 },
        );
        fake.fields.push(created);
        return { status: 201, body: created };
      }
      if (url === "document-types") {
        counter += 1;
        const created = { id: `dt${counter}`, is_active: true, ...body };
        fake.documentTypes.push(created);
        return { status: 201, body: created };
      }
      if (parts[0] === "employees" && parts[2] === "documents") {
        counter += 1;
        const type = find(fake.documentTypes, String(body.document_type_id)) as Json;
        const file = fake.files[String(body.file_id)];
        const created = {
          id: `d${counter}`,
          employee: { id: parts[1] },
          document_type: { id: type.id, name: type.name, private: type.private },
          title: body.title,
          issued_on: body.issued_on ?? null,
          expires_on: body.expires_on ?? null,
          expired: false,
          file: file ? { id: body.file_id, ...file } : null,
          created_at: "2026-12-14T08:00:00Z",
        };
        fake.documents.unshift(created);
        return { status: 201, body: created };
      }
      if (parts[0] === "employees" && parts[2] === "notes") {
        counter += 1;
        const created = {
          id: `nt${counter}`,
          body: body.body,
          author: { id: "u1", display_name: "Ana", job_title: "HR Manager" },
          created_at: "2026-12-21T09:30:00Z",
        };
        fake.notes.unshift(created);
        return { status: 201, body: created };
      }
      if (parts[0] === "employees" && parts[2] === "history") {
        counter += 1;
        const created = {
          id: `ev${counter}`,
          kind: body.kind,
          effective_date: body.effective_date ?? "2026-12-14",
          details: { text: body.text },
          created_by: { id: "u1", display_name: "Ana" },
          created_at: "2026-12-14T08:00:00Z",
        };
        fake.events.unshift(created);
        return { status: 201, body: created };
      }
      if (parts[0] === "employees" && parts[2] === "onboarding") {
        const template = find(fake.templates, String(body.template_id)) as Json | undefined;
        if (!template) return failure(404, "NOT_FOUND", "Template not found.");
        counter += 1;
        const tasks = (template.tasks as Json[]).map((x, i) => ({
          id: `t${counter}-${i}`,
          checklist_id: `c${counter}`,
          title: x.title,
          description: x.description,
          assignee_rule: x.assignee_rule,
          assignee: null,
          due_on: null,
          overdue: false,
          done_at: null,
          done_by: null,
          note: "",
        }));
        const created = {
          id: `c${counter}`,
          employee: { id: parts[1] },
          template_name: template.name,
          status: "in_progress",
          started_on: "2026-12-14",
          progress: { done: 0, total: tasks.length },
          tasks,
        };
        fake.checklists.push(created);
        return { status: 201, body: created };
      }
      const cancel = /^onboarding\/checklists\/([^/]+)\/cancel$/.exec(url)?.[1];
      if (cancel) {
        const found = find(fake.checklists, cancel);
        if (!found) return failure(404, "NOT_FOUND", "Not found.");
        found.status = "cancelled";
        return { status: 200, body: found };
      }
      if (url === "onboarding/templates") {
        counter += 1;
        const created = {
          id: `tp${counter}`,
          name: body.name,
          is_active: body.is_active ?? true,
          is_default: body.is_default ?? false,
          tasks: ((body.tasks ?? []) as Json[]).map((x) => ({ ...x, assignee_user: null })),
        };
        fake.templates.push(created);
        return { status: 201, body: created };
      }
    }

    if (r.method === "PUT") {
      const set = (employeeId: string, own: boolean): Reply => {
        const values = (body.values ?? {}) as Json;
        const found = problems(values, body.onboarding === true);
        if (found.length) return failure(400, "VALIDATION_ERROR", "Check the values.", found);
        fake.values[employeeId] = { ...(fake.values[employeeId] ?? {}), ...values };
        return {
          status: 200,
          body: fake.countOnly ? { changed: Object.keys(values).length } : profile(employeeId, own),
        };
      };
      if (url === "me/values") return set("e1", true);
      if (parts[0] === "employees" && parts[2] === "values") return set(parts[1] ?? "", false);
    }

    if (r.method === "PATCH") {
      const target =
        parts[0] === "fields"
          ? find(fake.fields, parts[1])
          : parts[0] === "sections"
            ? find(fake.sections, parts[1])
            : parts[0] === "document-types"
              ? find(fake.documentTypes, parts[1])
              : parts[0] === "documents"
                ? find(fake.documents, parts[1])
                : parts[0] === "onboarding" && parts[1] === "templates"
                  ? find(fake.templates, parts[2])
                  : undefined;
      if (target) {
        const patch: Json = { ...body };
        if (parts[0] === "fields" && "section_id" in patch) patch.section_id = body.section_id;
        return { status: 200, body: Object.assign(target, patch) };
      }
      if (parts[0] === "employees" && parts[2] === "equipment" && parts[3]) {
        const found = find(fake.equipment, parts[3]);
        if (!found) return failure(404, "NOT_FOUND", "Equipment not found.");
        Object.assign(found, body);
        if (body.returned_on) found.status = "returned";
        return { status: 200, body: found };
      }
      if (parts[0] === "onboarding" && parts[1] === "tasks") {
        const task = [...fake.myTasks, ...fake.checklists.flatMap((c) => c.tasks as Json[])].find(
          (x) => x.id === parts[2],
        );
        if (!task) return failure(404, "NOT_FOUND", "Task not found.");
        if (typeof body.note === "string") task.note = body.note;
        if (body.done === true) {
          task.done_at = "2026-12-14T09:00:00Z";
          task.done_by = { id: "u1", display_name: "Ana" };
        } else if (body.done === false) {
          task.done_at = null;
          task.done_by = null;
        }
        for (const c of fake.checklists) {
          const tasks = c.tasks as Json[];
          if (tasks.includes(task)) {
            const done = tasks.filter((x) => x.done_at).length;
            c.progress = { done, total: tasks.length };
            if (done === tasks.length) c.status = "complete";
          }
        }
        return { status: 200, body: task };
      }
    }

    if (r.method === "DELETE") {
      const drop = (rows: Json[], id: string | undefined) => rows.filter((x) => x.id !== id);
      if (parts[0] === "fields") fake.fields = drop(fake.fields, parts[1]);
      else if (parts[0] === "sections") fake.sections = drop(fake.sections, parts[1]);
      else if (parts[0] === "document-types")
        fake.documentTypes = drop(fake.documentTypes, parts[1]);
      else if (parts[0] === "documents") fake.documents = drop(fake.documents, parts[1]);
      else if (parts[0] === "onboarding") fake.templates = drop(fake.templates, parts[2]);
      else return failure(404, "NOT_FOUND", "Not found.");
      return { status: 204 };
    }
    return previous?.(r);
  };
  return fake;
}
