/** Training on the web: menus by module, feature and right, my training (upcoming, history,
 * certificates, catalogue, requests), team training, the course and session pages (capacity and
 * waiting list), HR's roster, forms and the report, with the API mocked. */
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

const FEATURES = ["training.catalogue", "training.requests", "training.certificates"];
const withTraining = (
  permissions: Record<string, string[]>,
  features: string[] | false = FEATURES,
): Me => ({
  ...ADMIN,
  user: { ...ADMIN.user, display_name: "Asha Rahman" },
  employee: { id: "e1", employee_code: "E1", full_name: "Asha Rahman", job_title: "Engineer" },
  permissions,
  modules: [
    { key: "organization", features: [] },
    { key: "people", features: [] },
    { key: "accounts", features: [] },
    { key: "notifications", features: ["notifications.in-app", "notifications.push"] },
    { key: "approvals", features: [] },
    ...(features ? [{ key: "training", features }] : []),
  ],
});
const HR = {
  "training.catalogue.manage": ["organization"],
  "training.enrolment.manage": ["organization"],
  "training.report.view": ["organization"],
  "people.employee.view": ["organization"],
};

const COURSE = {
  id: "c1",
  title: "Fire safety",
  description: "Basics of fire safety.",
  provider: "Safe Works",
  delivery_mode: "in_person",
  duration_hours: "4.00",
  cost: null,
  currency: "",
  prerequisites: "",
  is_active: true,
  validity_months: 12,
};
const BRIEF = { id: "c1", title: "Fire safety", delivery_mode: "in_person" };
const SESSION = {
  id: "s1",
  course: BRIEF,
  starts_at: "2031-03-10T09:00:00Z",
  ends_at: "2031-03-10T13:00:00Z",
  venue: "Dhaka office",
  link: "",
  trainer_name: "Rafiq Hasan",
  trainer_employee_id: null,
  capacity: 2,
  enrolled_count: 2,
  waitlist_count: 3,
  seats_left: 0,
  full: true,
  enrol_deadline: null,
  hours: "4.00",
  status: "scheduled",
  status_note: "",
  my_enrolment: null,
  can_request: true,
};
const ENROLMENT = {
  id: "n1",
  employee: { id: "e1", name: "Asha Rahman", department: "Service" },
  status: "enrolled",
  waitlist_position: null,
  attendance: "",
  outcome: "",
  score: null,
  feedback: "",
  queued_at: "2031-01-01T00:00:00Z",
  outcome_at: null,
  cancel_reason: "",
  session: {
    id: "s1",
    course: BRIEF,
    starts_at: "2031-03-10T09:00:00Z",
    ends_at: "2031-03-10T13:00:00Z",
    venue: "Dhaka office",
    hours: "4.00",
    status: "scheduled",
  },
  certificate: null,
};
const CERT = {
  id: "k1",
  status: "valid",
  issued_on: "2030-01-01",
  expires_on: "2031-01-10",
  days_left: 12,
  expiring: true,
  employee: { id: "e1", name: "Asha Rahman", department: "Service" },
  course: BRIEF,
  files: [],
};
const REQUEST = {
  id: "q1",
  employee: { id: "e1", name: "Asha Rahman", department: "Service" },
  course: BRIEF,
  session: null,
  reason: "New fire wardens are needed.",
  status: "submitted",
  approval_request_id: "a1",
  enrolment_id: null,
  decided_at: null,
  created_at: "2031-01-01T08:00:00Z",
};

const open = (me: Me, ...extra: Parameters<typeof server.use>) =>
  server.use(meHandler(me), ...background(), ...extra);
const failing = (status = 500) =>
  HttpResponse.json(
    { error: { code: "UNKNOWN", message: "Broken", details: [], request_id: "r" } },
    { status },
  );

describe("menus", () => {
  it("gives HR every Training entry", async () => {
    open(withTraining(HR));
    renderApp("/");
    const nav = await findNav();
    for (const name of ["My training", "Team training", "Training admin", "Training report"])
      expect(within(nav).getByRole("link", { name })).toBeTruthy();
  });

  it("gives an employee My training and nothing else", async () => {
    open(withTraining({}));
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "My training" })).toBeTruthy();
    expect(within(nav).queryByRole("link", { name: "Team training" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Training admin" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Training report" })).toBeNull();
  });

  it("gives a manager Team training and the report, not the admin pages", async () => {
    open(
      withTraining({ "training.report.view": ["reports"], "people.employee.view": ["reports"] }),
    );
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "Team training" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Training report" })).toBeTruthy();
    expect(within(nav).queryByRole("link", { name: "Training admin" })).toBeNull();
  });

  it("hides every entry while the module is off", async () => {
    open(withTraining(HR, false));
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).queryByRole("link", { name: "My training" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Training admin" })).toBeNull();
  });

  it("answers 'Page not found' on a direct link while the module is off", async () => {
    open(withTraining(HR, false));
    renderApp("/training");
    expect(await screen.findByText("Page not found")).toBeTruthy();
  });

  it("answers 'No access' to the admin and report pages without the right", async () => {
    open(withTraining({}));
    renderApp("/training/admin");
    expect(await screen.findByText("No access")).toBeTruthy();
  });

  it("answers 'No access' to the report without report.view", async () => {
    open(withTraining({ "training.enrolment.manage": ["organization"] }));
    renderApp("/training/report");
    expect(await screen.findByText("No access")).toBeTruthy();
  });
});

describe("my training", () => {
  it("lists upcoming enrolments in the shared table", async () => {
    open(
      withTraining({}),
      http.get("*/api/v1/training/enrolments", ({ request }) => {
        expect(new URL(request.url).searchParams.get("scope")).toBe("mine");
        return page([
          ENROLMENT,
          { ...ENROLMENT, id: "n2", status: "waitlisted", waitlist_position: 2 },
        ]);
      }),
    );
    renderApp("/training");
    const table = await screen.findByRole("table");
    expect(table.className).toBe("data-table");
    expect(within(table).getAllByRole("link", { name: "Fire safety" }).length).toBe(2);
    expect(within(table).getByText("Enrolled")).toBeTruthy();
    expect(within(table).getByText("On the waiting list")).toBeTruthy();
    expect(within(table).getByText("Waiting list place 2")).toBeTruthy();
    expect(within(table).getByRole("columnheader", { name: "Hours" }).className).toContain(
      "cell-num",
    );
  });

  it("says so when there is nothing", async () => {
    open(
      withTraining({}),
      http.get("*/api/v1/training/enrolments", () => page([])),
    );
    renderApp("/training");
    expect(await screen.findByText("You are not enrolled in any training.")).toBeTruthy();
  });

  it("shows the server's message when the list fails", async () => {
    open(
      withTraining({}),
      http.get("*/api/v1/training/enrolments", () => failing()),
    );
    renderApp("/training");
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  it("cancels my place after a confirmation", async () => {
    const cancelled: string[] = [];
    open(
      withTraining({}),
      http.get("*/api/v1/training/enrolments", () => page([ENROLMENT])),
      http.post("*/api/v1/training/enrolments/n1/cancel", () => {
        cancelled.push("n1");
        return HttpResponse.json({ ...ENROLMENT, status: "cancelled" });
      }),
    );
    renderApp("/training");
    fireEvent.click(await screen.findByRole("button", { name: /Cancel enrolment/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/You give up your place in Fire safety/)).toBeTruthy();
    expect(cancelled).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel enrolment" }));
    await waitFor(() => expect(cancelled).toEqual(["n1"]));
  });

  it("offers no cancel button for a session that has started", async () => {
    open(
      withTraining({}),
      http.get("*/api/v1/training/enrolments", () =>
        page([
          { ...ENROLMENT, session: { ...ENROLMENT.session, starts_at: "2020-01-01T09:00:00Z" } },
        ]),
      ),
    );
    renderApp("/training");
    await screen.findByRole("table");
    expect(screen.queryByRole("button", { name: /Cancel enrolment/ })).toBeNull();
  });

  it("shows my own score in the history with a privacy note", async () => {
    open(
      withTraining({}),
      http.get("*/api/v1/training/enrolments", () =>
        page([{ ...ENROLMENT, attendance: "present", outcome: "completed", score: "88.50" }]),
      ),
    );
    renderApp("/training?tab=history");
    expect(await screen.findByText("88.50 out of 100")).toBeTruthy();
    expect(
      screen.getByText("Your score and feedback are shown to you and to HR only."),
    ).toBeTruthy();
    expect(screen.getByText("Completed")).toBeTruthy();
  });

  it("shows certificates with the expiry in words", async () => {
    open(
      withTraining({}),
      http.get("*/api/v1/training/certificates", () =>
        page([
          CERT,
          {
            ...CERT,
            id: "k2",
            status: "expired",
            expires_on: "2020-01-01",
            days_left: -9,
            expiring: false,
          },
        ]),
      ),
    );
    renderApp("/training?tab=certificates");
    expect(await screen.findByText("Expires in 12 days")).toBeTruthy();
    expect(screen.getByText("Expired")).toBeTruthy();
  });

  it("hides the certificates and requests tabs when their features are off", async () => {
    open(
      withTraining({}, ["training.catalogue"]),
      http.get("*/api/v1/training/enrolments", () => page([])),
    );
    renderApp("/training");
    await screen.findByRole("tab", { name: "Upcoming" });
    expect(screen.queryByRole("tab", { name: "Certificates" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "My requests" })).toBeNull();
    expect(screen.getByRole("tab", { name: "Catalogue" })).toBeTruthy();
  });

  it("browses the catalogue without any cost", async () => {
    open(
      withTraining({}),
      http.get("*/api/v1/training/courses", () => page([COURSE])),
    );
    renderApp("/training?tab=catalogue");
    const table = await screen.findByRole("table");
    expect(within(table).getByRole("link", { name: "Fire safety" }).getAttribute("href")).toBe(
      "/training/courses/c1",
    );
    expect(within(table).queryByText(/Cost/)).toBeNull();
  });

  it("asks for a reason before sending a request, then sends it", async () => {
    const sent: Record<string, unknown>[] = [];
    open(
      withTraining({}),
      http.get("*/api/v1/training/courses", () => page([COURSE])),
      http.get("*/api/v1/training/courses/c1/sessions", () => page([SESSION])),
      http.post("*/api/v1/training/requests", async ({ request }) => {
        sent.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(REQUEST, { status: 201 });
      }),
    );
    renderApp("/training?tab=catalogue");
    fireEvent.click(await screen.findByRole("button", { name: /Request this training/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    expect(await within(dialog).findByText("Say why you need this training.")).toBeTruthy();
    expect(sent).toEqual([]);
    // a full session is offered, with a note that the request joins the waiting list
    const select = await within(dialog).findByLabelText("Session");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(2));
    fireEvent.change(select, { target: { value: "s1" } });
    expect(
      within(dialog).getByText("This session is full. A request joins the waiting list."),
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Why do you need this training/), {
      target: { value: "Fire warden" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    await waitFor(() =>
      expect(sent).toEqual([{ course_id: "c1", session_id: "s1", reason: "Fire warden" }]),
    );
  });

  it("hides 'Request this training' while the requests feature is off", async () => {
    open(
      withTraining({}, ["training.catalogue", "training.certificates"]),
      http.get("*/api/v1/training/courses", () => page([COURSE])),
    );
    renderApp("/training?tab=catalogue");
    await screen.findByRole("table");
    expect(screen.queryByRole("button", { name: /Request this training/ })).toBeNull();
  });

  it("lists my requests and withdraws a waiting one after a confirmation", async () => {
    const withdrawn: string[] = [];
    open(
      withTraining({}),
      http.get("*/api/v1/training/requests", () =>
        page([REQUEST, { ...REQUEST, id: "q2", status: "approved", enrolment_id: null }]),
      ),
      http.post("*/api/v1/training/requests/q1/cancel", () => {
        withdrawn.push("q1");
        return HttpResponse.json({ ...REQUEST, status: "cancelled" });
      }),
    );
    renderApp("/training?tab=requests");
    expect(await screen.findByText("Waiting for approval")).toBeTruthy();
    expect(screen.getByText("Approved. HR will choose a session.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Withdraw/ }).length).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: /Withdraw/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(withdrawn).toEqual(["q1"]));
  });
});

describe("team training", () => {
  it("shows the team's enrolments with a Person column and no scores", async () => {
    open(
      withTraining({ "people.employee.view": ["reports"] }),
      http.get("*/api/v1/training/enrolments", ({ request }) => {
        expect(new URL(request.url).searchParams.get("scope")).toBe("team");
        return page([
          {
            ...ENROLMENT,
            employee: { id: "e2", name: "Nadia Islam", department: "Service" },
            attendance: "present",
            outcome: "completed",
            score: "91.00",
            feedback: "Secret feedback",
          },
        ]);
      }),
    );
    renderApp("/training/team");
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Nadia Islam")).toBeTruthy();
    expect(screen.getByText(/Scores and feedback are not shown here/)).toBeTruthy();
    expect(screen.queryByText(/91/)).toBeNull();
    expect(screen.queryByText("Secret feedback")).toBeNull();
  });

  it("lists the team's requests and links a waiting one to Approvals", async () => {
    open(
      withTraining({ "people.employee.view": ["reports"] }, [...FEATURES]),
      http.get("*/api/v1/training/requests", () =>
        page([{ ...REQUEST, employee: { id: "e2", name: "Nadia Islam", department: null } }]),
      ),
    );
    renderApp("/training/team?tab=requests");
    expect(await screen.findByText("Nadia Islam")).toBeTruthy();
    const link = await screen.findByRole("link", { name: /Open approval/ });
    expect(link.getAttribute("href")).toBe("/approvals/a1");
  });

  it("switches the team list to the history", async () => {
    const asked: string[] = [];
    open(
      withTraining({ "people.employee.view": ["reports"] }),
      http.get("*/api/v1/training/enrolments", ({ request }) => {
        asked.push(new URL(request.url).searchParams.get("when") ?? "");
        return page([]);
      }),
    );
    renderApp("/training/team");
    const radio = await screen.findByRole("radio", { name: "History" });
    fireEvent.click(radio);
    await waitFor(() => expect(asked.at(-1)).toBe("history"));
    expect((screen.getByRole("radio", { name: "History" }) as HTMLInputElement).checked).toBe(true);
  });

  it("says so when the team has nothing", async () => {
    open(
      withTraining({ "people.employee.view": ["reports"] }),
      http.get("*/api/v1/training/enrolments", () => page([])),
    );
    renderApp("/training/team");
    expect(await screen.findByText("Nobody in your team is enrolled.")).toBeTruthy();
  });
});

describe("course and session pages", () => {
  it("shows a full session's capacity and waiting list", async () => {
    open(
      withTraining({}),
      http.get("*/api/v1/training/courses/c1", () => HttpResponse.json(COURSE)),
      http.get("*/api/v1/training/courses/c1/sessions", () => page([SESSION])),
    );
    renderApp("/training/courses/c1");
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Full")).toBeTruthy();
    expect(within(table).getByText("3 on the waiting list")).toBeTruthy();
    expect(within(table).getByRole("button", { name: /Request this training/ })).toBeTruthy();
  });

  it("shows places left on a session with room", async () => {
    open(
      withTraining({}),
      http.get("*/api/v1/training/courses/c1", () => HttpResponse.json(COURSE)),
      http.get("*/api/v1/training/courses/c1/sessions", () =>
        page([
          {
            ...SESSION,
            enrolled_count: 3,
            seats_left: 7,
            capacity: 10,
            full: false,
            waitlist_count: 0,
          },
        ]),
      ),
    );
    renderApp("/training/courses/c1");
    expect(await screen.findByText("7 of 10 places left")).toBeTruthy();
  });

  it("gives an employee no HR buttons and hides the cost", async () => {
    open(
      withTraining({}),
      http.get("*/api/v1/training/courses/c1", () => HttpResponse.json(COURSE)),
      http.get("*/api/v1/training/courses/c1/sessions", () => page([])),
    );
    renderApp("/training/courses/c1");
    expect(await screen.findByText("There are no upcoming sessions.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "New session" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
    expect(screen.queryByText("Cost")).toBeNull();
  });

  it("gives HR edit, new session and the cost", async () => {
    open(
      withTraining(HR),
      http.get("*/api/v1/training/courses/c1", () =>
        HttpResponse.json({ ...COURSE, cost: "2000.00", currency: "BDT" }),
      ),
      http.get("*/api/v1/training/courses/c1/sessions", () => page([])),
    );
    renderApp("/training/courses/c1");
    expect(await screen.findByRole("link", { name: "New session" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Edit" })).toBeTruthy();
    expect(screen.getByText("BDT 2000.00")).toBeTruthy();
    expect(await screen.findByText("This course has no sessions yet.")).toBeTruthy();
  });

  it("shows my place on a session and cancels it", async () => {
    const cancelled: string[] = [];
    open(
      withTraining({}),
      http.get("*/api/v1/training/sessions/s1", () =>
        HttpResponse.json({
          ...SESSION,
          full: false,
          seats_left: 1,
          can_request: false,
          my_enrolment: { id: "n1", status: "enrolled" },
          link: "https://meet.example.invalid/room",
        }),
      ),
      http.post("*/api/v1/training/enrolments/n1/cancel", () => {
        cancelled.push("n1");
        return HttpResponse.json({ ...ENROLMENT, status: "cancelled" });
      }),
    );
    renderApp("/training/sessions/s1");
    expect(await screen.findByText("You are enrolled")).toBeTruthy();
    expect(screen.getByRole("link", { name: "https://meet.example.invalid/room" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel enrolment" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel enrolment" }));
    await waitFor(() => expect(cancelled).toEqual(["n1"]));
  });

  it("answers 'Page not found' for a session I may not see", async () => {
    open(
      withTraining({}),
      http.get("*/api/v1/training/sessions/s9", () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "x", details: [], request_id: "r" } },
          { status: 404 },
        ),
      ),
    );
    renderApp("/training/sessions/s9");
    expect(await screen.findByText("Page not found")).toBeTruthy();
  });
});

describe("roster", () => {
  const roster = (rows: unknown[]) =>
    http.get("*/api/v1/training/sessions/s1/enrolments", () => page(rows));

  it("shows the waiting list with places and no roster to an employee", async () => {
    let asked = false;
    open(
      withTraining({}),
      http.get("*/api/v1/training/sessions/s1", () => HttpResponse.json(SESSION)),
      http.get("*/api/v1/training/sessions/s1/enrolments", () => {
        asked = true;
        return page([]);
      }),
    );
    renderApp("/training/sessions/s1");
    await screen.findByText("3 on the waiting list");
    expect(screen.queryByRole("heading", { name: "Roster" })).toBeNull();
    expect(asked).toBe(false);
  });

  it("lists enrolled and waitlisted people for HR with their place", async () => {
    open(
      withTraining(HR),
      http.get("*/api/v1/training/sessions/s1", () => HttpResponse.json(SESSION)),
      roster([
        ENROLMENT,
        {
          ...ENROLMENT,
          id: "n2",
          employee: { id: "e2", name: "Nadia Islam", department: null },
          status: "waitlisted",
          waitlist_position: 1,
        },
      ]),
    );
    renderApp("/training/sessions/s1");
    expect(await screen.findByText("Waiting list place 1")).toBeTruthy();
    expect(screen.getByText("2 enrolled, 3 on the waiting list", { exact: false })).toBeTruthy();
    expect(screen.getByText(/Scores and feedback are shown to HR/)).toBeTruthy();
    // nobody can be recorded before the session starts
    expect(screen.queryByRole("button", { name: /^Record/ })).toBeNull();
  });

  it("needs a person or a department before enrolling", async () => {
    const posted: unknown[] = [];
    open(
      withTraining(HR),
      http.get("*/api/v1/training/sessions/s1", () => HttpResponse.json(SESSION)),
      roster([]),
      http.post("*/api/v1/training/sessions/s1/enrolments", async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json({ enrolled: ["n9"], waitlisted: [], skipped: [] });
      }),
    );
    renderApp("/training/sessions/s1");
    fireEvent.click(await screen.findByRole("button", { name: "Enrol people" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText("This session is full. People you enrol join the waiting list."),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Enrol people" }));
    expect(
      await within(dialog).findByText("Choose at least one person or a department."),
    ).toBeTruthy();
    expect(posted).toEqual([]);
  });

  it("records attendance, then completion, only for a present person", async () => {
    const calls: { path: string; body: unknown }[] = [];
    const started = {
      ...SESSION,
      starts_at: "2020-03-10T09:00:00Z",
      ends_at: "2020-03-10T13:00:00Z",
    };
    open(
      withTraining(HR),
      http.get("*/api/v1/training/sessions/s1", () => HttpResponse.json(started)),
      roster([ENROLMENT]),
      http.put("*/api/v1/training/enrolments/n1/attendance", async ({ request }) => {
        calls.push({ path: "attendance", body: await request.json() });
        return HttpResponse.json({ ...ENROLMENT, attendance: "present" });
      }),
      http.put("*/api/v1/training/enrolments/n1/completion", async ({ request }) => {
        calls.push({ path: "completion", body: await request.json() });
        return HttpResponse.json({ ...ENROLMENT, attendance: "present", outcome: "completed" });
      }),
    );
    renderApp("/training/sessions/s1");
    fireEvent.click(await screen.findByRole("button", { name: /^Record/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Outcome"), { target: { value: "completed" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText("Mark the person present or choose attendance first."),
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Attendance"), { target: { value: "absent" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText("Completion needs the person to be marked present."),
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Attendance"), { target: { value: "present" } });
    fireEvent.change(within(dialog).getByLabelText("Score (0 to 100)"), {
      target: { value: "88.5" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.length).toBe(2));
    expect(calls[0]).toEqual({ path: "attendance", body: { attendance: "present" } });
    expect(calls[1]).toEqual({
      path: "completion",
      body: { outcome: "completed", score: "88.5", feedback: "" },
    });
  });
});

describe("forms", () => {
  it("names the first problem of a course and sends nothing", async () => {
    const posted: unknown[] = [];
    open(
      withTraining(HR),
      http.post("*/api/v1/training/courses", async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json(COURSE, { status: 201 });
      }),
    );
    renderApp("/training/courses/new");
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    expect(await screen.findByText("Enter a title.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Fire safety" } });
    fireEvent.change(screen.getByLabelText(/^Default hours/), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText(/^Cost/), { target: { value: "2000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Name the currency of the cost.")).toBeTruthy();
    expect(posted).toEqual([]);
    fireEvent.change(screen.getByLabelText(/^Currency/), { target: { value: "bdt" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(posted.length).toBe(1));
    expect(posted[0]).toMatchObject({
      title: "Fire safety",
      duration_hours: "4",
      cost: "2000",
      currency: "BDT",
      validity_months: null,
    });
  });

  it("refuses a session that ends before it starts", async () => {
    const posted: unknown[] = [];
    open(
      withTraining(HR),
      http.get("*/api/v1/training/courses/c1", () => HttpResponse.json(COURSE)),
      http.post("*/api/v1/training/courses/c1/sessions", async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json(SESSION, { status: 201 });
      }),
    );
    renderApp("/training/courses/c1/sessions/new");
    fireEvent.change(await screen.findByLabelText(/^Starts/), {
      target: { value: "2031-03-10T15:00" },
    });
    fireEvent.change(screen.getByLabelText(/^Ends/), { target: { value: "2031-03-10T09:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("The session cannot end before it starts.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Ends/), { target: { value: "2031-03-10T17:00" } });
    fireEvent.change(screen.getByLabelText(/^Meeting link/), {
      target: { value: "http://x.invalid" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Use a link that starts with https://.")).toBeTruthy();
    expect(posted).toEqual([]);
    fireEvent.change(screen.getByLabelText(/^Meeting link/), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(posted.length).toBe(1));
    expect(posted[0]).toMatchObject({
      starts_at: "2031-03-10T15:00:00.000Z",
      ends_at: "2031-03-10T17:00:00.000Z",
      hours: "4.00",
      capacity: null,
    });
  });

  it("gives an employee 'No access' to the course form", async () => {
    open(withTraining({}));
    renderApp("/training/courses/new");
    expect(await screen.findByText("No access")).toBeTruthy();
  });
});

describe("training admin", () => {
  it("lists courses with cost and an inactive one", async () => {
    open(
      withTraining(HR),
      http.get("*/api/v1/training/courses", () =>
        page([
          { ...COURSE, cost: "2000.00", currency: "BDT" },
          { ...COURSE, id: "c2", title: "Old course", is_active: false, cost: null },
        ]),
      ),
    );
    renderApp("/training/admin");
    const table = await screen.findByRole("table");
    expect(table.className).toBe("data-table");
    expect(within(table).getByText("BDT 2000.00")).toBeTruthy();
    expect(within(table).getByText("Inactive")).toBeTruthy();
    expect(screen.getByRole("link", { name: "New course" })).toBeTruthy();
  });

  it("gives an enrolment-only holder no 'New course' button", async () => {
    open(
      withTraining({ "training.enrolment.manage": ["organization"] }),
      http.get("*/api/v1/training/courses", () => page([COURSE])),
    );
    renderApp("/training/admin");
    await screen.findByRole("table");
    expect(screen.queryByRole("link", { name: "New course" })).toBeNull();
  });

  it("flags an approved request that has no session yet", async () => {
    open(
      withTraining(HR),
      http.get("*/api/v1/training/requests", () =>
        page([{ ...REQUEST, status: "approved", enrolment_id: null }]),
      ),
    );
    renderApp("/training/admin?tab=requests");
    expect(await screen.findByText("Needs a session")).toBeTruthy();
  });
});

describe("report", () => {
  const REPORT = {
    from: "2031-01-01",
    to: "2031-12-31",
    group: "employee",
    rows: [
      {
        group: { id: "e1", name: "Asha Rahman" },
        places: 3,
        held: 2,
        completed: 1,
        hours: "4.00",
        completion_rate: 0.5,
      },
    ],
    totals: { people: 1, places: 3, held: 2, completed: 1, hours: "4.00", completion_rate: 0.5 },
    certificates: {
      expiring_count: 1,
      expired_count: 2,
      expiring: [
        {
          id: "k1",
          employee: { id: "e1", name: "Asha Rahman" },
          course: "Fire safety",
          expires_on: "2031-01-10",
          days_left: 12,
        },
      ],
    },
  };

  it("shows totals, rows and certificates that run out", async () => {
    open(
      withTraining(HR),
      http.get("*/api/v1/training/reports/summary", () => HttpResponse.json(REPORT)),
    );
    renderApp("/training/report");
    expect(await screen.findByText("50.0%", { selector: ".stat-value" })).toBeTruthy();
    const tables = await screen.findAllByRole("table");
    expect(tables.length).toBe(2);
    expect(tables.every((table) => table.className === "data-table")).toBe(true);
    expect(within(tables[0] as HTMLElement).getByText("Asha Rahman")).toBeTruthy();
    expect(within(tables[1] as HTMLElement).getByText("Fire safety")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeTruthy();
    expect(
      screen.getByText("This report shows names and totals, not scores or feedback."),
    ).toBeTruthy();
  });

  it("asks again with the period and grouping chosen", async () => {
    const asked: URLSearchParams[] = [];
    open(
      withTraining(HR),
      http.get("*/api/v1/training/reports/summary", ({ request }) => {
        asked.push(new URL(request.url).searchParams);
        return HttpResponse.json(REPORT);
      }),
    );
    renderApp("/training/report");
    await screen.findAllByRole("table");
    fireEvent.click(screen.getByRole("radio", { name: "Department" }));
    await waitFor(() => expect(asked.at(-1)?.get("group")).toBe("department"));
  });

  it("names a period that ends before it starts and sends nothing", async () => {
    let calls = 0;
    open(
      withTraining(HR),
      http.get("*/api/v1/training/reports/summary", () => {
        calls += 1;
        return HttpResponse.json(REPORT);
      }),
    );
    renderApp("/training/report");
    await screen.findAllByRole("table");
    const before = calls;
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2099-01-01" } });
    expect(await screen.findByText("The end of the period is before its start.")).toBeTruthy();
    expect(calls).toBe(before);
    expect(
      (screen.getByRole("button", { name: "Download CSV" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("says so when the period holds no training", async () => {
    open(
      withTraining(HR),
      http.get("*/api/v1/training/reports/summary", () =>
        HttpResponse.json({
          ...REPORT,
          rows: [],
          certificates: { expiring_count: 0, expired_count: 0, expiring: [] },
        }),
      ),
    );
    renderApp("/training/report");
    expect(await screen.findByText("There is no training in this period.")).toBeTruthy();
    expect(screen.getByText("No certificate runs out in the next 30 days.")).toBeTruthy();
  });
});
