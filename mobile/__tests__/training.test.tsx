/** Training on Android: my training, the catalogue with requests, and the team view. The server is
 * a small fake layered on the admin fake; assertions read the requests it received. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { router } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { AppState, Linking } from "react-native";

import { routeForLink } from "../src/features";
import { SessionManager } from "../src/session";
import { trainingAccess } from "../src/training/access";
import { certificateLabel, certificateTone, enrolmentLabel } from "../src/training/model";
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
  {
    key: "training",
    features: ["training.catalogue", "training.requests", "training.certificates"],
  },
];
const EMPLOYEE = {
  id: "e1",
  employee_code: "E00001",
  full_name: "Ana Silva",
  job_title: "Engineer",
};

const COURSE = { id: "c1", title: "Fire safety", delivery_mode: "in_person" };
const ONLINE = { id: "c2", title: "Customer service", delivery_mode: "online" };
const sessionOf = (over: Record<string, unknown> = {}) => ({
  id: "s1",
  course: COURSE,
  starts_at: "2099-03-10T09:00:00Z",
  ends_at: "2099-03-10T13:00:00Z",
  venue: "Dhaka office, room 2",
  link: "",
  trainer_name: "Rafiq Islam",
  capacity: 20,
  seats_left: 10,
  full: false,
  hours: 4,
  status: "scheduled",
  status_note: "",
  my_enrolment: { id: "n1", status: "enrolled" },
  can_request: false,
  ...over,
});
const enrolment = (over: Record<string, unknown> = {}) => ({
  id: "n1",
  employee: { id: "e1", name: "Ana Silva", department: "Service" },
  status: "enrolled",
  waitlist_position: null,
  attendance: "",
  outcome: "",
  cancel_reason: "",
  session: {
    id: "s1",
    course: COURSE,
    starts_at: "2099-03-10T09:00:00Z",
    ends_at: "2099-03-10T13:00:00Z",
    venue: "Dhaka office, room 2",
    hours: 4,
    status: "scheduled",
  },
  certificate: null,
  ...over,
});
const certificate = (over: Record<string, unknown> = {}) => ({
  id: "k1",
  status: "valid",
  issued_on: "2099-01-05",
  expires_on: "2099-02-04",
  days_left: 20,
  expiring: true,
  employee: { id: "e1", name: "Ana Silva", department: "Service" },
  course: COURSE,
  files: [],
  ...over,
});
const request = (over: Record<string, unknown> = {}) => ({
  id: "q1",
  employee: { id: "e1", name: "Ana Silva", department: "Service" },
  course: COURSE,
  session: null,
  reason: "Needed for the new site",
  status: "submitted",
  enrolment_id: null,
  created_at: "2099-01-01T05:00:00Z",
  ...over,
});

let server: FakeServer;
let store: ReturnType<typeof memoryStorage>;
let upcoming: unknown[];
let history: unknown[];
let teamEnrolments: unknown[];
let myRequests: unknown[];
let teamRequests: unknown[];
let sessionBody: ReturnType<typeof sessionOf>;

const page = (results: unknown[]) => ({
  status: 200,
  body: { count: results.length, page: 1, page_size: 25, results },
});
const calls = (method: string, pattern: RegExp): Recorded[] =>
  server.requests.filter((r) => r.method === method && pattern.test(r.path));
const queryOf = (r: Recorded) => new URLSearchParams(r.path.split("?")[1] ?? "");

function install() {
  const previous = server.override;
  server.override = (r) => {
    const path = r.path.split("?")[0] ?? "";
    const q = queryOf(r);
    if (r.method === "GET" && path === "/api/v1/training/enrolments") {
      if (q.get("scope") === "team") return page(teamEnrolments);
      return page(q.get("when") === "history" ? history : upcoming);
    }
    if (r.method === "GET" && path === "/api/v1/training/certificates")
      return page([certificate(), certificate({ id: "k2", status: "expired", expiring: false })]);
    if (r.method === "GET" && path === "/api/v1/training/courses")
      return page([
        {
          ...ONLINE,
          description: "",
          provider: "Acme Training",
          duration_hours: 3,
          prerequisites: "",
          is_active: true,
          validity_months: null,
        },
      ]);
    if (r.method === "GET" && path === "/api/v1/training/courses/c2/sessions")
      return page([sessionOf({ id: "s9", course: ONLINE, my_enrolment: null, can_request: true })]);
    if (r.method === "GET" && path === "/api/v1/training/requests")
      return page(q.get("scope") === "team" ? teamRequests : myRequests);
    if (r.method === "POST" && path === "/api/v1/training/requests")
      return { status: 201, body: request({ id: "q2", course: ONLINE }) };
    if (r.method === "POST" && /\/requests\/q1\/cancel$/.test(path))
      return { status: 200, body: request({ status: "cancelled" }) };
    if (r.method === "GET" && path === "/api/v1/training/sessions/s1")
      return { status: 200, body: sessionBody };
    if (r.method === "POST" && /\/enrolments\/n1\/cancel$/.test(path))
      return { status: 200, body: enrolment({ status: "cancelled" }) };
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
  upcoming = [enrolment()];
  history = [
    enrolment({
      id: "n3",
      outcome: "completed",
      attendance: "present",
      session: { ...enrolment().session, id: "s3", course: ONLINE, status: "completed" },
    }),
  ];
  teamEnrolments = [
    enrolment({ id: "n7", employee: { id: "e5", name: "Omar Khan", department: "Service" } }),
  ];
  myRequests = [request(), request({ id: "q3", status: "approved", reason: "Done" })];
  teamRequests = [
    request({ id: "q9", employee: { id: "e5", name: "Omar Khan", department: "Service" } }),
  ];
  sessionBody = sessionOf();
  install();
  store = memoryStorage();
  server.routes.employees = () => [];
});

afterEach(() => {
  jest.restoreAllMocks();
});

const employee = { "people.employee.view": ["own"] };
const manager = { "training.report.view": ["reports"] };

describe("access and links", () => {
  const access = (permissions: Record<string, string[]>, modules = MODULES) =>
    trainingAccess(meBody({ modules, permissions, employee: EMPLOYEE }) as never);

  it("gives every employee their training and the catalogue, and a manager the team list", () => {
    expect(access({})).toMatchObject({ mine: true, courses: true, requests: true, team: false });
    expect(access(manager).team).toBe(true);
  });

  it("follows the module and each feature switch", () => {
    expect(access(manager, [{ key: "people", features: [] }]).any).toBe(false);
    const onlyCerts = [{ key: "training", features: ["training.certificates"] }];
    expect(access({}, onlyCerts)).toMatchObject({
      mine: false,
      certificates: true,
      courses: false,
    });
    const noRequests = [{ key: "training", features: ["training.catalogue"] }];
    expect(access({}, noRequests)).toMatchObject({ courses: true, requests: false });
  });

  it("opens the links of training notifications", () => {
    expect(routeForLink("/training/sessions/s1")).toBe("/training/session/s1");
    expect(routeForLink("/training/requests/q1")).toBe("/training/catalogue?tab=requests");
    expect(routeForLink("/training/certificates")).toBe("/training/mine?tab=certificates");
  });

  it("words the state of a certificate and of an enrolment", () => {
    expect(certificateLabel(certificate() as never)).toBe("Expires in 20 days");
    expect(certificateTone(certificate() as never)).toBe("warning");
    expect(certificateLabel(certificate({ status: "expired" }) as never)).toBe("Expired");
    expect(enrolmentLabel(enrolment({ status: "waitlisted", waitlist_position: 2 }) as never)).toBe(
      "Waiting list 2",
    );
  });
});

describe("the Me tab", () => {
  it("lists My training and the catalogue for everyone and Team training for a manager", async () => {
    asUser({ ...employee, ...manager });
    await app();
    await go("/profile");
    expect(await screen.findByTestId("open-training-mine")).toBeTruthy();
    expect(screen.getByTestId("open-training-catalogue")).toBeTruthy();
    expect(screen.getByTestId("open-training-team")).toBeTruthy();
  });

  it("shows no Team training to a person who has no team right", async () => {
    asUser(employee);
    await app();
    await go("/profile");
    expect(await screen.findByTestId("open-training-mine")).toBeTruthy();
    expect(screen.queryByTestId("open-training-team")).toBeNull();
  });

  it("shows no Training section while the module is off", async () => {
    asUser(employee, [{ key: "people", features: [] }]);
    await app();
    await go("/profile");
    await screen.findByTestId("me");
    expect(screen.queryByTestId("section-training")).toBeNull();
  });
});

describe("my training", () => {
  it("lists upcoming sessions with the date and venue, then the history", async () => {
    asUser(employee);
    await app();
    await go("/training/mine");
    expect(await screen.findByTestId("enrolment-n1")).toBeTruthy();
    expect(screen.getByText(/Dhaka office, room 2/)).toBeTruthy();
    expect(queryOf(calls("GET", /\/training\/enrolments/)[0] as Recorded).get("when")).toBe(
      "upcoming",
    );
    await fireEvent.press(screen.getByTestId("mine-history"));
    expect(await screen.findByTestId("enrolment-n3")).toBeTruthy();
    expect(screen.getByText("Completed")).toBeTruthy();
  });

  it("lists certificates with an expiry badge", async () => {
    asUser(employee);
    await app();
    await go("/training/mine");
    await screen.findByTestId("enrolment-n1");
    await fireEvent.press(screen.getByTestId("mine-certificates"));
    expect(await screen.findByTestId("certificate-k1")).toBeTruthy();
    expect(screen.getByText("Expires in 20 days")).toBeTruthy();
    expect(screen.getByText("Expired")).toBeTruthy();
  });

  it("cancels my place only after a confirmation", async () => {
    asUser(employee);
    await app();
    await go("/training/mine");
    await fireEvent.press(await screen.findByTestId("enrolment-n1"));
    await screen.findByTestId("training-session");
    await fireEvent.press(await screen.findByTestId("training-cancel"));
    expect(calls("POST", /cancel/)).toHaveLength(0);
    await fireEvent.press(await screen.findByTestId("training-cancel-confirm-confirm"));
    await waitFor(() => expect(calls("POST", /enrolments\/n1\/cancel/)).toHaveLength(1));
    expect(await screen.findByTestId("training-done")).toBeTruthy();
  });

  it("offers no cancel button once the session has started, and opens the meeting link", async () => {
    sessionBody = sessionOf({
      starts_at: "2000-03-10T09:00:00Z",
      link: "https://meet.example.org/abc",
    });
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined as never);
    asUser(employee);
    await app();
    await go("/training/session/s1");
    await fireEvent.press(await screen.findByTestId("training-link"));
    expect(open).toHaveBeenCalledWith("https://meet.example.org/abc");
    expect(screen.queryByTestId("training-cancel")).toBeNull();
  });
});

describe("the catalogue and my requests", () => {
  it("asks for a course with a reason and an optional session", async () => {
    asUser(employee);
    await app();
    await go("/training/catalogue");
    await fireEvent.press(await screen.findByTestId("course-c2"));
    await screen.findByTestId("training-request");

    await fireEvent.press(screen.getByTestId("request-send"));
    expect(calls("POST", /\/training\/requests$/)).toHaveLength(0);

    await fireEvent.press(await screen.findByTestId("request-session"));
    await fireEvent.press(await screen.findByText(/10 Mar 2099|March 10, 2099|10 March 2099/));
    await fireEvent.changeText(screen.getByTestId("request-reason"), "New customer team");
    await fireEvent.press(screen.getByTestId("request-send"));
    await waitFor(() => expect(calls("POST", /\/training\/requests$/)).toHaveLength(1));
    expect(calls("POST", /\/training\/requests$/)[0]?.body).toEqual({
      course_id: "c2",
      session_id: "s9",
      reason: "New customer team",
    });
    expect(await screen.findByTestId("training-catalogue")).toBeTruthy();
  });

  it("sends a request without a session", async () => {
    asUser(employee);
    await app();
    await go("/training/request?course=c2&title=Customer%20service");
    await fireEvent.changeText(await screen.findByTestId("request-reason"), "Because");
    await fireEvent.press(screen.getByTestId("request-send"));
    await waitFor(() => expect(calls("POST", /\/training\/requests$/)).toHaveLength(1));
    expect(calls("POST", /\/training\/requests$/)[0]?.body).toMatchObject({ session_id: null });
  });

  it("lists my requests and withdraws a waiting one after a confirmation", async () => {
    asUser(employee);
    await app();
    await go("/training/catalogue?tab=requests");
    await screen.findByTestId("request-q1");
    expect(screen.getByText("Waiting for approval")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("request-q3"));
    expect(calls("POST", /cancel/)).toHaveLength(0);
    await fireEvent.press(screen.getByTestId("request-q1"));
    expect(calls("POST", /cancel/)).toHaveLength(0);
    await fireEvent.press(await screen.findByTestId("training-withdraw-confirm-confirm"));
    await waitFor(() => expect(calls("POST", /requests\/q1\/cancel/)).toHaveLength(1));
    expect(await screen.findByTestId("training-done")).toBeTruthy();
  });
});

describe("team training", () => {
  it("lists the team's upcoming training and open requests, read only", async () => {
    asUser({ ...employee, ...manager });
    await app();
    await go("/training/team");
    expect(await screen.findByTestId("enrolment-n7")).toBeTruthy();
    expect(screen.getByText("Omar Khan")).toBeTruthy();
    expect(queryOf(calls("GET", /\/training\/enrolments/)[0] as Recorded).get("scope")).toBe(
      "team",
    );
    await fireEvent.press(screen.getByTestId("team-requests"));
    expect(await screen.findByTestId("request-q9")).toBeTruthy();
    const asked = calls("GET", /\/training\/requests/).map(queryOf);
    expect(asked[0]?.get("scope")).toBe("team");
    expect(asked[0]?.get("status")).toBe("submitted");
    await fireEvent.press(screen.getByTestId("request-q9"));
    expect(calls("POST", /training/)).toHaveLength(0);
  });
});

describe("what a person without the right sees", () => {
  it("answers 'not allowed' on Team training", async () => {
    asUser(employee);
    await app();
    await go("/training/team");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
  });

  it("answers 'not allowed' while the module is off", async () => {
    asUser(employee, [{ key: "people", features: [] }]);
    await app();
    await go("/training/mine");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
  });
});
