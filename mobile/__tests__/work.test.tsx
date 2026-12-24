/** Requisitions, tasks, projects and forms on Android (Phase 4): the Me tab entries, the main flows
 * and the rules the screens show. The server is the fake in test-support; assertions read the
 * requests it received. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { router } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { AppState, Share } from "react-native";

import { approvalsOn, routeForLink } from "../src/features";
import { SessionManager } from "../src/session";
import { workAccess } from "../src/work/access";
import { draftFrom, valuesPayload, type FieldDef } from "../src/work/model";
import { failure, installAdmin } from "../test-support/adminServer";
import { FakeServer, memoryStorage, meBody } from "../test-support/fakeServer";
import {
  WORK_MODULES,
  field,
  installWork,
  kind,
  openForm,
  project,
  requisition,
  submission,
  task,
  type WorkFake,
} from "../test-support/workServer";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock("expo-document-picker", () => ({ getDocumentAsync: jest.fn() }));
jest.mock("expo-sharing", () => ({
  isAvailableAsync: jest.fn(async () => true),
  shareAsync: jest.fn(async () => undefined),
}));
jest.mock("expo-file-system", () => {
  class Directory {
    uri = "";
    exists = true;
    create() {}
    delete() {}
  }
  class File {
    uri = "";
    exists = false;
    delete() {}
    create() {}
    write() {}
  }
  return { Directory, File, Paths: { cache: { uri: "file:///cache" } } };
});

let mockManager: SessionManager;
jest.mock("../src/defaultSession", () => ({ createSessionManager: () => mockManager }));

const BASE = "https://orgflow.example.org";
let server: FakeServer;
let fake: WorkFake;
let store: ReturnType<typeof memoryStorage>;

const EMPLOYEE = {
  id: "e1",
  employee_code: "E00001",
  full_name: "Ana Silva",
  job_title: "Analyst",
};
const ORG = {
  name: "Example",
  timezone: "UTC",
  language: "en",
  base_currency: "BDT",
  weekly_off_days: [],
};

function asUser(permissions: Record<string, string[]>, modules = WORK_MODULES) {
  server.me = meBody({ modules, permissions, employee: EMPLOYEE, organization: ORG });
}

async function app() {
  store.data.set("server", BASE);
  mockManager = new SessionManager({
    fetch: server.fetch as unknown as typeof fetch,
    storage: store.storage,
    upload: async () => ({ status: 500, body: "" }),
  });
  await renderRouter("./app", { initialUrl: "/" });
  await screen.findByTestId("sign-in");
  await fireEvent.changeText(screen.getByTestId("email"), "ana@example.invalid");
  await fireEvent.changeText(screen.getByTestId("password"), "right password");
  await fireEvent.press(screen.getByTestId("sign-in"));
  await screen.findByTestId("home");
}

const go = async (path: string) => {
  await act(async () => {
    router.push(path as never);
  });
};

const OWN = ["own"];
const ALL = ["organization"];

beforeEach(() => {
  jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove: () => undefined } as never);
  server = new FakeServer();
  installAdmin(server);
  fake = installWork(server);
  store = memoryStorage();
  server.routes.employees = () => [];
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("pure helpers", () => {
  const defs: FieldDef[] = [
    field() as unknown as FieldDef,
    field({ key: "qty", label: "Qty", type: "number", required: false }) as unknown as FieldDef,
    field({ key: "old", label: "Old", retired: true }) as unknown as FieldDef,
    field({ key: "rush", label: "Rush", type: "yes_no", required: false }) as unknown as FieldDef,
  ];

  it("builds drafts and payloads and leaves out empty and retired answers", () => {
    const draft = draftFrom(defs, { vendor: "Acme", qty: 3, rush: false });
    expect(draft).toEqual({ vendor: "Acme", qty: "3", rush: false });
    expect(valuesPayload(defs, { ...draft, old: "x", qty: "" })).toEqual({
      vendor: "Acme",
      rush: false,
    });
  });

  it("turns the links the server sends into screens", () => {
    expect(routeForLink("/requisitions/abc")).toBe("/requisition/abc");
    expect(routeForLink("/tasks/abc")).toBe("/task/abc");
    expect(routeForLink("/projects/abc")).toBe("/project/abc");
  });

  it("offers Approvals while requisitions or forms feed them", () => {
    const only = (key: string, feature: string) =>
      meBody({
        modules: [
          { key: "approvals", features: [] },
          { key, features: [feature] },
        ],
        permissions: {},
      }) as never;
    expect(approvalsOn(only("requisitions", "requisitions.requests"))).toBe(true);
    expect(approvalsOn(only("forms", "forms.submissions"))).toBe(true);
    expect(approvalsOn(only("forms", "forms.forms"))).toBe(false);
  });

  it("shows each part only with its module, feature and permission", () => {
    const me = meBody({
      modules: WORK_MODULES,
      permissions: { "tasks.task.create": OWN, "requisitions.type.manage": ALL },
      employee: EMPLOYEE,
      organization: ORG,
    }) as never;
    const access = workAccess(me);
    expect(access).toMatchObject({
      tasksMine: true,
      tasksLists: true,
      reqTypes: true,
      reqMine: false,
      formsManage: false,
      projects: true, // a linked employee may be a member
      any: true,
    });
    const without = workAccess(
      meBody({ modules: [], permissions: { "tasks.task.create": OWN } }) as never,
    );
    expect(without.any).toBe(false);
  });
});

describe("the Me tab", () => {
  it("lists only what the person may open", async () => {
    asUser({ "tasks.task.create": OWN, "forms.submission.create": OWN });
    await app();
    await go("/profile");
    await screen.findByTestId("section-work");
    expect(screen.getByTestId("open-tasks")).toBeTruthy();
    expect(screen.getByTestId("open-forms")).toBeTruthy();
    expect(screen.queryByTestId("open-requisitions")).toBeNull();
    expect(screen.queryByTestId("open-forms-manage")).toBeNull();
  });

  it("offers the administration of types and forms to managers", async () => {
    asUser({
      "requisitions.type.manage": ALL,
      "forms.form.manage": ALL,
      "people.employee.view": ["reports"],
    });
    await app();
    await go("/profile");
    await screen.findByTestId("open-requisition-types");
    expect(screen.getByTestId("open-forms-manage")).toBeTruthy();
  });
});

describe("requisitions", () => {
  it("lists mine and opens one", async () => {
    asUser({ "requisitions.request.create": OWN });
    fake.myRequisitions = [requisition()];
    await app();
    await go("/requisitions");
    const row = await screen.findByTestId("requisition-q1");
    expect(row).toBeTruthy();
    expect(screen.getByText(/REQ-2026-00001/)).toBeTruthy();
  });

  it("sends a new requisition with its type's fields", async () => {
    asUser({ "requisitions.request.create": OWN });
    await app();
    await go("/requisitions/new");
    await fireEvent.press(await screen.findByTestId("requisition-type"));
    await fireEvent.press(await screen.findByText("Purchase"));
    await fireEvent.changeText(screen.getByTestId("requisition-title"), "Laptops");
    await fireEvent.changeText(screen.getByTestId("requisition-amount"), "1200.50");
    await fireEvent.changeText(await screen.findByTestId("hr-field-vendor"), "Acme");
    await fireEvent.press(screen.getByTestId("requisition-send"));
    await waitFor(() =>
      expect(fake.calls("POST", /requisitions\/me\/q9\/submit$/)).toHaveLength(1),
    );
    const created = fake.calls("POST", /requisitions\/me$/)[0]?.body as Record<string, unknown>;
    expect(created).toMatchObject({
      requisition_type_id: "t1",
      title: "Laptops",
      amount: "1200.50",
      values: { vendor: "Acme" },
    });
  });

  it("keeps the message and makes one draft when sending fails", async () => {
    asUser({ "requisitions.request.create": OWN });
    await app();
    await go("/requisitions/new");
    await fireEvent.press(await screen.findByTestId("requisition-type"));
    await fireEvent.press(await screen.findByText("Purchase"));
    await fireEvent.changeText(screen.getByTestId("requisition-title"), "Laptops");
    fake.fail.set(
      "POST /api/v1/requisitions/me/q9/submit",
      failure(400, "VALIDATION_ERROR", "Invalid", [
        { field: "amount", code: "REQUIRED", message: "Enter the estimated amount." },
      ]),
    );
    await fireEvent.press(screen.getByTestId("requisition-send"));
    expect(await screen.findByText("Enter the estimated amount.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("requisition-amount"), "50");
    await fireEvent.press(screen.getByTestId("requisition-send"));
    await waitFor(() =>
      expect(fake.calls("POST", /requisitions\/me\/q9\/submit$/)).toHaveLength(1),
    );
    expect(fake.calls("POST", /requisitions\/me$/)).toHaveLength(1);
    expect(fake.calls("PATCH", /requisitions\/me\/q9$/)).toHaveLength(1);
  });

  it("withdraws a waiting requisition after a confirmation", async () => {
    asUser({ "requisitions.request.create": OWN });
    await app();
    await go("/requisition/q1");
    await fireEvent.press(await screen.findByTestId("requisition-cancel"));
    await fireEvent.press(await screen.findByTestId("requisition-confirm-cancel-confirm"));
    await waitFor(() =>
      expect(fake.calls("POST", /requisitions\/me\/q1\/cancel$/)).toHaveLength(1),
    );
  });

  it("marks an approved requisition as fulfilled with a note", async () => {
    asUser({ "requisitions.request.view": ALL, "requisitions.request.fulfil": ALL });
    fake.requisitionDetail = requisition({
      status: "approved",
      can_cancel: false,
      can_fulfil: true,
      requester: {
        id: "e9",
        full_name: "Mina",
        employee_code: "E9",
        department: null,
        branch: null,
      },
    });
    await app();
    await go("/requisition/q1");
    await fireEvent.press(await screen.findByTestId("requisition-fulfil"));
    await fireEvent.changeText(await screen.findByTestId("requisition-fulfil-note"), "Ordered");
    await fireEvent.press(screen.getByTestId("requisition-confirm-fulfil-confirm"));
    await waitFor(() => expect(fake.calls("POST", /requisitions\/q1\/fulfil$/)).toHaveLength(1));
    expect(fake.calls("POST", /requisitions\/q1\/fulfil$/)[0]?.body).toEqual({ note: "Ordered" });
  });

  it("keeps the type of a field with requisitions and retires instead of removing", async () => {
    asUser({ "requisitions.type.manage": ALL });
    fake.types = [kind({ in_use: true })];
    await app();
    await go("/admin/requisition-type/t1");
    await screen.findByTestId("field-def-0");
    expect(screen.queryByTestId("field-def-0-remove")).toBeNull();
    expect(screen.getByTestId("field-def-0-retired")).toBeTruthy();
  });

  it("creates a type with a field", async () => {
    asUser({ "requisitions.type.manage": ALL });
    await app();
    await go("/admin/requisition-type/new");
    await fireEvent.changeText(await screen.findByTestId("type-name"), "Training");
    await fireEvent.press(screen.getByTestId("field-add"));
    await fireEvent.changeText(await screen.findByTestId("field-def-0-label"), "Course");
    await fireEvent.press(screen.getByTestId("type-save"));
    await waitFor(() => expect(fake.calls("POST", /requisitions\/types$/)).toHaveLength(1));
    const body = fake.calls("POST", /requisitions\/types$/)[0]?.body as Record<string, unknown>;
    expect(body.name).toBe("Training");
    expect((body.fields as { label: string }[])[0]?.label).toBe("Course");
  });

  it("shares the report as CSV", async () => {
    asUser({ "requisitions.report.view": ALL });
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" } as never);
    await app();
    await go("/requisitions/report");
    await screen.findByTestId("report-row-t1");
    await fireEvent.press(screen.getByTestId("report-share"));
    await waitFor(() => expect(share).toHaveBeenCalled());
  });
});

describe("tasks", () => {
  it("shows today's tasks on Home and opens one", async () => {
    asUser({ "tasks.task.create": OWN });
    fake.myTasks = [task()];
    await app();
    await screen.findByTestId("home-tasks");
    await fireEvent.press(await screen.findByTestId("home-task-k1"));
    await screen.findByTestId("task");
  });

  it("keeps the Home card away without the tasks permission", async () => {
    asUser({ "people.employee.view": OWN });
    await app();
    expect(screen.queryByTestId("home-tasks")).toBeNull();
  });

  it("shows today's tasks and ticks one done", async () => {
    asUser({ "tasks.task.create": OWN });
    fake.myTasks = [task()];
    await app();
    await go("/tasks");
    await screen.findByTestId("task-k1");
    await fireEvent.press(screen.getByTestId("task-k1-done"));
    await waitFor(() => expect(fake.calls("PATCH", /tasks\/k1$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /tasks\/k1$/)[0]?.body).toEqual({ status: "done" });
    expect(fake.calls("GET", /tasks\/me\?.*view=today/).length).toBeGreaterThan(0);
  });

  it("adds a task from the quick form", async () => {
    asUser({ "tasks.task.create": OWN });
    await app();
    await go("/tasks");
    await fireEvent.changeText(await screen.findByTestId("task-quick-title"), "Water plants");
    await fireEvent.press(screen.getByTestId("task-quick-add"));
    await waitFor(() => expect(fake.calls("POST", /tasks$/)).toHaveLength(1));
    expect(fake.calls("POST", /tasks$/)[0]?.body).toMatchObject({ title: "Water plants" });
  });

  it("creates a list and reads a list's tasks", async () => {
    asUser({ "tasks.task.create": OWN });
    fake.lists = [{ id: "l1", name: "Home", position: 1, count: 1 }];
    await app();
    await go("/tasks");
    await fireEvent.press(await screen.findByTestId("task-list-l1"));
    await waitFor(() =>
      expect(
        fake.calls("GET", /tasks\/me\?.*view=list.*list=l1|tasks\/me\?.*list=l1.*view=list/).length,
      ).toBeGreaterThan(0),
    );
    await fireEvent.changeText(screen.getByTestId("task-list-new"), "Work");
    await fireEvent.press(screen.getByTestId("task-list-create"));
    await waitFor(() => expect(fake.calls("POST", /tasks\/lists$/)).toHaveLength(1));
  });

  it("lets an assignee change progress but not the title", async () => {
    asUser({ "tasks.task.create": OWN });
    fake.taskDetail = task({ can_edit: false });
    await app();
    await go("/task/k1");
    const title = await screen.findByTestId("task-title");
    expect(title.props.editable).toBe(false);
    expect(screen.queryByTestId("task-delete")).toBeNull();
    expect(screen.queryByTestId("task-assignee")).toBeNull();
  });

  it("searches the server for an assignee instead of using the first names only", async () => {
    asUser({ "tasks.task.create": OWN });
    await app();
    await go("/task/k1");
    await fireEvent.press(await screen.findByTestId("task-assignee"));
    await fireEvent.changeText(await screen.findByTestId("task-assignee-picker-search"), "Ana");
    await waitFor(() => expect(fake.calls("GET", /tasks\/assignable\?q=Ana/).length).toBe(1));
  });

  it("saves a changed checklist and posts a comment", async () => {
    asUser({ "tasks.task.create": OWN });
    await app();
    await go("/task/k1");
    await fireEvent.press(await screen.findByTestId("task-check-0"));
    await fireEvent.press(screen.getByTestId("task-save"));
    await waitFor(() => expect(fake.calls("PATCH", /tasks\/k1$/)).toHaveLength(1));
    expect(
      (fake.calls("PATCH", /tasks\/k1$/)[0]?.body as { checklist: { done: boolean }[] })
        .checklist[0]?.done,
    ).toBe(true);
    await fireEvent.changeText(screen.getByTestId("task-comment"), "On it");
    await fireEvent.press(screen.getByTestId("task-comment-send"));
    await waitFor(() => expect(fake.calls("POST", /tasks\/k1\/comments$/)).toHaveLength(1));
  });

  it("shows team tasks only to a holder of the view permission", async () => {
    asUser({ "tasks.task.view": ALL });
    fake.teamTasks = [task()];
    await app();
    await go("/tasks/team");
    expect(await screen.findByTestId("task-k1")).toBeTruthy();
    await go("/tasks");
    await screen.findByTestId("not-allowed");
  });

  describe("board", () => {
    const second = () => task({ id: "k2", title: "Book the venue", status: "blocked" });
    const openBoard = async () => {
      asUser({ "tasks.task.create": OWN });
      fake.myTasks = [
        task(),
        second(),
        task({ id: "k3", title: "Read only", can_progress: false }),
      ];
      await app();
      await go("/tasks");
      await screen.findByTestId("task-k1");
      await fireEvent.press(screen.getByTestId("task-layout-board"));
      await screen.findByTestId("task-board");
    };

    it("switches to the board with a column per status and counts", async () => {
      await openBoard();
      for (const key of ["todo", "in_progress", "blocked", "done"])
        expect(screen.getByTestId(`board-column-${key}`)).toBeTruthy();
      expect(screen.queryByTestId("board-column-cancelled")).toBeNull();
      expect(screen.getByText("To do (2)")).toBeTruthy();
      expect(screen.getByText("Blocked (1)")).toBeTruthy();
      expect(screen.getByText("Done (0)")).toBeTruthy();
      expect(fake.calls("GET", /tasks\/me\?.*page_size=50/).length).toBeGreaterThan(0);
      await fireEvent.press(screen.getByTestId("task-layout-list"));
      await screen.findByTestId("task-k1");
      expect(screen.queryByTestId("task-board")).toBeNull();
    });

    it("loads a column 50 cards at a time and keeps the server's total in the header", async () => {
      asUser({ "tasks.task.create": OWN });
      fake.myTasks = Array.from({ length: 60 }, (_, i) =>
        task({ id: `m${i}`, title: `Card ${i}`, status: "todo" }),
      );
      await app();
      await go("/tasks");
      await screen.findByTestId("task-m0");
      await fireEvent.press(screen.getByTestId("task-layout-board"));
      await screen.findByTestId("task-board");
      expect(await screen.findByText("To do (60)")).toBeTruthy();
      expect(
        fake.calls("GET", /tasks\/me\?(?=.*status=todo)(?=.*[?&]page=1&)/).length,
      ).toBeGreaterThan(0);
      const more = await screen.findByTestId("board-more-todo");
      await fireEvent.press(more);
      await waitFor(() =>
        expect(
          fake.calls("GET", /tasks\/me\?(?=.*status=todo)(?=.*[?&]page=2&)/).length,
        ).toBeGreaterThan(0),
      );
      await waitFor(() => expect(screen.queryByTestId("board-more-todo")).toBeNull());
      expect(screen.getByText("To do (60)")).toBeTruthy();
    });

    it("moves a card with the Move to sheet and sends the status", async () => {
      await openBoard();
      expect(screen.queryByTestId("board-move-k3")).toBeNull();
      await fireEvent.press(screen.getByTestId("board-move-k1"));
      await fireEvent.press(await screen.findByText("In progress"));
      await waitFor(() => expect(fake.calls("PATCH", /tasks\/k1$/)).toHaveLength(1));
      expect(fake.calls("PATCH", /tasks\/k1$/)[0]?.body).toEqual({ status: "in_progress" });
      expect(screen.getByText("In progress (1)")).toBeTruthy();
    });

    it("puts the card back and shows the server's message when the move is refused", async () => {
      await openBoard();
      fake.fail.set("PATCH /api/v1/tasks/k1", {
        status: 409,
        body: {
          error: { code: "CONFLICT", message: "Not allowed now.", details: [], request_id: "r" },
        },
      });
      await fireEvent.press(screen.getByTestId("board-move-k1"));
      await fireEvent.press(await screen.findByText("Done"));
      expect(await screen.findByText("Not allowed now.")).toBeTruthy();
      expect(screen.getByText("To do (2)")).toBeTruthy();
      expect(screen.getByText("Done (0)")).toBeTruthy();
    });

    it("keeps the filters on the board and clears them", async () => {
      await openBoard();
      await fireEvent.press(screen.getByTestId("task-view-all"));
      await waitFor(() =>
        expect(
          fake.calls(
            "GET",
            /tasks\/me\?.*view=all.*page_size=50|tasks\/me\?.*page_size=50.*view=all/,
          ).length,
        ).toBeGreaterThan(0),
      );
      await fireEvent.press(await screen.findByTestId("task-clear-filters"));
      await waitFor(() => expect(screen.queryByTestId("task-clear-filters")).toBeNull());
    });
  });
});

describe("projects", () => {
  it("lists projects with their progress", async () => {
    asUser({});
    fake.projects = [project()];
    await app();
    await go("/projects");
    await screen.findByTestId("project-p1");
    expect(screen.getByText(/20%/)).toBeTruthy();
  });

  it("shows the board columns and the progress", async () => {
    asUser({});
    fake.board = [
      { status: "todo", label: "To do", tasks: [task()] },
      { status: "in_progress", label: "In progress", tasks: [] },
    ];
    await app();
    await go("/project/p1");
    expect(await screen.findByTestId("project-progress")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("project-tab-board"));
    await screen.findByTestId("board-todo");
    expect(screen.getByTestId("board-task-k1")).toBeTruthy();
  });

  it("lets the owner add a member and hides member controls from others", async () => {
    asUser({});
    await app();
    await go("/project/p1");
    await fireEvent.press(await screen.findByTestId("project-tab-members"));
    await fireEvent.press(await screen.findByTestId("member-pick"));
    await fireEvent.press(await screen.findByText("Cy Dube"));
    await fireEvent.press(screen.getByTestId("member-add"));
    await waitFor(() => expect(fake.calls("POST", /projects\/p1\/members$/)).toHaveLength(1));
    expect(fake.calls("POST", /projects\/p1\/members$/)[0]?.body).toEqual({
      employee_id: "e3",
      role: "member",
    });
  });

  it("gives a plain member no member controls", async () => {
    asUser({});
    fake.projectDetail = project({
      my_role: "member",
      can_manage_members: false,
      can_edit: false,
    });
    await app();
    await go("/project/p1");
    await fireEvent.press(await screen.findByTestId("project-tab-members"));
    await screen.findByTestId("member-e1");
    expect(screen.queryByTestId("member-add")).toBeNull();
    expect(screen.queryByTestId("project-delete")).toBeNull();
  });

  it("adds a milestone and ticks one", async () => {
    asUser({});
    await app();
    await go("/project/p1");
    await fireEvent.press(await screen.findByTestId("project-tab-milestones"));
    await fireEvent.press(await screen.findByTestId("milestone-m1"));
    await waitFor(() => expect(fake.calls("PATCH", /milestones\/m1$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /milestones\/m1$/)[0]?.body).toEqual({ done: true });
    await fireEvent.changeText(screen.getByTestId("milestone-name"), "Beta");
    await fireEvent.press(screen.getByTestId("milestone-add"));
    await waitFor(() => expect(fake.calls("POST", /projects\/p1\/milestones$/)).toHaveLength(1));
  });

  it("shows the report with the workload", async () => {
    asUser({ "projects.report.view": ALL });
    await app();
    await go("/projects/report");
    await screen.findByTestId("report-project-p1");
    expect(screen.getByTestId("report-workload-e2")).toBeTruthy();
  });
});

describe("forms", () => {
  it("lists the forms open to me and what I sent", async () => {
    asUser({ "forms.submission.create": OWN });
    fake.openForms = [openForm()];
    fake.mySubmissions = [submission()];
    await app();
    await go("/forms");
    await screen.findByTestId("form-f1");
    expect(screen.getByTestId("submission-s1")).toBeTruthy();
  });

  it("shows a submission of a form without approval as sent", async () => {
    asUser({ "forms.submission.create": OWN });
    fake.openForms = [openForm()];
    fake.mySubmissions = [{ ...submission(), approval_request_id: null }];
    fake.submissionDetail = { ...submission(), approval_request_id: null };
    await app();
    await go("/forms");
    await screen.findByTestId("submission-s1");
    expect(screen.getByText(/Sent/)).toBeTruthy();
    expect(screen.queryByText(/Waiting for approval/)).toBeNull();
  });

  it("fills in a form and sends the answers", async () => {
    asUser({ "forms.submission.create": OWN });
    fake.openForms = [openForm()];
    await app();
    await go("/forms/fill/f1");
    await fireEvent.changeText(await screen.findByTestId("hr-field-subject"), "Screen");
    await fireEvent.press(screen.getByTestId("form-send"));
    await waitFor(() => expect(fake.calls("POST", /forms\/open\/f1$/)).toHaveLength(1));
    expect(fake.calls("POST", /forms\/open\/f1$/)[0]?.body).toEqual({
      values: { subject: "Screen" },
    });
  });

  it("shows the server's problem under the right question", async () => {
    asUser({ "forms.submission.create": OWN });
    fake.openForms = [openForm()];
    fake.fail.set("POST /api/v1/forms/open/f1", {
      status: 400,
      body: {
        error: {
          code: "VALIDATION_ERROR",
          message: "bad",
          details: [
            { field: "values.subject", code: "REQUIRED", message: "This field is required." },
          ],
          request_id: "r",
        },
      },
    });
    await app();
    await go("/forms/fill/f1");
    await screen.findByTestId("hr-field-subject");
    await fireEvent.press(screen.getByTestId("form-send"));
    expect(await screen.findByText("This field is required.")).toBeTruthy();
  });

  it("withdraws a submission that waits for approval", async () => {
    asUser({ "forms.submission.create": OWN });
    await app();
    await go("/forms/my/s1");
    await fireEvent.press(await screen.findByTestId("submission-withdraw"));
    await fireEvent.press(await screen.findByTestId("submission-confirm-confirm"));
    await waitFor(() =>
      expect(fake.calls("POST", /forms\/me\/submissions\/s1\/cancel$/)).toHaveLength(1),
    );
  });

  it("keeps the types of questions that have answers when a manager edits the form", async () => {
    asUser({ "forms.form.manage": ALL });
    fake.forms = [
      {
        ...openForm(),
        audience: "everyone",
        audience_ids: [],
        is_active: true,
        accepts_submissions: true,
        submission_count: 3,
      },
    ];
    await app();
    await go("/admin/form/f1");
    await screen.findByTestId("field-def-0");
    expect(screen.queryByTestId("field-def-0-remove")).toBeNull();
    expect(screen.getByTestId("field-def-0-retired")).toBeTruthy();
  });

  it("offers the CSV of one chosen form", async () => {
    asUser({ "forms.submission.view": ALL });
    fake.submissions = [submission()];
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" } as never);
    await app();
    await go("/forms/submissions");
    await screen.findByTestId("submission-s1");
    await fireEvent.press(screen.getByTestId("submissions-form"));
    await fireEvent.press(await screen.findByTestId("submissions-form-picker-option-f1"));
    await fireEvent.press(screen.getByTestId("submissions-share"));
    await waitFor(() => expect(share).toHaveBeenCalled());
  });
});

describe("print / PDF", () => {
  it("opens my requisition as a PDF in the viewer", async () => {
    asUser({ "requisitions.request.create": OWN });
    await app();
    await go("/requisition/q1");
    await fireEvent.press(await screen.findByTestId("requisition-print"));
    expect(await screen.findByTestId("file-viewer-pdf")).toBeTruthy();
    expect(fake.calls("GET", /requisitions\/me\/q1\/pdf$/)).toHaveLength(1);
  });
});
