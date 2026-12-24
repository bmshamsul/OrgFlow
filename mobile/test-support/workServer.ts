/** Requisition, task, project and form endpoints for the Android tests, layered on FakeServer
 * through its ``override`` hook (install after the administration handlers). */
import type { FakeServer, Recorded } from "./fakeServer";

type Json = Record<string, unknown>;
type Reply = { status: number; body?: unknown };

export const WORK_MODULES = [
  { key: "people", features: ["people.directory"] },
  { key: "organization", features: [] },
  { key: "approvals", features: [] },
  {
    key: "requisitions",
    features: ["requisitions.types", "requisitions.requests", "requisitions.reports"],
  },
  { key: "tasks", features: ["tasks.tasks", "tasks.personal-lists", "tasks.reports"] },
  { key: "projects", features: ["projects.projects", "projects.reports"] },
  { key: "forms", features: ["forms.forms", "forms.submissions"] },
];

export const person = (id: string, name: string): Json => ({
  id,
  employee_code: id.toUpperCase(),
  full_name: name,
});

export const field = (extra: Json = {}): Json => ({
  key: "vendor",
  label: "Vendor",
  type: "text",
  required: true,
  help: "",
  options: [],
  retired: false,
  ...extra,
});

export const kind = (extra: Json = {}): Json => ({
  id: "t1",
  name: "Purchase",
  category: "purchase",
  description: "Buy things",
  is_active: true,
  amount_required: true,
  in_use: false,
  fields: [field()],
  ...extra,
});

export const requisition = (extra: Json = {}): Json => ({
  id: "q1",
  number: "REQ-2026-00001",
  requisition_type: { id: "t1", name: "Purchase", category: "purchase", amount_required: true },
  requester: { ...person("e1", "Ana Silva"), department: null, branch: null },
  title: "Laptops",
  description: "",
  values: { vendor: "Acme" },
  value_rows: [{ key: "vendor", label: "Vendor", value: "Acme" }],
  amount: "1200.50",
  currency: "BDT",
  needed_by: null,
  status: "submitted",
  submitted_at: "2026-12-10T08:00:00Z",
  fulfilled_at: null,
  note: "",
  approval_request_id: "r1",
  resubmission_of: null,
  created_at: "2026-12-10T08:00:00Z",
  can_edit: false,
  can_cancel: true,
  can_resubmit: false,
  can_fulfil: false,
  attachments: [],
  history: [
    { from_status: "", to_status: "submitted", note: "", by: "u1", at: "2026-12-10T08:00:00Z" },
  ],
  comments: [],
  ...extra,
});

export const task = (extra: Json = {}): Json => ({
  id: "k1",
  title: "Send the report",
  status: "todo",
  priority: "high",
  due_on: "2020-01-01",
  due_time: null,
  is_overdue: true,
  completed_at: null,
  assignee: person("e1", "Ana Silva"),
  created_by: { id: "u1", name: "Ana Silva" },
  context: null,
  checklist_total: 1,
  checklist_done: 0,
  can_edit: true,
  can_progress: true,
  created_at: "2026-12-10T08:00:00Z",
  description: "Weekly",
  watchers: [],
  checklist: [{ id: "c1", text: "Draft", done: false }],
  comments: [],
  attachments: [],
  ...extra,
});

export const project = (extra: Json = {}): Json => ({
  id: "p1",
  code: "PRJ-0001",
  name: "Website",
  status: "active",
  owner: person("e1", "Ana Silva"),
  department: null,
  start_on: null,
  due_on: "2026-12-31",
  my_role: "owner",
  member_count: 2,
  progress: {
    tasks_total: 4,
    tasks_done: 1,
    tasks_overdue: 1,
    milestones_total: 1,
    milestones_done: 0,
    percent: 20,
  },
  can_edit: true,
  can_manage_members: true,
  can_add_tasks: true,
  description: "New site",
  members: [
    { employee: person("e1", "Ana Silva"), role: "owner" },
    { employee: person("e2", "Ben Okoye"), role: "member" },
  ],
  milestones: [{ id: "m1", name: "Launch", due_on: null, done: false }],
  ...extra,
});

export const openForm = (extra: Json = {}): Json => ({
  id: "f1",
  name: "IT support",
  description: "Ask IT",
  requires_approval: true,
  fields: [field({ key: "subject", label: "What is wrong?" })],
  ...extra,
});

export const submission = (extra: Json = {}): Json => ({
  id: "s1",
  form: { id: "f1", name: "IT support" },
  submitter: { id: "u1", name: "Ana Silva", employee_code: "E1" },
  department: null,
  branch: null,
  status: "submitted",
  approval_request_id: "r5",
  created_at: "2026-12-10T08:00:00Z",
  can_cancel: true,
  answers: [{ key: "subject", label: "What is wrong?", type: "text", value: "Screen" }],
  attachments: [],
  ...extra,
});

export type WorkFake = {
  types: Json[];
  myRequisitions: Json[];
  teamRequisitions: Json[];
  requisitionDetail: Json;
  myTasks: Json[];
  teamTasks: Json[];
  taskDetail: Json;
  lists: Json[];
  projects: Json[];
  projectDetail: Json;
  board: Json[];
  openForms: Json[];
  mySubmissions: Json[];
  submissions: Json[];
  submissionDetail: Json;
  forms: Json[];
  fail: Map<string, Reply>;
  calls: (method: string, pattern: RegExp) => Recorded[];
};

export function installWork(server: FakeServer): WorkFake {
  const fake: WorkFake = {
    types: [kind()],
    myRequisitions: [],
    teamRequisitions: [],
    requisitionDetail: requisition(),
    myTasks: [],
    teamTasks: [],
    taskDetail: task(),
    lists: [],
    projects: [],
    projectDetail: project(),
    board: [],
    openForms: [],
    mySubmissions: [],
    submissions: [],
    submissionDetail: submission(),
    forms: [],
    fail: new Map(),
    calls: (method, pattern) =>
      server.requests.filter((r) => r.method === method && pattern.test(r.path)),
  };
  const page = (rows: unknown[]) => ({ count: rows.length, page: 1, page_size: 25, results: rows });
  // A board column asks for one status, a page at a time: count is the total, results the slice.
  const tasksPage = (rows: Json[], path: string) => {
    const query = new URLSearchParams(path.split("?")[1] ?? "");
    const want = query.get("status");
    const found = want ? rows.filter((row) => (row as { status?: string }).status === want) : rows;
    const size = Number(query.get("page_size") ?? 0);
    const no = Number(query.get("page") ?? 1);
    // The plain list keeps its old behaviour (all rows); only a sized read is sliced.
    const results = size && size <= 50 ? found.slice((no - 1) * size, no * size) : found;
    return { count: found.length, page: no, page_size: size || 25, results };
  };
  const previous = server.override;

  server.override = (r) => {
    const path = r.path.split("?")[0] ?? "";
    const key = `${r.method} ${path}`;
    const queued = fake.fail.get(key);
    if (queued) {
      fake.fail.delete(key);
      return queued;
    }
    const query = new URLSearchParams(r.path.split("?")[1]);
    const body = (r.body ?? {}) as Json;
    const match = /^\/api\/v1\/(requisitions|tasks|projects|forms)(?:\/(.*))?$/.exec(path);
    if (!match) return previous?.(r);
    const area = match[1];
    const url = match[2] ?? "";
    const parts = url.split("/").filter(Boolean);

    if (area === "requisitions") {
      if (r.method === "GET") {
        if (url === "types") return { status: 200, body: fake.types };
        if (url === "me") return { status: 200, body: page(fake.myRequisitions) };
        if (parts[0] === "me") return { status: 200, body: fake.requisitionDetail };
        if (url === "reports/summary")
          return {
            status: 200,
            body: {
              rows: [{ key: "t1", label: "Purchase", count: 2, amount: "300.00" }],
              total_count: 2,
              total_amount: "300.00",
            },
          };
        if (url === "reports/summary/export") return { status: 200, body: "Type,Requisitions\n" };
        if (url === "") return { status: 200, body: page(fake.teamRequisitions) };
        return { status: 200, body: fake.requisitionDetail };
      }
      if (r.method === "POST") {
        if (url === "me") return { status: 201, body: requisition({ id: "q9", status: "draft" }) };
        if (url === "types") return { status: 201, body: kind({ id: "t9", ...body }) };
        return { status: 200, body: { ...fake.requisitionDetail, status: "fulfilled" } };
      }
      if (r.method === "PATCH")
        return { status: 200, body: { ...fake.requisitionDetail, ...body } };
      if (r.method === "DELETE") return { status: 204 };
    }

    if (area === "tasks") {
      if (r.method === "GET") {
        if (url === "me") return { status: 200, body: tasksPage(fake.myTasks, r.path) };
        if (url === "lists") return { status: 200, body: fake.lists };
        if (url === "assignable") return { status: 200, body: [person("e1", "Ana Silva")] };
        if (url === "") return { status: 200, body: tasksPage(fake.teamTasks, r.path) };
        if (url.startsWith("reports/summary/export"))
          return { status: 200, body: "Status,Tasks\n" };
        if (url.startsWith("reports/summary"))
          return {
            status: 200,
            body: {
              group: query.get("group") ?? "status",
              rows: [{ key: "todo", label: "To do", total: 3, open: 3, done: 0, overdue: 1 }],
              totals: { total: 3, open: 3, done: 0, overdue: 1 },
            },
          };
        return { status: 200, body: fake.taskDetail };
      }
      if (r.method === "POST") {
        if (url === "") return { status: 201, body: task({ id: "k9", title: body.title }) };
        if (url === "lists")
          return { status: 201, body: { id: "l9", name: body.name, position: 1, count: 0 } };
        return { status: 200, body: fake.taskDetail };
      }
      if (r.method === "PATCH") return { status: 200, body: { ...fake.taskDetail, ...body } };
      if (r.method === "PUT") return { status: 204 };
      if (r.method === "DELETE") return { status: 204 };
    }

    if (area === "projects") {
      if (r.method === "GET") {
        if (url === "") return { status: 200, body: page(fake.projects) };
        if (url === "people")
          return { status: 200, body: [person("e1", "Ana Silva"), person("e3", "Cy Dube")] };
        if (url.startsWith("reports/summary/export"))
          return { status: 200, body: "Code,Project\n" };
        if (url.startsWith("reports/summary"))
          return {
            status: 200,
            body: {
              by_status: [{ status: "active", count: 1 }],
              projects: [
                {
                  id: "p1",
                  code: "PRJ-0001",
                  name: "Website",
                  status: "active",
                  owner: "Ana Silva",
                  due_on: null,
                  tasks_total: 4,
                  tasks_done: 1,
                  tasks_overdue: 1,
                  progress: 20,
                },
              ],
              workload: [{ employee_id: "e2", name: "Ben Okoye", open: 2, done: 1, overdue: 0 }],
            },
          };
        if (parts[1] === "board") return { status: 200, body: { columns: fake.board } };
        if (parts[1] === "tasks") return { status: 200, body: { tasks: [task()] } };
        return { status: 200, body: fake.projectDetail };
      }
      if (r.method === "POST") {
        if (url === "") return { status: 201, body: project({ id: "p9", name: body.name }) };
        if (parts[1] === "tasks")
          return { status: 201, body: task({ id: "k8", title: body.title }) };
        return {
          status: parts[1] === "members" || parts[1] === "milestones" ? 201 : 200,
          body: fake.projectDetail,
        };
      }
      if (r.method === "PATCH") return { status: 200, body: { ...fake.projectDetail, ...body } };
      if (r.method === "DELETE")
        return parts.length === 1 ? { status: 204 } : { status: 200, body: fake.projectDetail };
    }

    if (area === "forms") {
      if (r.method === "GET") {
        if (url === "") return { status: 200, body: fake.forms };
        if (url === "open") return { status: 200, body: fake.openForms };
        if (parts[0] === "open") return { status: 200, body: fake.openForms[0] ?? openForm() };
        if (url === "access-levels")
          return { status: 200, body: [{ id: "r1", name: "Supporters" }] };
        if (url === "me/submissions") return { status: 200, body: page(fake.mySubmissions) };
        if (parts[0] === "me") return { status: 200, body: fake.submissionDetail };
        if (url === "submissions") return { status: 200, body: page(fake.submissions) };
        if (url.startsWith("submissions/export")) return { status: 200, body: "Submitted at\n" };
        if (parts[0] === "submissions") return { status: 200, body: fake.submissionDetail };
        return { status: 200, body: fake.forms[0] ?? {} };
      }
      if (r.method === "POST") {
        if (url === "") return { status: 201, body: { id: "f9", ...body } };
        if (parts[0] === "open") return { status: 201, body: submission({ id: "s9" }) };
        return { status: 200, body: { ...fake.submissionDetail, status: "cancelled" } };
      }
      if (r.method === "PATCH") return { status: 200, body: { id: parts[0], ...body } };
      if (r.method === "DELETE") return { status: 204 };
    }
    return previous?.(r);
  };
  return fake;
}
