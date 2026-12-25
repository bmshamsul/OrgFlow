/** Recruitment on Android: HR reads openings and candidates, an interviewer fills in a scorecard,
 * and the links of the notifications open the right screens. The server is a small fake layered on
 * the admin fake; assertions read the requests it received. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { router } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { AppState } from "react-native";

import { routeForLink } from "../src/features";
import { recruitmentAccess } from "../src/recruitment/access";
import { narrowRecruitment } from "../src/menuByNeed";
import { SessionManager } from "../src/session";
import { installAdmin } from "../test-support/adminServer";
import { FakeServer, memoryStorage, meBody, type Recorded } from "../test-support/fakeServer";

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
const FEATURES = [
  "recruitment.positions",
  "recruitment.openings",
  "recruitment.candidates",
  "recruitment.interviews",
  "recruitment.careers",
];
const MODULES = [
  { key: "people", features: ["people.directory"] },
  { key: "organization", features: [] },
  { key: "recruitment", features: FEATURES },
];
const EMPLOYEE = { id: "e1", employee_code: "E00001", full_name: "Ana Silva", job_title: "HR" };
const STAGES = [
  { id: "s1", name: "Applied", kind: "applied", order: 0 },
  { id: "s3", name: "Interview", kind: "interview", order: 1 },
];
const OPENING = {
  id: "o1",
  title: "Sales Executive",
  status: "published",
  department: { id: "d1", name: "Sales" },
  branch: { id: "b1", name: "Dhaka Office" },
  headcount: 2,
  employment_type: "full_time",
  description: "Sell machines.",
  requirements: "",
  location_text: "Dhaka",
  closing_date: "2031-06-01",
  stages: STAGES,
  stage_counts: { Applied: 1 },
  candidate_count: 1,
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
  phone: "+8801712345678",
  source: "careers_page",
  employee_id: null,
  cover_note: "I love machines.",
  cv: [],
  history: [
    {
      from_stage: "",
      to_stage: "Applied",
      note: "",
      by_name: "Applicant",
      at: "2031-03-02T00:00:00Z",
    },
  ],
  interviews: [],
};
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
      interviewer: { id: "u1", name: "Ana Silva" },
      mine: true,
      submitted_at: null,
      ratings: {},
      recommendation: "",
      note: "",
    },
  ],
};

let server: FakeServer;
let store: ReturnType<typeof memoryStorage>;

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
    if (r.method === "GET" && path === "/api/v1/recruitment/openings") return page([OPENING]);
    if (r.method === "GET" && path === "/api/v1/recruitment/openings/o1")
      return { status: 200, body: OPENING };
    if (r.method === "GET" && path === "/api/v1/recruitment/openings/o1/candidates")
      return { status: 200, body: [CANDIDATE] };
    if (r.method === "GET" && path === "/api/v1/recruitment/candidates") return page([CANDIDATE]);
    if (r.method === "GET" && path === "/api/v1/recruitment/candidates/c1")
      return { status: 200, body: CANDIDATE };
    if (r.method === "GET" && path === "/api/v1/recruitment/interviews/mine")
      return { status: 200, body: [INTERVIEW] };
    if (r.method === "PUT" && path === "/api/v1/recruitment/interviews/i1/scorecard")
      return { status: 200, body: INTERVIEW };
    return previous?.(r);
  };
}

function asUser(permissions: Record<string, string[]>) {
  server.me = meBody({ modules: MODULES, permissions, employee: EMPLOYEE, organization: ORG });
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
  install();
  store = memoryStorage();
  server.routes.employees = () => [];
});

afterEach(() => {
  jest.restoreAllMocks();
});

const hr = {
  "recruitment.hiring.manage": ["organization"],
  "people.employee.view": ["organization"],
};
const interviewer = { "recruitment.interview.conduct": ["own"] };

describe("access and links", () => {
  const access = (permissions: Record<string, string[]>, modules = MODULES) =>
    recruitmentAccess(meBody({ modules, permissions }) as never);

  it("gives HR openings and candidates, and an interviewer only their interviews", () => {
    expect(access(hr)).toMatchObject({ openings: true, candidates: true, interviews: false });
    expect(access(interviewer)).toMatchObject({
      openings: false,
      candidates: true,
      interviews: true,
    });
    expect(access({}).any).toBe(false);
  });

  it("follows the module and the feature switches", () => {
    const off = [{ key: "recruitment", features: ["recruitment.positions"] }];
    expect(access(hr, off).any).toBe(false);
    expect(access(hr, [{ key: "people", features: [] }]).any).toBe(false);
  });

  it("keeps the short menu for an interviewer but not their candidates list", () => {
    const me = meBody({ modules: MODULES, permissions: interviewer }) as never;
    const n = narrowRecruitment(recruitmentAccess(me), me);
    expect(n.interviews).toBe(true);
    expect(n.openings).toBe(false);
  });

  it("opens the notification links of a candidate and an opening", () => {
    expect(routeForLink("/recruitment/candidates/c1")).toBe("/recruitment/candidate/c1");
    expect(routeForLink("/recruitment/openings/o1")).toBe("/recruitment/opening/o1");
  });
});

describe("HR reads openings and candidates", () => {
  it("lists openings and shows one with its candidates, with no way to change it", async () => {
    asUser(hr);
    await app();
    await go("/recruitment/openings");
    await fireEvent.press(await screen.findByTestId("opening-o1"));
    expect(await screen.findByText("Dhaka")).toBeTruthy();
    await fireEvent.press(await screen.findByTestId("candidate-c1"));
    await screen.findByTestId("recruitment-candidate");
    expect(await screen.findByText("nadia@example.invalid")).toBeTruthy();
    expect(screen.queryByText("Publish")).toBeNull();
  });

  it("answers 'not allowed' on a screen the person has no right to", async () => {
    asUser(interviewer);
    await app();
    await go("/recruitment/openings");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
  });
});

describe("the interviewer's scorecard", () => {
  it("needs every rating before it submits and then sends them", async () => {
    asUser(interviewer);
    await app();
    await go("/recruitment/interviews");
    await fireEvent.press(await screen.findByTestId("interview-i1"));
    await fireEvent.press(await screen.findByTestId("scorecard-submit"));
    expect(await screen.findByTestId("scorecard-error")).toBeTruthy();
    expect(calls("PUT", /scorecard/)).toHaveLength(0);
    await fireEvent.press(screen.getByTestId("rate-Skills-4"));
    await fireEvent.press(screen.getByTestId("rate-Culture fit-5"));
    await fireEvent.press(screen.getByTestId("rec-hire"));
    await fireEvent.press(screen.getByTestId("scorecard-submit"));
    await waitFor(() => expect(calls("PUT", /scorecard/)).toHaveLength(1));
    expect(calls("PUT", /scorecard/)[0]?.body).toMatchObject({
      ratings: { Skills: 4, "Culture fit": 5 },
      recommendation: "hire",
      submit: true,
    });
  });
});
