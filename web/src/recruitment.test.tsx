/** Recruitment on the web: the public careers page, the menus by right, position requests, the
 * pipeline, scorecards and the hiring dialog, with the API mocked. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import type { Me } from "@orgflow/api-client";

import {
  ADMIN,
  background,
  findNav,
  meHandler,
  page,
  renderApp,
  reaching,
  server,
  startMockServer,
} from "./test-utils";

startMockServer();

const FEATURES = [
  "recruitment.positions",
  "recruitment.openings",
  "recruitment.candidates",
  "recruitment.interviews",
  "recruitment.careers",
];
const withRecruiting = (permissions: string[], scope = "organization"): Me => ({
  ...ADMIN,
  user: { ...ADMIN.user, display_name: "Lima Khatun" },
  employee: { id: "e1", employee_code: "E1", full_name: "Lima Khatun", job_title: "HR Officer" },
  permissions: Object.fromEntries(permissions.map((p) => [p, [scope]])),
  modules: [
    { key: "organization", features: [] },
    { key: "people", features: [] },
    { key: "accounts", features: [] },
    { key: "notifications", features: ["notifications.in-app", "notifications.push"] },
    { key: "approvals", features: [] },
    { key: "recruitment", features: FEATURES },
  ],
});

const STAGES = [
  { id: "s1", name: "Applied", kind: "applied", order: 0 },
  { id: "s2", name: "Screening", kind: "screening", order: 1 },
  { id: "s3", name: "Interview", kind: "interview", order: 2 },
  { id: "s4", name: "Hired", kind: "hired", order: 3 },
  { id: "s5", name: "Rejected", kind: "rejected", order: 4 },
];
const OPENING = {
  id: "o1",
  title: "Sales Executive",
  slug: "sales-executive-abc123",
  careers_path: "/careers/sales-executive-abc123",
  status: "published",
  department: { id: "d1", name: "Sales" },
  branch: { id: "b1", name: "Dhaka Office" },
  headcount: 2,
  employment_type: "full_time",
  description: "Sell **machines**.",
  requirements: "",
  location_text: "Dhaka",
  closing_date: "2031-06-01",
  published_at: "2031-03-01T00:00:00Z",
  show_salary: false,
  salary_min: "40000.00",
  salary_max: "60000.00",
  currency: "BDT",
  hiring_manager: null,
  criteria: ["Skills", "Culture fit"],
  stages: STAGES,
  candidate_count: 1,
  stage_counts: { Applied: 1 },
  position_request_id: null,
};
const CANDIDATE = {
  id: "c1",
  name: "Nadia Rahman",
  opening: { id: "o1", title: "Sales Executive" },
  stage: { id: "s1", name: "Applied", kind: "applied" },
  level: "manage",
  created_at: "2031-03-02T00:00:00Z",
  anonymized: false,
  email: "nadia@example.invalid",
  phone: "",
  source: "careers_page",
  withdrawn: false,
  rejection_reason: "",
  employee_id: null,
};

const HR = ["recruitment.hiring.manage", "people.employee.view"];

describe("menus by right", () => {
  it("shows HR the whole Recruitment group", async () => {
    server.use(meHandler(withRecruiting(HR)), ...background());
    renderApp("/");
    const nav = await findNav();
    for (const name of [
      "Position requests",
      "Job openings",
      "Candidates",
      "Recruitment settings",
    ]) {
      expect(within(nav).getByRole("link", { name })).toBeTruthy();
    }
    expect(within(nav).queryByRole("link", { name: "My interviews" })).toBeNull();
  });

  it("shows an interviewer only their interviews and the candidates of them", async () => {
    server.use(
      meHandler(reaching(withRecruiting(["recruitment.interview.conduct"], "own"), "own")),
      ...background(),
    );
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "My interviews" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Candidates" })).toBeTruthy();
    expect(within(nav).queryByRole("link", { name: "Job openings" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Recruitment settings" })).toBeNull();
  });

  it("shows nothing to a person with no recruitment right", async () => {
    server.use(meHandler(withRecruiting([], "own")), ...background());
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).queryByRole("link", { name: "Position requests" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Candidates" })).toBeNull();
  });

  it("shows 'No access' on a page the person has no right to", async () => {
    server.use(
      meHandler(withRecruiting(["recruitment.position.request"], "department")),
      ...background(),
    );
    renderApp("/recruitment/settings");
    expect(await screen.findByText("No access")).toBeTruthy();
  });
});

describe("position request", () => {
  const ask = (permissions: string[]) => {
    const sent: unknown[] = [];
    server.use(
      meHandler(withRecruiting(permissions, "department")),
      ...background(),
      http.get("*/api/v1/recruitment/positions", () => page([])),
      http.post("*/api/v1/recruitment/positions", async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ id: "p1" }, { status: 201 });
      }),
    );
    return sent;
  };

  it("hides the salary range from a department head and names what is missing", async () => {
    ask(["recruitment.position.request"]);
    renderApp("/recruitment/positions");
    fireEvent.click(await screen.findByRole("button", { name: "Ask for a position" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText("Salary from")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText("Enter a title.")).toBeTruthy();
    expect(within(dialog).getByText("Enter a reason.")).toBeTruthy();
  });

  it("shows HR the salary fields", async () => {
    ask(HR);
    renderApp("/recruitment/positions");
    fireEvent.click(await screen.findByRole("button", { name: "Ask for a position" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Salary from")).toBeTruthy();
  });
});

describe("pipeline", () => {
  const open = (extra: Parameters<typeof server.use>) => {
    server.use(
      meHandler(withRecruiting(HR)),
      ...background(),
      http.get("*/api/v1/recruitment/openings/o1", () => HttpResponse.json(OPENING)),
      http.get("*/api/v1/recruitment/openings/o1/candidates", () => HttpResponse.json([CANDIDATE])),
      ...extra,
    );
  };

  it("moves a card with the Move to menu", async () => {
    let sent: unknown = null;
    open([
      http.post("*/api/v1/recruitment/candidates/c1/move", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({});
      }),
    ]);
    renderApp("/recruitment/openings/o1?tab=candidates");
    fireEvent.click(await screen.findByRole("button", { name: "Move Nadia Rahman" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Interview" }));
    await waitFor(() => expect(sent).toEqual({ stage_id: "s3" }));
  });

  it("asks for a reason before it rejects and sends it", async () => {
    let sent: unknown = null;
    open([
      http.post("*/api/v1/recruitment/candidates/c1/move", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({});
      }),
    ]);
    renderApp("/recruitment/openings/o1?tab=candidates");
    fireEvent.click(await screen.findByRole("button", { name: "Move Nadia Rahman" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rejected" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Reject" }));
    expect(await within(dialog).findByText("Enter a reason.")).toBeTruthy();
    expect(sent).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: "Not a fit" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reject" }));
    await waitFor(() =>
      expect(sent).toEqual({ stage_id: "s5", reason: "Not a fit", withdrawn: false }),
    );
  });

  it("sends a card for 'Hired' to the hire page instead of moving it", async () => {
    let moved = false;
    open([
      http.post("*/api/v1/recruitment/candidates/c1/move", () => {
        moved = true;
        return HttpResponse.json({});
      }),
      http.get("*/api/v1/recruitment/candidates/c1", () =>
        HttpResponse.json({ ...CANDIDATE, history: [], interviews: [], offer: null, cv: [] }),
      ),
    ]);
    renderApp("/recruitment/openings/o1?tab=candidates");
    fireEvent.click(await screen.findByRole("button", { name: "Move Nadia Rahman" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Hired" }));
    expect(await screen.findByRole("heading", { name: "Nadia Rahman" })).toBeTruthy();
    expect(moved).toBe(false);
  });
});

describe("recruitment settings", () => {
  const SETTINGS = {
    retention_months: 12,
    stages: [
      { name: "Applied", kind: "applied" },
      { name: "Hired", kind: "hired" },
      { name: "Rejected", kind: "rejected" },
    ],
    criteria: ["Skills"],
    removed_total: 3,
  };

  it("renames a stage and adds a criterion, sending each list with its kinds", async () => {
    const sent: Record<string, unknown>[] = [];
    server.use(
      meHandler(withRecruiting(HR)),
      ...background(),
      http.get("*/api/v1/recruitment/settings", () => HttpResponse.json(SETTINGS)),
      http.put("*/api/v1/recruitment/settings", async ({ request }) => {
        sent.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(SETTINGS);
      }),
    );
    renderApp("/recruitment/settings");
    expect(await screen.findByText("Candidates whose data was removed so far: 3")).toBeTruthy();
    const names = await screen.findAllByLabelText("Stage name");
    fireEvent.change(names[0] as HTMLElement, { target: { value: "New" } });
    expect(screen.queryByRole("button", { name: "Remove Applied" })).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Save" })[1] as HTMLElement);
    await waitFor(() =>
      expect(sent[0]).toEqual({
        stages: [
          { name: "New", kind: "applied" },
          { name: "Hired", kind: "hired" },
          { name: "Rejected", kind: "rejected" },
        ],
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add a criterion" }));
    const criteria = screen.getAllByLabelText("Criterion");
    fireEvent.change(criteria[1] as HTMLElement, { target: { value: "Languages" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Save" })[2] as HTMLElement);
    await waitFor(() => expect(sent[1]).toEqual({ criteria: ["Skills", "Languages"] }));
  });
});

describe("hire", () => {
  it("offers to link the existing employee when the email is taken", async () => {
    const bodies: unknown[] = [];
    server.use(
      meHandler(withRecruiting([...HR, "people.employee.create"])),
      ...background(),
      http.get("*/api/v1/recruitment/candidates/c1", () =>
        HttpResponse.json({
          ...CANDIDATE,
          history: [],
          interviews: [],
          cv: [],
          offer: {
            id: "f1",
            salary: "50000.00",
            currency: "BDT",
            start_date: "2031-04-01",
            notes: "",
            status: "extended",
          },
        }),
      ),
      http.get("*/api/v1/recruitment/openings/o1", () => HttpResponse.json(OPENING)),
      http.post("*/api/v1/recruitment/candidates/c1/hire", async ({ request }) => {
        const body = (await request.json()) as Record<string, string>;
        bodies.push(body);
        if (body.link_employee_id)
          return HttpResponse.json({ ...CANDIDATE, employee: { id: "e9", created: false } });
        return HttpResponse.json(
          {
            error: {
              code: "CONFLICT",
              message: "An employee with this email already exists: Dina (E4).",
              details: [{ field: "link_employee_id", code: "EMPLOYEE_EXISTS", message: "e9" }],
            },
          },
          { status: 409 },
        );
      }),
    );
    renderApp("/recruitment/candidates/c1");
    fireEvent.click(await screen.findByRole("button", { name: "Hire" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Hire" }));
    fireEvent.click(
      await within(dialog).findByRole("button", { name: /Link the existing employee/ }),
    );
    await waitFor(() => expect(bodies).toContainEqual({ link_employee_id: "e9" }));
  });
});

describe("scorecard", () => {
  const INTERVIEW = {
    id: "i1",
    candidate: { id: "c1", name: "Nadia Rahman" },
    opening: { id: "o1", title: "Sales Executive" },
    scheduled_at: "2031-03-10T03:00:00Z",
    duration_minutes: 45,
    place: "Room 2",
    status: "scheduled",
    criteria: ["Skills", "Culture fit"],
    scorecards: [
      {
        id: "k1",
        interviewer: { id: "u1", name: "Lima Khatun" },
        mine: true,
        submitted_at: null,
        ratings: {},
        recommendation: "",
        note: "",
      },
    ],
  };

  it("needs every rating before it submits, then sends the scorecard", async () => {
    const bodies: Record<string, unknown>[] = [];
    server.use(
      meHandler(withRecruiting(["recruitment.interview.conduct"], "own")),
      ...background(),
      http.get("*/api/v1/recruitment/interviews/mine", () => HttpResponse.json([INTERVIEW])),
      http.put("*/api/v1/recruitment/interviews/i1/scorecard", async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(INTERVIEW);
      }),
    );
    renderApp("/recruitment/interviews");
    fireEvent.click(await screen.findByRole("button", { name: /Open my scorecard/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Submit scorecard" }));
    expect(await within(dialog).findByText("Rate every criterion before you submit.")).toBeTruthy();
    expect(bodies).toHaveLength(0);
    const skills = within(dialog).getByRole("group", { name: /Skills/ });
    fireEvent.click(within(skills).getByRole("radio", { name: "4" }));
    const culture = within(dialog).getByRole("group", { name: /Culture fit/ });
    fireEvent.click(within(culture).getByRole("radio", { name: "5" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: "Hire" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Submit scorecard" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      ratings: { Skills: 4, "Culture fit": 5 },
      recommendation: "hire",
      submit: true,
    });
  });
});

describe("the careers page", () => {
  const LISTING = {
    slug: "sales-executive-abc123",
    title: "Sales Executive",
    department: "Sales",
    office: "Dhaka Office",
    location: "Dhaka",
    employment_type: "full_time",
    closing_date: "2031-06-01",
    published_on: "2031-03-01",
  };
  const DETAIL = {
    ...LISTING,
    description: "Sell **machines**.",
    requirements: "Two years.",
    salary_range: "",
    accepting: true,
  };
  const publicServer = (accepting = true) =>
    server.use(
      meHandler(null),
      http.get("*/api/v1/careers/openings", ({ request }) => {
        const q = new URL(request.url).searchParams.get("q") ?? "";
        const rows = q && !"sales".includes(q.toLowerCase()) ? [] : [LISTING];
        return HttpResponse.json({ organization: { name: "ZOJE" }, results: rows });
      }),
      http.get("*/api/v1/careers/openings/sales-executive-abc123", () =>
        HttpResponse.json({ organization: { name: "ZOJE" }, opening: { ...DETAIL, accepting } }),
      ),
      http.get("*/api/v1/careers/openings/none", () =>
        HttpResponse.json({ error: { code: "NOT_FOUND" } }, { status: 404 }),
      ),
    );

  it("lists the open positions without asking who the visitor is", async () => {
    publicServer();
    renderApp("/careers");
    expect(await screen.findByRole("link", { name: "Sales Executive" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "ZOJE" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Main navigation" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Search positions"), { target: { value: "xyz" } });
    expect(await screen.findByText(/no open positions/i)).toBeTruthy();
  });

  it("shows a position and refuses to send an incomplete application", async () => {
    publicServer();
    renderApp("/careers/sales-executive-abc123");
    expect(await screen.findByRole("heading", { name: "Sales Executive" })).toBeTruthy();
    expect(screen.getByText("machines").tagName).toBe("STRONG");
    fireEvent.click(screen.getByRole("button", { name: "Send my application" }));
    expect(await screen.findByText("Enter your name.")).toBeTruthy();
    expect(screen.getByText("Enter a valid email address.")).toBeTruthy();
    expect(screen.getByText("Attach your CV.")).toBeTruthy();
    expect(screen.getByText("Please agree to continue.")).toBeTruthy();
  });

  it("sends the application with the CV and shows the confirmation", async () => {
    publicServer();
    let form: FormData | null = null;
    let credentials = "";
    const real = globalThis.fetch;
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!url.includes("/apply")) return real(input, init);
        form = init?.body as FormData;
        credentials = String(init?.credentials ?? "");
        return new Response(JSON.stringify({ message: "ok" }), { status: 202 });
      });
    renderApp("/careers/sales-executive-abc123");
    await screen.findByRole("heading", { name: "Sales Executive" });
    fireEvent.change(screen.getByLabelText(/Full name/), { target: { value: "Nadia Rahman" } });
    fireEvent.change(screen.getByLabelText(/Email address/), {
      target: { value: "nadia@example.invalid" },
    });
    const file = new File(["%PDF-1.4"], "cv.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText(/Your CV/), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Send my application" }));
    expect(
      await screen.findByText("Thank you, we received your application for Sales Executive."),
    ).toBeTruthy();
    const sent = form as unknown as FormData;
    expect(sent.get("name")).toBe("Nadia Rahman");
    expect(sent.get("consent")).toBe("true");
    expect(sent.get("website")).toBe("");
    expect((sent.get("cv") as File).name).toBe("cv.pdf");
    expect(credentials).toBe("omit");
    spy.mockRestore();
  });

  it("says so when the position no longer accepts applications", async () => {
    publicServer(false);
    renderApp("/careers/sales-executive-abc123");
    expect(await screen.findByText(/no longer accepts applications/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send my application" })).toBeNull();
  });

  it("shows a plain message for a position that does not exist", async () => {
    publicServer();
    renderApp("/careers/none");
    expect(await screen.findByText("This position is not available.")).toBeTruthy();
  });

  it("tells a visitor who sent too many applications to wait", async () => {
    publicServer();
    server.use(
      http.post("*/api/v1/careers/openings/sales-executive-abc123/apply", () =>
        HttpResponse.json({ error: { code: "RATE_LIMITED" } }, { status: 429 }),
      ),
    );
    renderApp("/careers/sales-executive-abc123");
    await screen.findByRole("heading", { name: "Sales Executive" });
    fireEvent.change(screen.getByLabelText(/Full name/), { target: { value: "Nadia" } });
    fireEvent.change(screen.getByLabelText(/Email address/), { target: { value: "a@b.co" } });
    fireEvent.change(screen.getByLabelText(/Your CV/), {
      target: { files: [new File(["x"], "cv.pdf", { type: "application/pdf" })] },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Send my application" }));
    expect(await screen.findByText(/Too many applications/)).toBeTruthy();
  });
});
