/** Performance reviews on the web: menus by module and right, my reviews, the review page (privacy,
 * ratings, read-only after submit, confirmations), review cycles and the increment panel, with the
 * API mocked. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Me } from "@orgflow/api-client";

import {
  ADMIN,
  background,
  findNav,
  meHandler,
  page,
  renderApp,
  server,
  startMockServer,
} from "./test-utils";

startMockServer();

const FEATURES = ["performance.cycles", "performance.increments"];
const withPerf = (permissions: string[], on = true, scope = "organization"): Me => ({
  ...ADMIN,
  user: { ...ADMIN.user, display_name: "Asha Rahman" },
  employee: { id: "e1", employee_code: "E1", full_name: "Asha Rahman", job_title: "Engineer" },
  permissions: Object.fromEntries(permissions.map((p) => [p, [scope]])),
  modules: [
    { key: "organization", features: [] },
    { key: "people", features: [] },
    { key: "accounts", features: [] },
    { key: "notifications", features: ["notifications.in-app", "notifications.push"] },
    { key: "approvals", features: [] },
    ...(on ? [{ key: "performance", features: FEATURES }] : []),
  ],
});

const SCALE = [
  { value: 1, label: "Needs improvement" },
  { value: 2, label: "Below expectations" },
  { value: 3, label: "Meets expectations" },
  { value: 4, label: "Exceeds expectations" },
  { value: 5, label: "Outstanding" },
];
const COMPETENCIES = [
  { id: "k1", name: "Job knowledge", description: "" },
  { id: "k2", name: "Teamwork", description: "" },
];
const ROW = {
  id: "r1",
  cycle: { id: "c1", name: "Mid-year review 2026", status: "open" },
  employee: { id: "e1", name: "Asha Rahman", job_title: "Engineer", department: "Service" },
  manager: { id: "e2", name: "Mina Chowdhury" },
  signoff: null,
  status: "self_review",
  status_label: "Waiting for the self review",
  waiting_on: { role: "employee", person: { id: "e1", name: "Asha Rahman" } },
  needs_reviewer: false,
  due: "2031-06-30",
  my_roles: ["employee"],
  released_at: null,
  acknowledged_at: null,
};
const DETAIL = {
  ...ROW,
  competencies: COMPETENCIES,
  scale: SCALE,
  cycle: {
    id: "c1",
    name: "Mid-year review 2026",
    status: "open",
    period_start: "2031-01-01",
    period_end: "2031-06-30",
    self_due: "2031-06-30",
    manager_due: "2031-07-15",
    signoff_due: null,
    skip_level: false,
  },
  content_visible: true,
  submitted_steps: [],
  submissions: [],
  drafts: {},
  can: { write_step: ["self"], set_reviewer: false, release: false, propose_increment: false },
};
const SUBMITTED_SELF = {
  step: "self",
  author_name: "Asha Rahman",
  submitted_at: "2031-06-01T08:00:00Z",
  ratings: [
    { competency_id: "k1", name: "Job knowledge", rating: 4, comment: "Strong" },
    { competency_id: "k2", name: "Teamwork", rating: 3, comment: "" },
  ],
  overall_rating: null,
  comments: "A good half year.",
  goals: "Lead a project.",
  agree: null,
};

const open = (me: Me, ...extra: Parameters<typeof server.use>) =>
  server.use(meHandler(me), ...background(), ...extra);

describe("menus", () => {
  it("shows the Performance group by module and right", async () => {
    open(withPerf(["performance.cycle.manage"]));
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "My reviews" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Review cycles" })).toBeTruthy();
    expect(within(nav).queryByRole("link", { name: "Team reviews" })).toBeNull();
  });

  it("gives a reviewer Team reviews and nothing about cycles", async () => {
    open(withPerf(["performance.review.conduct"], true, "reports"));
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "Team reviews" })).toBeTruthy();
    expect(within(nav).queryByRole("link", { name: "Review cycles" })).toBeNull();
  });

  it("hides every Performance entry while the module is off", async () => {
    open(withPerf(["performance.cycle.manage", "performance.review.view_all"], false));
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).queryByRole("link", { name: "My reviews" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Review cycles" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Team reviews" })).toBeNull();
  });

  it("answers 'Page not found' on a direct link while the module is off", async () => {
    open(withPerf([], false));
    renderApp("/performance");
    expect(await screen.findByText("Page not found")).toBeTruthy();
  });

  it("answers 'No access' to the cycles page without the right", async () => {
    open(withPerf([]));
    renderApp("/performance/cycles");
    expect(await screen.findByText("No access")).toBeTruthy();
  });
});

describe("my reviews", () => {
  it("lists my reviews in the shared table with status and due date", async () => {
    open(
      withPerf([]),
      http.get("*/api/v1/performance/reviews/mine", () => page([ROW])),
    );
    renderApp("/performance");
    const table = await screen.findByRole("table");
    expect(table.className).toBe("data-table");
    expect(within(table).getByRole("cell", { name: "Mid-year review 2026" })).toBeTruthy();
    expect(within(table).getByText("Waiting for the self review")).toBeTruthy();
    expect(
      within(table)
        .getByRole("link", { name: /Open review/ })
        .getAttribute("href"),
    ).toBe("/performance/reviews/r1");
  });

  it("says so when there is nothing", async () => {
    open(
      withPerf([]),
      http.get("*/api/v1/performance/reviews/mine", () => page([])),
    );
    renderApp("/performance");
    expect(await screen.findByText("You have no performance reviews yet.")).toBeTruthy();
  });

  it("shows the server's message when the list fails", async () => {
    open(
      withPerf([]),
      http.get("*/api/v1/performance/reviews/mine", () =>
        HttpResponse.json(
          { error: { code: "UNKNOWN", message: "Broken", details: [], request_id: "r" } },
          { status: 500 },
        ),
      ),
    );
    renderApp("/performance");
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});

describe("team reviews", () => {
  it("lists the reviews assigned to me with the employee first", async () => {
    open(
      withPerf(["performance.review.conduct"], true, "reports"),
      http.get("*/api/v1/performance/reviews/assigned", () =>
        page([{ ...ROW, my_roles: ["manager"], status: "manager_review" }]),
      ),
    );
    renderApp("/performance/team");
    const table = await screen.findByRole("table");
    expect(within(table).getAllByText("Asha Rahman").length).toBeGreaterThan(0);
    expect(within(table).getByText("Waiting for the manager")).toBeTruthy();
  });

  it("offers HR a switch to every review", async () => {
    let asked = "";
    open(
      withPerf(["performance.review.view_all"]),
      http.get("*/api/v1/performance/reviews/assigned", () => page([])),
      http.get("*/api/v1/performance/reviews", ({ request }) => {
        asked = request.url;
        return page([ROW]);
      }),
    );
    renderApp("/performance/team");
    fireEvent.click(await screen.findByRole("radio", { name: "All reviews" }));
    expect(await screen.findByText("Asha Rahman")).toBeTruthy();
    expect(asked).toContain("/performance/reviews");
  });
});

describe("self review", () => {
  const sendable = (detail: Record<string, unknown> = DETAIL) => {
    const calls: { method: string; body: Record<string, unknown> }[] = [];
    let submitted = false;
    const after = {
      ...DETAIL,
      status: "manager_review",
      can: { ...DETAIL.can, write_step: [] },
      submitted_steps: ["self"],
      submissions: [SUBMITTED_SELF],
    };
    open(
      withPerf([]),
      http.get("*/api/v1/performance/reviews/r1", () =>
        HttpResponse.json(submitted ? after : detail),
      ),
      http.put("*/api/v1/performance/reviews/r1/steps/self", async ({ request }) => {
        calls.push({ method: "PUT", body: (await request.json()) as Record<string, unknown> });
        return HttpResponse.json(detail);
      }),
      http.post("*/api/v1/performance/reviews/r1/steps/self", async ({ request }) => {
        calls.push({ method: "POST", body: (await request.json()) as Record<string, unknown> });
        submitted = true;
        return HttpResponse.json(after);
      }),
    );
    return calls;
  };
  const rate = (name: string, value: number) => {
    const group = screen.getByRole("group", { name: `${name}: rating from 1 to 5` });
    fireEvent.click(within(group).getByRole("radio", { name: new RegExp(`^${value} `) }));
  };

  it("names the first competency without a rating and sends nothing", async () => {
    const calls = sendable();
    renderApp("/performance/reviews/r1");
    fireEvent.click(await screen.findByRole("button", { name: "Submit self review" }));
    expect(await screen.findByText("Give Job knowledge a rating from 1 to 5.")).toBeTruthy();
    rate("Job knowledge", 4);
    fireEvent.click(screen.getByRole("button", { name: "Submit self review" }));
    expect(await screen.findByText("Give Teamwork a rating from 1 to 5.")).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it("offers exactly the ratings 1 to 5, each with its label", async () => {
    sendable();
    renderApp("/performance/reviews/r1");
    const group = await screen.findByRole("group", { name: "Job knowledge: rating from 1 to 5" });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((r) => r.getAttribute("aria-label"))).toEqual([
      "1 Needs improvement",
      "2 Below expectations",
      "3 Meets expectations",
      "4 Exceeds expectations",
      "5 Outstanding",
    ]);
  });

  it("saves a draft without the checks", async () => {
    const calls = sendable();
    renderApp("/performance/reviews/r1");
    fireEvent.change(await screen.findByLabelText("Goals for the next period"), {
      target: { value: "Lead a project" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.method).toBe("PUT");
    expect(calls[0]?.body.goals).toBe("Lead a project");
    expect(await screen.findByText("Draft saved.")).toBeTruthy();
  });

  it("asks for confirmation, submits, then shows the review read-only", async () => {
    const calls = sendable();
    renderApp("/performance/reviews/r1");
    await screen.findByRole("button", { name: "Submit self review" });
    rate("Job knowledge", 4);
    rate("Teamwork", 3);
    fireEvent.click(screen.getByRole("button", { name: "Submit self review" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Once you submit it, you cannot change it.")).toBeTruthy();
    expect(calls).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.body.ratings).toEqual([
      { competency_id: "k1", rating: 4, comment: "" },
      { competency_id: "k2", rating: 3, comment: "" },
    ]);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Submit self review" })).toBeNull(),
    );
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    expect(screen.getByText("4 · Exceeds expectations")).toBeTruthy();
    expect(screen.getByText("Lead a project.")).toBeTruthy();
  });

  it("is read-only when the step is already submitted", async () => {
    open(
      withPerf([]),
      http.get("*/api/v1/performance/reviews/r1", () =>
        HttpResponse.json({
          ...DETAIL,
          status: "manager_review",
          can: { ...DETAIL.can, write_step: [] },
          submitted_steps: ["self"],
          submissions: [SUBMITTED_SELF],
        }),
      ),
    );
    renderApp("/performance/reviews/r1");
    expect(await screen.findByText("A good half year.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Submit/ })).toBeNull();
    expect(screen.queryByLabelText("Goals for the next period")).toBeNull();
    expect(
      screen.getByText("The manager's review is shared with you after HR releases the result."),
    ).toBeTruthy();
  });

  it("restores the saved draft into the form", async () => {
    sendable({
      ...DETAIL,
      drafts: {
        self: {
          ratings: [{ competency_id: "k1", rating: 5, comment: "" }],
          comments: "Draft words",
          goals: "",
        },
      },
    });
    renderApp("/performance/reviews/r1");
    expect(await screen.findByDisplayValue("Draft words")).toBeTruthy();
    const group = screen.getByRole("group", { name: "Job knowledge: rating from 1 to 5" });
    expect((within(group).getByRole("radio", { name: /^5 / }) as HTMLInputElement).checked).toBe(
      true,
    );
  });
});

describe("manager, sign-off and acknowledgement", () => {
  it("requires an overall rating from the manager", async () => {
    const posted: unknown[] = [];
    open(
      withPerf(["performance.review.conduct"], true, "reports"),
      http.get("*/api/v1/performance/reviews/r1", () =>
        HttpResponse.json({
          ...DETAIL,
          my_roles: ["manager"],
          status: "manager_review",
          submitted_steps: ["self"],
          submissions: [SUBMITTED_SELF],
          can: { ...DETAIL.can, write_step: ["manager"] },
        }),
      ),
      http.post("*/api/v1/performance/reviews/r1/steps/manager", async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json(DETAIL);
      }),
    );
    renderApp("/performance/reviews/r1");
    // The employee's self review is shown read-only above the manager's form.
    expect(await screen.findByText("A good half year.")).toBeTruthy();
    for (const name of ["Job knowledge", "Teamwork"]) {
      const group = screen.getByRole("group", { name: `${name}: rating from 1 to 5` });
      fireEvent.click(within(group).getByRole("radio", { name: /^3 / }));
    }
    fireEvent.click(screen.getByRole("button", { name: "Submit manager review" }));
    expect(await screen.findByText("Give an overall rating from 1 to 5.")).toBeTruthy();
    expect(posted).toEqual([]);
  });

  it("shows the sign-off person only a comment box", async () => {
    open(
      withPerf([]),
      http.get("*/api/v1/performance/reviews/r1", () =>
        HttpResponse.json({
          ...DETAIL,
          my_roles: ["signoff"],
          status: "signoff",
          can: { ...DETAIL.can, write_step: ["signoff"] },
        }),
      ),
    );
    renderApp("/performance/reviews/r1");
    expect(await screen.findByLabelText("Comments for the sign-off")).toBeTruthy();
    expect(screen.queryByRole("group", { name: /rating from 1 to 5/ })).toBeNull();
  });

  it("asks the employee to say whether they agree", async () => {
    const posted: unknown[] = [];
    open(
      withPerf([]),
      http.get("*/api/v1/performance/reviews/r1", () =>
        HttpResponse.json({
          ...DETAIL,
          status: "released",
          can: { ...DETAIL.can, write_step: ["acknowledge"] },
        }),
      ),
      http.post("*/api/v1/performance/reviews/r1/steps/acknowledge", async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json({ ...DETAIL, status: "acknowledged" });
      }),
    );
    renderApp("/performance/reviews/r1");
    fireEvent.click(await screen.findByRole("button", { name: "Submit acknowledgement" }));
    expect(await screen.findByText("Say whether you agree.")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "I do not agree with this review" }));
    fireEvent.change(screen.getByLabelText("Comments (optional)"), {
      target: { value: "See notes" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit acknowledgement" }));
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Submit" }),
    );
    await waitFor(() => expect(posted).toEqual([{ agree: false, comments: "See notes" }]));
  });
});

describe("privacy", () => {
  it("shows a cycle manager the status but no content", async () => {
    open(
      withPerf(["performance.cycle.manage"]),
      http.get("*/api/v1/performance/reviews/r1", () =>
        HttpResponse.json({
          ...DETAIL,
          my_roles: ["cycle_manager"],
          content_visible: false,
          submissions: [],
          can: { ...DETAIL.can, write_step: [] },
        }),
      ),
    );
    renderApp("/performance/reviews/r1");
    expect(
      await screen.findByText("You can see the status of this review, not what was written in it."),
    ).toBeTruthy();
    expect(screen.queryByText("A good half year.")).toBeNull();
    expect(screen.queryByRole("button", { name: /Submit/ })).toBeNull();
  });

  it("answers 'Page not found' for a review that is not mine", async () => {
    open(
      withPerf([]),
      http.get("*/api/v1/performance/reviews/r9", () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "x", details: [], request_id: "r" } },
          { status: 404 },
        ),
      ),
    );
    renderApp("/performance/reviews/r9");
    expect(await screen.findByText("Page not found")).toBeTruthy();
  });

  it("offers release and reviewer change only when the server says so", async () => {
    const released: string[] = [];
    open(
      withPerf(["performance.cycle.manage"]),
      http.get("*/api/v1/performance/reviews/r1", () =>
        HttpResponse.json({
          ...DETAIL,
          my_roles: ["cycle_manager"],
          status: "ready",
          can: { write_step: [], set_reviewer: false, release: true, propose_increment: false },
        }),
      ),
      http.post("*/api/v1/performance/reviews/r1/release", () => {
        released.push("r1");
        return HttpResponse.json({ ...DETAIL, status: "released" });
      }),
    );
    renderApp("/performance/reviews/r1");
    expect(screen.queryByRole("button", { name: "Reviewer" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Release to the employee" }));
    const dialog = await screen.findByRole("dialog");
    expect(released).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Release to the employee" }));
    await waitFor(() => expect(released).toEqual(["r1"]));
  });
});

describe("increment panel", () => {
  const HR = ["performance.cycle.manage", "performance.increment.propose"];
  const with_ = (can: boolean, posted: unknown[] = []) =>
    open(
      withPerf(HR),
      http.get("*/api/v1/performance/reviews/r1", () =>
        HttpResponse.json({
          ...DETAIL,
          my_roles: ["cycle_manager", "hr"],
          status: "ready",
          can: { write_step: [], set_reviewer: false, release: true, propose_increment: can },
        }),
      ),
      http.get("*/api/v1/performance/reviews/r1/increments", () =>
        HttpResponse.json({
          results: [
            {
              id: "i1",
              review_id: "r1",
              percent: "10.00",
              new_basic: null,
              effective_from: "2031-08-01",
              reason: "Strong year",
              proposed_by: "Lima Khatun",
              proposed_at: "2031-07-20T08:00:00Z",
              status: "pending",
            },
          ],
        }),
      ),
      http.post("*/api/v1/performance/reviews/r1/increments", async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json({ results: [] }, { status: 202 });
      }),
    );

  it("is not on the page without the proposal right", async () => {
    with_(false);
    renderApp("/performance/reviews/r1");
    await screen.findByRole("button", { name: "Release to the employee" });
    expect(screen.queryByRole("form", { name: "Salary increment" })).toBeNull();
  });

  it("shows the pending proposal and checks the percent before sending", async () => {
    const posted: unknown[] = [];
    with_(true, posted);
    renderApp("/performance/reviews/r1");
    expect(await screen.findByText("Waiting for approval")).toBeTruthy();
    expect(screen.getByText("10.00%")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Percent"), { target: { value: "150" } });
    fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2031-09-01" } });
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Promotion" } });
    fireEvent.click(screen.getByRole("button", { name: "Propose increment" }));
    expect(await screen.findByText("The percent must be between 0 and 100.")).toBeTruthy();
    expect(posted).toEqual([]);
    fireEvent.change(screen.getByLabelText("Percent"), { target: { value: "8" } });
    fireEvent.click(screen.getByRole("button", { name: "Propose increment" }));
    await waitFor(() =>
      expect(posted).toEqual([{ percent: "8", effective_from: "2031-09-01", reason: "Promotion" }]),
    );
  });
});

describe("review cycles", () => {
  const CYCLE = {
    id: "c1",
    name: "Mid-year review 2026",
    period_start: "2031-01-01",
    period_end: "2031-06-30",
    self_due: "2031-06-30",
    manager_due: "2031-07-15",
    signoff_due: null,
    skip_level: false,
    scope: "all",
    departments: [],
    branches: [],
    status: "draft",
    competencies: COMPETENCIES,
    scale: SCALE,
    progress: {},
    review_count: 0,
  };
  const MANAGE = ["performance.cycle.manage", "people.employee.view"];

  it("lists the cycles in the shared table", async () => {
    open(
      withPerf(MANAGE),
      http.get("*/api/v1/performance/cycles", () => page([{ ...CYCLE, review_count: 12 }])),
    );
    renderApp("/performance/cycles");
    const table = await screen.findByRole("table");
    expect(table.className).toBe("data-table");
    expect(within(table).getByRole("link", { name: "Mid-year review 2026" })).toBeTruthy();
    expect(within(table).getByText("12").className).toContain("cell-num");
  });

  it("says what is missing before it creates a cycle", async () => {
    const posted: unknown[] = [];
    open(
      withPerf(MANAGE),
      http.get("*/api/v1/departments", () => page([])),
      http.get("*/api/v1/branches", () => page([])),
      http.post("*/api/v1/performance/cycles", async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json(CYCLE, { status: 201 });
      }),
    );
    renderApp("/performance/cycles/new");
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    expect(await screen.findByText("Enter a name.")).toBeTruthy();
    expect(posted).toEqual([]);
    // The five usual competencies are offered, and one can be removed.
    expect(screen.getAllByLabelText("Competency")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: "Remove Initiative" }));
    expect(screen.getAllByLabelText("Competency")).toHaveLength(4);
  });

  it("sends the new cycle with its competencies", async () => {
    const posted: Record<string, unknown>[] = [];
    open(
      withPerf(MANAGE),
      http.get("*/api/v1/departments", () => page([])),
      http.get("*/api/v1/branches", () => page([])),
      http.get("*/api/v1/performance/cycles/c1", () => HttpResponse.json(CYCLE)),
      http.post("*/api/v1/performance/cycles", async ({ request }) => {
        posted.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(CYCLE, { status: 201 });
      }),
    );
    renderApp("/performance/cycles/new");
    fireEvent.change(await screen.findByLabelText(/^Name/), { target: { value: "Year end" } });
    for (const [label, value] of [
      ["Period starts", "2031-01-01"],
      ["Period ends", "2031-12-31"],
      ["Self review due", "2031-12-15"],
      ["Manager review due", "2031-12-31"],
    ] as const)
      fireEvent.change(screen.getByLabelText(new RegExp(`^${label}`)), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({
      name: "Year end",
      scope: "all",
      skip_level: false,
      signoff_due: null,
    });
    expect((posted[0]?.competencies as unknown[]).length).toBe(5);
  });

  it("confirms before it opens a cycle", async () => {
    let opened = 0;
    open(
      withPerf(MANAGE),
      http.get("*/api/v1/performance/cycles/c1", () => HttpResponse.json(CYCLE)),
      http.post("*/api/v1/performance/cycles/c1/open", () => {
        opened += 1;
        return HttpResponse.json({
          cycle: { ...CYCLE, status: "open" },
          created: 3,
          skipped: [{ employee_id: "e8", reason: "NO_ACCOUNT" }],
        });
      }),
    );
    renderApp("/performance/cycles/c1");
    fireEvent.click(await screen.findByRole("button", { name: "Open cycle" }));
    const dialog = await screen.findByRole("dialog");
    expect(opened).toBe(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Open cycle" }));
    await waitFor(() => expect(opened).toBe(1));
    expect(await screen.findByText("1 people were left out: they have no account.")).toBeTruthy();
  });

  it("shows the progress of an open cycle and lets HR choose a reviewer", async () => {
    const chosen: unknown[] = [];
    const noManager = { ...ROW, manager: null, needs_reviewer: true, my_roles: ["cycle_manager"] };
    open(
      withPerf(MANAGE),
      http.get("*/api/v1/performance/cycles/c1", () =>
        HttpResponse.json({
          ...CYCLE,
          status: "open",
          review_count: 1,
          progress: { self_review: 1 },
        }),
      ),
      http.get("*/api/v1/performance/reviews", () => page([noManager])),
      http.get("*/api/v1/performance/reviewers", () =>
        HttpResponse.json({ results: [{ id: "e2", name: "Mina Chowdhury" }] }),
      ),
      http.post("*/api/v1/performance/reviews/r1/reviewer", async ({ request }) => {
        chosen.push(await request.json());
        return HttpResponse.json(DETAIL);
      }),
    );
    renderApp("/performance/cycles/c1");
    const tables = await screen.findAllByRole("table");
    expect(tables.every((table) => table.className === "data-table")).toBe(true);
    expect(await screen.findByText("No manager")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Choose a reviewer/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Choose a reviewer")).toBeTruthy();
    expect(chosen).toEqual([]);
    const input = within(dialog).getByRole("combobox", { name: "Manager" });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "Mina" } });
    fireEvent.click(await screen.findByRole("option", { name: /Mina Chowdhury/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(chosen).toEqual([{ manager_id: "e2" }]));
  });
});
