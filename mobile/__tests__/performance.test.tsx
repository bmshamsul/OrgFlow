/** Performance reviews on Android: an employee's own reviews (self review, results,
 * acknowledgement) and a reviewer's team reviews. The server is a small fake layered on the admin
 * fake; assertions read the requests it received. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { router } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { AppState } from "react-native";

import { routeForLink } from "../src/features";
import { performanceAccess } from "../src/performance/access";
import { isMyTurn, type ReviewDetail } from "../src/performance/model";
import { SessionManager } from "../src/session";
import { installAdmin } from "../test-support/adminServer";
import { FakeServer, memoryStorage, meBody, type Recorded } from "../test-support/fakeServer";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

let mockManager: SessionManager;
jest.mock("../src/defaultSession", () => ({ createSessionManager: () => mockManager }));

const BASE = "https://orgflow.example.org";
const ORG = {
  name: "Example",
  timezone: "UTC",
  language: "en",
  base_currency: "BDT",
  weekly_off_days: [],
};
const MODULES = [
  { key: "people", features: ["people.directory"] },
  { key: "organization", features: [] },
  { key: "performance", features: ["performance.cycles", "performance.increments"] },
];
const EMPLOYEE = {
  id: "e1",
  employee_code: "E00001",
  full_name: "Ana Silva",
  job_title: "Engineer",
};
const SCALE = [
  { value: 1, label: "Needs improvement" },
  { value: 2, label: "Below expectations" },
  { value: 3, label: "Meets expectations" },
  { value: 4, label: "Exceeds expectations" },
  { value: 5, label: "Outstanding" },
];
const COMPETENCIES = [
  { id: "k1", name: "Teamwork", description: "Works well with others" },
  { id: "k2", name: "Initiative", description: "" },
];
const CYCLE = { id: "c1", name: "Mid-year review 2031", status: "open" };

const row = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  cycle: CYCLE,
  employee: { id: "e1", name: "Ana Silva", job_title: "Engineer", department: "Service" },
  manager: { id: "e2", name: "Omar Khan" },
  signoff: null,
  status: "self_review",
  status_label: "Waiting for the self review",
  waiting_on: { role: "employee", person: { id: "e1", name: "Ana Silva" } },
  needs_reviewer: false,
  due: "2031-07-01",
  my_roles: ["employee"],
  released_at: null,
  acknowledged_at: null,
  ...over,
});
const detail = (over: Record<string, unknown> = {}): ReviewDetail =>
  ({
    ...row(),
    competencies: COMPETENCIES,
    scale: SCALE,
    content_visible: true,
    submitted_steps: [],
    submissions: [],
    drafts: {},
    can: { write_step: ["self"] },
    ...over,
  }) as unknown as ReviewDetail;

const SELF_SUBMISSION = {
  step: "self",
  author_name: "Ana Silva",
  submitted_at: "2031-06-20T05:00:00Z",
  ratings: [
    { competency_id: "k1", name: "Teamwork", rating: 4, comment: "Helped the team." },
    { competency_id: "k2", name: "Initiative", rating: 3, comment: "" },
  ],
  overall_rating: null,
  comments: "A good half year.",
  goals: "Lead one project.",
  agree: null,
};
const MANAGER_SUBMISSION = {
  step: "manager",
  author_name: "Omar Khan",
  submitted_at: "2031-06-25T05:00:00Z",
  ratings: [
    { competency_id: "k1", name: "Teamwork", rating: 5, comment: "" },
    { competency_id: "k2", name: "Initiative", rating: 4, comment: "" },
  ],
  overall_rating: 4,
  comments: "Strong work.",
  goals: "",
  agree: null,
};

let server: FakeServer;
let store: ReturnType<typeof memoryStorage>;
let current: ReviewDetail;

const page = (results: unknown[]) => ({
  status: 200,
  body: { count: results.length, page: 1, page_size: 25, results },
});
const calls = (method: string, pattern: RegExp): Recorded[] =>
  server.requests.filter((r) => r.method === method && pattern.test(r.path));

function install() {
  const previous = server.override;
  server.override = (r) => {
    const path = r.path.split("?")[0] ?? "";
    if (r.method === "GET" && path === "/api/v1/performance/reviews/mine")
      return page([row({ id: current.id })]);
    if (r.method === "GET" && path === "/api/v1/performance/reviews/assigned")
      return page([row({ id: current.id, my_roles: ["manager"], status: "manager_review" })]);
    if (r.method === "GET" && path === `/api/v1/performance/reviews/${current.id}`)
      return { status: 200, body: current };
    if (path.startsWith(`/api/v1/performance/reviews/${current.id}/steps/`)) {
      const step = path.split("/").pop();
      if (r.method === "PUT") return { status: 200, body: current };
      if (r.method === "POST")
        return {
          status: 200,
          body: detail({
            status: step === "acknowledge" ? "acknowledged" : "manager_review",
            can: { write_step: [] },
            my_roles: current.my_roles,
            submissions: [SELF_SUBMISSION],
          }),
        };
    }
    return previous?.(r);
  };
}

function asUser(permissions: Record<string, string[]>, modules = MODULES) {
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

beforeEach(() => {
  jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove: () => undefined } as never);
  server = new FakeServer();
  installAdmin(server);
  current = detail();
  install();
  store = memoryStorage();
  server.routes.employees = () => [];
});

afterEach(() => {
  jest.restoreAllMocks();
});

const employee = { "people.employee.view": ["own"] };
const reviewer = { "performance.review.conduct": ["reports"] };

describe("access and links", () => {
  const access = (permissions: Record<string, string[]>, modules = MODULES) =>
    performanceAccess(meBody({ modules, permissions, employee: EMPLOYEE }) as never);

  it("gives every employee their own reviews and a reviewer the team list", () => {
    expect(access({})).toMatchObject({ mine: true, team: false });
    expect(access(reviewer)).toMatchObject({ mine: true, team: true });
  });

  it("follows the module and the feature switch", () => {
    expect(access(reviewer, [{ key: "people", features: [] }]).any).toBe(false);
    expect(
      access(reviewer, [{ key: "performance", features: ["performance.increments"] }]).any,
    ).toBe(false);
  });

  it("opens the link of a review notification", () => {
    expect(routeForLink("/performance/reviews/r1")).toBe("/performance/review/r1");
  });

  it("knows when a list row waits for the reviewer", () => {
    const waiting = row({ my_roles: ["manager"], status: "manager_review" });
    expect(isMyTurn(waiting as never)).toBe(true);
    expect(isMyTurn(row({ my_roles: ["manager"], status: "ready" }) as never)).toBe(false);
  });
});

describe("the Me tab", () => {
  it("lists My reviews for everyone and Team reviews for a reviewer", async () => {
    asUser({ ...employee, ...reviewer });
    await app();
    await go("/profile");
    expect(await screen.findByTestId("open-performance-mine")).toBeTruthy();
    expect(screen.getByTestId("open-performance-team")).toBeTruthy();
  });

  it("shows no Team reviews to a person who reviews nobody", async () => {
    asUser(employee);
    await app();
    await go("/profile");
    expect(await screen.findByTestId("open-performance-mine")).toBeTruthy();
    expect(screen.queryByTestId("open-performance-team")).toBeNull();
  });
});

describe("my self review", () => {
  it("needs every rating, saves a draft and sends after a confirmation", async () => {
    asUser(employee);
    await app();
    await go("/performance/mine");
    await fireEvent.press(await screen.findByTestId("review-r1"));
    await screen.findByTestId("step-form-self");

    await fireEvent.press(screen.getByTestId("review-submit"));
    expect(await screen.findByTestId("review-problem")).toBeTruthy();
    expect(calls("POST", /steps/)).toHaveLength(0);

    await fireEvent.press(screen.getByTestId("rate-Teamwork-4"));
    expect(screen.getByText("Exceeds expectations")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("review-goals"), "Lead one project.");
    await fireEvent.press(screen.getByTestId("review-draft"));
    await waitFor(() => expect(calls("PUT", /steps\/self/)).toHaveLength(1));
    expect(calls("PUT", /steps\/self/)[0]?.body).toMatchObject({
      ratings: [{ competency_id: "k1", rating: 4 }],
      goals: "Lead one project.",
    });
    expect(await screen.findByTestId("review-message")).toBeTruthy();

    await fireEvent.press(screen.getByTestId("rate-Initiative-3"));
    await fireEvent.press(screen.getByTestId("review-submit"));
    expect(await screen.findByTestId("review-confirm")).toBeTruthy();
    expect(calls("POST", /steps/)).toHaveLength(0);
    await fireEvent.press(screen.getByTestId("review-confirm-confirm"));
    await waitFor(() => expect(calls("POST", /steps\/self/)).toHaveLength(1));
    expect(calls("POST", /steps\/self/)[0]?.body).toMatchObject({
      ratings: [
        { competency_id: "k1", rating: 4 },
        { competency_id: "k2", rating: 3 },
      ],
      goals: "Lead one project.",
    });
    // Submitted: the form is gone and the self review reads as it was sent.
    await screen.findByTestId("submission-self");
    expect(screen.queryByTestId("step-form-self")).toBeNull();
  });

  it("starts from the saved draft", async () => {
    current = detail({
      drafts: {
        self: {
          ratings: [{ competency_id: "k1", rating: 2, comment: "Needs work." }],
          goals: "Saved goal",
        },
      },
    });
    asUser(employee);
    await app();
    await go("/performance/review/r1");
    expect(await screen.findByDisplayValue("Saved goal")).toBeTruthy();
    expect(screen.getByDisplayValue("Needs work.")).toBeTruthy();
    expect(screen.getByText("Below expectations")).toBeTruthy();
  });

  it("is read only after the self review was sent and says who it waits for", async () => {
    current = detail({
      status: "manager_review",
      status_label: "Waiting for the manager",
      waiting_on: { role: "manager", person: { id: "e2", name: "Omar Khan" } },
      submissions: [SELF_SUBMISSION],
      can: { write_step: [] },
    });
    asUser(employee);
    await app();
    await go("/performance/review/r1");
    expect(await screen.findByTestId("submission-self")).toBeTruthy();
    expect(screen.getByText("Waiting for Omar Khan")).toBeTruthy();
    expect(screen.queryByTestId("review-submit")).toBeNull();
  });
});

describe("the released result", () => {
  beforeEach(() => {
    current = detail({
      status: "released",
      status_label: "Released, waiting for acknowledgement",
      submissions: [SELF_SUBMISSION, MANAGER_SUBMISSION],
      can: { write_step: ["acknowledge"] },
    });
  });

  it("shows the manager's result and asks whether the person agrees before it sends", async () => {
    asUser(employee);
    await app();
    await go("/performance/review/r1");
    expect(await screen.findByTestId("submission-manager")).toBeTruthy();
    expect(screen.getByTestId("overall-manager")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("review-submit"));
    expect(await screen.findByTestId("review-problem")).toBeTruthy();
    expect(calls("POST", /steps/)).toHaveLength(0);
    await fireEvent.press(screen.getByTestId("agree-no"));
    await fireEvent.changeText(screen.getByTestId("review-comments"), "I disagree on teamwork.");
    await fireEvent.press(screen.getByTestId("review-submit"));
    await fireEvent.press(await screen.findByTestId("review-confirm-confirm"));
    await waitFor(() => expect(calls("POST", /steps\/acknowledge/)).toHaveLength(1));
    expect(calls("POST", /steps\/acknowledge/)[0]?.body).toEqual({
      agree: false,
      comments: "I disagree on teamwork.",
    });
    expect(await screen.findByTestId("review-done")).toBeTruthy();
  });
});

describe("team reviews", () => {
  beforeEach(() => {
    current = detail({
      my_roles: ["manager"],
      status: "manager_review",
      status_label: "Waiting for the manager",
      waiting_on: { role: "manager", person: { id: "e2", name: "Omar Khan" } },
      submissions: [SELF_SUBMISSION],
      can: { write_step: ["manager"] },
    });
  });

  it("lists the reviews waiting for me and filters with All", async () => {
    asUser(reviewer);
    await app();
    await go("/performance/team");
    expect(await screen.findByText("Your turn")).toBeTruthy();
    await waitFor(() =>
      expect(calls("GET", /reviews\/assigned/)[0]?.path).toContain("waiting=true"),
    );
    await fireEvent.press(screen.getByTestId("team-all"));
    await waitFor(() =>
      expect(calls("GET", /reviews\/assigned/).some((r) => !r.path.includes("waiting"))).toBe(true),
    );
  });

  it("shows the employee's self review read only above the manager form and needs the overall rating", async () => {
    asUser(reviewer);
    await app();
    await go("/performance/team");
    await fireEvent.press(await screen.findByTestId("review-r1"));
    expect(await screen.findByTestId("submission-self")).toBeTruthy();
    expect(screen.getByText("Self review of Ana Silva")).toBeTruthy();
    await screen.findByTestId("step-form-manager");

    await fireEvent.press(screen.getByTestId("rate-Teamwork-5"));
    await fireEvent.press(screen.getByTestId("rate-Initiative-4"));
    await fireEvent.press(screen.getByTestId("review-submit"));
    expect(await screen.findByTestId("review-problem")).toBeTruthy();
    expect(calls("POST", /steps/)).toHaveLength(0);

    await fireEvent.press(screen.getByTestId("overall-4"));
    await fireEvent.changeText(screen.getByTestId("review-comments"), "Strong work.");
    await fireEvent.press(screen.getByTestId("review-submit"));
    await fireEvent.press(await screen.findByTestId("review-confirm-confirm"));
    await waitFor(() => expect(calls("POST", /steps\/manager/)).toHaveLength(1));
    expect(calls("POST", /steps\/manager/)[0]?.body).toMatchObject({
      overall_rating: 4,
      comments: "Strong work.",
    });
  });

  it("shows only a comment box for a sign-off", async () => {
    current = detail({
      my_roles: ["signoff"],
      status: "signoff",
      submissions: [SELF_SUBMISSION, MANAGER_SUBMISSION],
      can: { write_step: ["signoff"] },
    });
    asUser(reviewer);
    await app();
    await go("/performance/review/r1");
    await screen.findByTestId("step-form-signoff");
    expect(screen.queryByTestId("rate-Teamwork-1")).toBeNull();
    expect(screen.getByTestId("review-comments")).toBeTruthy();
  });
});

describe("what a person without the feature sees", () => {
  it("answers 'not allowed' on the screens", async () => {
    asUser(reviewer, [{ key: "people", features: [] }]);
    await app();
    await go("/performance/team");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
  });
});
