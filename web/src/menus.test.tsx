/** Menus by need: the short menu, collapsible groups, top-bar shortcuts and notification kinds. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Me } from "@orgflow/api-client";

import { notificationKind } from "./components/Notifications";
import { reachBeyondOwn, reachesOthers } from "./permissions";
import {
  ADMIN,
  background,
  csrf,
  meHandler,
  page,
  renderApp,
  server,
  startMockServer,
} from "./test-utils";

startMockServer();

const FEATURES: Record<string, string[]> = {
  leave: ["leave.types", "leave.applications", "leave.balances", "leave.reports"],
  attendance: ["attendance.checkin", "attendance.shifts", "attendance.reports"],
  payroll: ["payroll.structures", "payroll.runs", "payroll.payslips", "payroll.reports"],
  tasks: ["tasks.tasks", "tasks.reports"],
  forms: ["forms.forms", "forms.submissions"],
  announcements: ["announcements.announcements"],
  messaging: ["messaging.direct", "messaging.groups"],
  documents: ["documents.folders"],
  calendar: ["calendar.events"],
  hr: ["hr.profiles"],
};

function person(permissions: Record<string, string[]>, over: Partial<Me> = {}): Me {
  return {
    ...ADMIN,
    user: { ...ADMIN.user, id: "u-test", display_name: "Asha Rahman" },
    employee: { id: "e1", employee_code: "E1", full_name: "Asha Rahman", job_title: "Engineer" },
    roles: [],
    permissions,
    modules: [
      { key: "organization", features: [] },
      { key: "people", features: [] },
      { key: "accounts", features: [] },
      { key: "notifications", features: ["notifications.in-app", "notifications.push"] },
      { key: "approvals", features: [] },
      ...Object.entries(FEATURES).map(([key, features]) => ({ key, features })),
    ],
    ...over,
  };
}

const OWN = ["own"];
/** What an ordinary employee holds: only their own things. */
const STAFF: Record<string, string[]> = {
  "people.employee.view": OWN,
  "leave.application.apply": OWN,
  "leave.application.view": OWN,
  "leave.report.view": OWN,
  "attendance.record.checkin": OWN,
  "attendance.record.view": OWN,
  "attendance.report.view": OWN,
  "tasks.task.create": OWN,
  "tasks.task.view": OWN,
  "tasks.report.view": OWN,
  "forms.submission.create": OWN,
  "forms.submission.view": OWN,
  "announcements.announcement.view": OWN,
  "messaging.message.send": OWN,
  "organization.profile.view": ["organization"],
};
const MANAGER = {
  ...STAFF,
  "people.employee.view": ["reports"],
  "leave.application.view": ["reports"],
};

const summaries = (announcements = 0, messages = 0) => [
  http.get("*/api/v1/announcements/summary", () =>
    HttpResponse.json({ unread: announcements, to_acknowledge: 0 }),
  ),
  http.get("*/api/v1/messaging/summary", () =>
    HttpResponse.json({ unread_messages: messages, unread_conversations: messages ? 1 : 0 }),
  ),
];

async function mainNav() {
  return screen.findByRole("navigation", { name: "Main navigation" });
}
const names = (nav: HTMLElement) =>
  within(nav)
    .queryAllByRole("link")
    .map((a) => a.textContent?.trim() ?? "");
async function openAll(nav: HTMLElement) {
  for (const toggle of within(nav).queryAllByRole("button", { expanded: false })) {
    fireEvent.click(toggle);
  }
}

describe("reachBeyondOwn", () => {
  it("is false for nobody and for someone whose rights stop at their own record", () => {
    expect(reachBeyondOwn(null)).toBe(false);
    expect(reachBeyondOwn(person(STAFF))).toBe(false);
    expect(reachBeyondOwn(person({}))).toBe(false);
  });

  it("is true for people view beyond own, structure or settings management, or any management right", () => {
    expect(reachBeyondOwn(person({ "people.employee.view": ["reports"] }))).toBe(true);
    expect(reachBeyondOwn(person({ "people.employee.view": ["own", "department"] }))).toBe(true);
    for (const code of [
      "organization.department.manage",
      "organization.branch.manage",
      "organization.settings.manage",
      "audit.log.view",
      "accounts.role.manage",
    ]) {
      expect(reachBeyondOwn(person({ ...STAFF, [code]: ["organization"] })), code).toBe(true);
    }
  });

  it("is true for the Owner and Administrator levels", () => {
    const level = (system_key: string) =>
      person(STAFF, {
        roles: [{ id: "r", name: system_key, system_key } as Me["roles"][number]],
      });
    expect(reachBeyondOwn(level("owner"))).toBe(true);
    expect(reachBeyondOwn(level("administrator"))).toBe(true);
    expect(reachBeyondOwn(level("custom"))).toBe(false);
  });
});

describe("reachesOthers", () => {
  it("is true only for a scope beyond own", () => {
    const me = person({ "a.b": ["own"], "c.d": ["own", "reports"], "e.f": ["organization"] });
    expect(reachesOthers(me, "a.b")).toBe(false);
    expect(reachesOthers(me, "a.b", "c.d")).toBe(true);
    expect(reachesOthers(me, "e.f")).toBe(true);
    expect(reachesOthers(me, "missing")).toBe(false);
    expect(reachesOthers(null, "a.b")).toBe(false);
  });
});

describe("the menu by need", () => {
  it("keeps the entries an officer holds the right for, without any people view", async () => {
    const ORG = ["organization"];
    const officer = person(
      {
        ...STAFF,
        "payroll.run.process": ORG,
        "payroll.run.view": ORG,
        "finance.reimbursement.manage": ORG,
        "sales.settings.manage": ORG,
        "sales.report.view": ["reports"],
        "hr.field.manage": ORG,
        "organization.report.view": ["reports"],
      },
      {
        modules: [
          ...person({}).modules,
          { key: "finance", features: ["finance.expenses", "finance.reimbursements"] },
          { key: "sales", features: ["sales.parties", "sales.reports"] },
        ],
      },
    );
    server.use(meHandler(officer), ...background(), ...summaries());
    renderApp("/account");
    const nav = await mainNav();
    await openAll(nav);
    const shown = names(nav);
    for (const label of [
      "Payments",
      "Payroll runs",
      "Sales settings",
      "Sales reports",
      "Reports",
      "HR settings",
    ]) {
      expect(shown, label).toContain(label);
    }
    // The directory stays hidden: the person has no people view beyond their own record.
    for (const hidden of ["People", "Org chart", "Departments", "Team leave"]) {
      expect(shown, hidden).not.toContain(hidden);
    }
  });

  it("gives an ordinary employee no people search and no workforce dashboard on Home", async () => {
    server.use(meHandler(person(STAFF)), ...background(), ...summaries());
    renderApp("/");
    await mainNav();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("link", { name: "Org chart" })).toBeNull();
    expect(screen.queryByText(/^Headcount/)).toBeNull();
  });

  it("is short for an ordinary employee", async () => {
    server.use(meHandler(person(STAFF)), ...background(), ...summaries());
    renderApp("/account");
    const nav = await mainNav();
    await openAll(nav);
    const shown = names(nav);
    expect(shown).toEqual(
      expect.arrayContaining([
        "Home",
        "Announcements",
        "Messages",
        "Documents",
        "Calendar",
        "My leave",
        "My attendance",
        "My tasks",
        "Forms",
      ]),
    );
    for (const hidden of [
      "People",
      "Org chart",
      "Departments",
      "Branches",
      "Reports",
      "Team leave",
      "Leave report",
      "Team attendance",
      "Attendance report",
      "Team tasks",
      "Task report",
      "Form submissions",
      "Organization",
      "Users",
    ]) {
      expect(shown, hidden).not.toContain(hidden);
    }
    expect(within(nav).queryByRole("button", { name: "Settings" })).toBeNull();
  });

  it("is the full menu for a manager", async () => {
    server.use(meHandler(person(MANAGER)), ...background(), ...summaries());
    renderApp("/account");
    const nav = await mainNav();
    await openAll(nav);
    const shown = names(nav);
    for (const label of ["People", "Organization", "Team leave"]) {
      expect(shown, label).toContain(label);
    }
    // One entry gathers the three pages; it opens the first one this person may open.
    for (const gone of ["Org chart", "Departments", "Branches"]) {
      expect(shown, gone).not.toContain(gone);
    }
    expect(
      within(nav)
        .getAllByRole("link", { name: "Organization" })
        .map((a) => a.getAttribute("href")),
    ).toContain("/org-chart");
  });

  it("is the full menu, with Settings, for an administrator", async () => {
    server.use(meHandler(ADMIN), ...background(), ...summaries());
    renderApp("/account");
    const nav = await mainNav();
    await openAll(nav);
    const shown = names(nav);
    for (const label of ["Users", "Access levels"]) {
      expect(shown, label).toContain(label);
    }
    expect(shown).toContain("Organization");
    for (const gone of ["Departments", "Branches"]) expect(shown, gone).not.toContain(gone);
    expect(within(nav).getByRole("button", { name: "Settings" })).toBeTruthy();
  });

  it("calls the leave group Time off", async () => {
    server.use(meHandler(person(STAFF)), ...background(), ...summaries());
    renderApp("/account");
    const nav = await mainNav();
    expect(within(nav).getByRole("button", { name: "Time off" })).toBeTruthy();
    expect(within(nav).queryByRole("button", { name: "Leave" })).toBeNull();
  });
});

describe("collapsible groups", () => {
  it("starts closed, opens with the button and is remembered for the person", async () => {
    server.use(meHandler(person(STAFF)), ...background(), ...summaries());
    const view = renderApp("/account");
    const nav = await mainNav();
    const toggle = within(nav).getByRole("button", { name: "Time off" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(within(nav).queryByRole("link", { name: "My leave" })).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(within(nav).getByRole("link", { name: "My leave" })).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("orgflow.nav.u-test") ?? "{}")).toEqual({
      navLeave: true,
    });
    view.unmount();

    renderApp("/account");
    const again = await mainNav();
    await waitFor(() =>
      expect(
        within(again).getByRole("button", { name: "Time off" }).getAttribute("aria-expanded"),
      ).toBe("true"),
    );
    fireEvent.click(within(again).getByRole("button", { name: "Time off" }));
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem("orgflow.nav.u-test") ?? "{}")).toEqual({
        navLeave: false,
      }),
    );
  });

  it("opens the group of the current page", async () => {
    server.use(
      meHandler(person(STAFF)),
      ...background(),
      ...summaries(),
      http.get("*/api/v1/leave/balances", () => page([])),
      http.get("*/api/v1/leave/applications", () => page([])),
      http.get("*/api/v1/leave/types", () => page([])),
      http.get("*/api/v1/leave/me/applications", () => page([])),
      http.get("*/api/v1/leave/me/balances", () => HttpResponse.json({ year: 2026, results: [] })),
      http.get("*/api/v1/leave/holidays", () => page([])),
    );
    renderApp("/leave");
    const nav = await mainNav();
    expect(
      within(nav).getByRole("button", { name: "Time off" }).getAttribute("aria-expanded"),
    ).toBe("true");
    expect(
      within(nav).getByRole("button", { name: "Attendance" }).getAttribute("aria-expanded"),
    ).toBe("false");
  });
});

describe("collapsed menu", () => {
  async function collapse() {
    const nav = await mainNav();
    fireEvent.click(screen.getByRole("button", { name: "Close sidebar" }));
    return nav;
  }

  it("keeps notifications out of the account menu (the bell is the one way in)", async () => {
    server.use(meHandler(person(STAFF)), ...background(), ...summaries());
    renderApp("/");
    await screen.findByRole("button", { name: "Notifications" });
    fireEvent.click(screen.getByRole("button", { name: "Account menu" }));
    const menu = await screen.findByRole("menu", { name: "Account menu" });
    expect(within(menu).queryByRole("menuitem", { name: "Notifications" })).toBeNull();
  });

  it("toggles with the button and is remembered for the person", async () => {
    server.use(meHandler(person(STAFF)), ...background(), ...summaries());
    const view = renderApp("/account");
    const nav = await collapse();
    const expand = screen.getByRole("button", { name: "Open sidebar" });
    expect(expand.getAttribute("aria-expanded")).toBe("false");
    expect(within(nav).getByRole("button", { name: "Time off" })).toBeTruthy();
    expect(localStorage.getItem("orgflow.nav.collapsed.u-test")).toBe("true");
    view.unmount();

    renderApp("/account");
    await screen.findByRole("button", { name: "Open sidebar" });
    fireEvent.click(screen.getByRole("button", { name: "Open sidebar" }));
    expect(localStorage.getItem("orgflow.nav.collapsed.u-test")).toBe("false");
    expect(
      screen.getByRole("button", { name: "Close sidebar" }).getAttribute("aria-expanded"),
    ).toBe("true");
  });

  it("puts the toggle in the sidebar header, next to the logo, with the shortcut in its title", async () => {
    server.use(meHandler(person(STAFF)), ...background(), ...summaries());
    renderApp("/account");
    await mainNav();
    const toggle = screen.getByRole("button", { name: "Close sidebar" });
    const header = document.querySelector(".sidebar-brand") as HTMLElement;
    expect(header.contains(toggle)).toBe(true);
    expect(toggle.getAttribute("title")).toMatch(/Close sidebar \(.*S\)/);
    // No second toggle at the bottom of the menu.
    expect(screen.getAllByRole("button", { name: /(Close|Open) sidebar/ })).toHaveLength(1);
    fireEvent.click(toggle);
    const open = screen.getByRole("button", { name: "Open sidebar" });
    expect(header.contains(open)).toBe(true);
    expect(open.getAttribute("title")).toMatch(/Open sidebar \(/);
  });

  it("keeps the logo in the closed rail and the open button beside it for hover and focus", async () => {
    server.use(meHandler(person(STAFF)), ...background(), ...summaries());
    renderApp("/account");
    await collapse();
    const header = document.querySelector(".sidebar-brand") as HTMLElement;
    expect(header.querySelector(".sidebar-mark")).toBeTruthy();
    expect(header.querySelector(".sidebar-wordmark")).toBeTruthy();
    const open = screen.getByRole("button", { name: "Open sidebar" });
    open.focus();
    expect(header.matches(":focus-within")).toBe(true);
  });

  it("names a single entry in a tooltip after a short delay, and at once on focus", async () => {
    server.use(meHandler(person(STAFF)), ...background(), ...summaries());
    renderApp("/account");
    const nav = await collapse();
    const home = within(nav).getByRole("link", { name: "Home" });
    const item = home.closest("li") as HTMLElement;
    const tip = item.querySelector(".rail-tip") as HTMLElement;
    expect(tip.hidden).toBe(true);
    fireEvent.mouseEnter(item);
    expect(tip.hidden).toBe(true);
    await waitFor(() => expect(tip.hidden).toBe(false));
    expect(tip.textContent).toBe("Home");
    fireEvent.mouseLeave(item);
    await waitFor(() => expect(tip.hidden).toBe(true));
    fireEvent.focusIn(home);
    expect(tip.hidden).toBe(false);
  });

  it("toggles with Ctrl+Shift+S, but not while typing in a field", async () => {
    server.use(meHandler(person(STAFF)), ...background(), ...summaries());
    renderApp("/account");
    await mainNav();
    const sidebar = () => document.querySelector(".shell") as HTMLElement;
    expect(sidebar().hasAttribute("data-collapsed")).toBe(false);
    fireEvent.keyDown(document.body, { key: "S", ctrlKey: true, shiftKey: true });
    expect(sidebar().hasAttribute("data-collapsed")).toBe(true);
    fireEvent.keyDown(document.body, { key: "s", metaKey: true, shiftKey: true });
    expect(sidebar().hasAttribute("data-collapsed")).toBe(false);
    const field = document.createElement("input");
    document.body.appendChild(field);
    field.focus();
    fireEvent.keyDown(field, { key: "S", ctrlKey: true, shiftKey: true });
    expect(sidebar().hasAttribute("data-collapsed")).toBe(false);
    field.remove();
    // Ctrl+S without Shift does nothing.
    fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
    expect(sidebar().hasAttribute("data-collapsed")).toBe(false);
  });

  it("shows an icon with an accessible name for each entry and group", async () => {
    server.use(meHandler(person(STAFF)), ...background(), ...summaries());
    renderApp("/account");
    const nav = await collapse();
    expect(within(nav).getByRole("link", { name: "Home" })).toBeTruthy();
    for (const group of ["Time off", "Attendance", "Communication"]) {
      const button = within(nav).getByRole("button", { name: group });
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(button.getAttribute("aria-controls")).toBeTruthy();
    }
  });

  it("opens a flyout with the person's entries on hover and on focus", async () => {
    server.use(meHandler(person(STAFF)), ...background(), ...summaries());
    renderApp("/account");
    const nav = await collapse();
    const button = within(nav).getByRole("button", { name: "Time off" });
    expect(within(nav).queryByRole("link", { name: "My leave" })).toBeNull();
    fireEvent.mouseEnter(button.closest("li") as HTMLElement);
    const flyout = await within(nav).findByRole("group", { name: "Time off" });
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(within(flyout).getByRole("link", { name: "My leave" })).toBeTruthy();
    // Staff get only their own entries, no team or report pages.
    expect(within(flyout).queryByRole("link", { name: "Team calendar" })).toBeNull();
    expect(within(flyout).queryByRole("link", { name: "Leave report" })).toBeNull();

    const other = within(nav).getByRole("button", { name: "Attendance" });
    fireEvent.focusIn(other);
    expect(await within(nav).findByRole("group", { name: "Attendance" })).toBeTruthy();
  });

  it("closes with Escape, returning focus to the icon, and moves with the arrow keys", async () => {
    server.use(meHandler(person(STAFF)), ...background(), ...summaries());
    renderApp("/account");
    const nav = await collapse();
    const button = within(nav).getByRole("button", { name: "Time off" });
    button.focus();
    fireEvent.click(button);
    const flyout = await within(nav).findByRole("group", { name: "Time off" });
    const links = within(flyout).getAllByRole("link");
    fireEvent.keyDown(button, { key: "ArrowDown" });
    expect(document.activeElement).toBe(links[0]);
    fireEvent.keyDown(links[0] as HTMLElement, { key: "ArrowUp" });
    expect(document.activeElement).toBe(button);
    fireEvent.keyDown(links[0] as HTMLElement, { key: "Escape" });
    await waitFor(() => expect(button.getAttribute("aria-expanded")).toBe("false"));
    expect(document.activeElement).toBe(button);
  });

  it("closes when a click lands outside", async () => {
    server.use(meHandler(person(STAFF)), ...background(), ...summaries());
    renderApp("/account");
    const nav = await collapse();
    const button = within(nav).getByRole("button", { name: "Time off" });
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(button.getAttribute("aria-expanded")).toBe("false"));
  });
});

describe("phone drawer", () => {
  function phone() {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("max-width: 767px"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    return () => {
      window.matchMedia = original;
    };
  }

  it("opens over a backdrop, locks the page and closes with Escape, the backdrop or a page", async () => {
    const restore = phone();
    try {
      server.use(meHandler(person(STAFF)), ...background(), ...summaries());
      renderApp("/account");
      await mainNav();
      const shell = document.querySelector(".shell") as HTMLElement;
      expect(shell.hasAttribute("data-collapsed")).toBe(false);
      const menu = screen.getByRole("button", { name: "Open menu" });
      fireEvent.click(menu);
      expect(shell.hasAttribute("data-nav-open")).toBe(true);
      expect(document.body.classList.contains("nav-locked")).toBe(true);
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close menu" }));
      fireEvent.keyDown(document, { key: "Escape" });
      await waitFor(() => expect(shell.hasAttribute("data-nav-open")).toBe(false));
      expect(document.body.classList.contains("nav-locked")).toBe(false);

      fireEvent.click(menu);
      fireEvent.click(document.querySelector(".scrim") as HTMLElement);
      expect(shell.hasAttribute("data-nav-open")).toBe(false);

      fireEvent.click(menu);
      fireEvent.click(within(await mainNav()).getByRole("link", { name: "Home" }));
      expect(shell.hasAttribute("data-nav-open")).toBe(false);
    } finally {
      restore();
    }
  });

  it("keeps Tab inside the open drawer", async () => {
    const restore = phone();
    try {
      server.use(meHandler(person(STAFF)), ...background(), ...summaries());
      renderApp("/account");
      await mainNav();
      fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
      const close = screen.getByRole("button", { name: "Close menu" });
      expect(document.activeElement).toBe(close);
      fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
      expect(document.querySelector(".sidebar")?.contains(document.activeElement)).toBe(true);
    } finally {
      restore();
    }
  });
});

describe("top bar shortcuts", () => {
  it("shows Messages with its unread count and no separate Announcements link", async () => {
    server.use(meHandler(person(STAFF)), ...background(), ...summaries(3, 7));
    renderApp("/account");
    const messages = await screen.findByRole("link", { name: "Messages, 7 unread" });
    expect(messages.getAttribute("href")).toBe("/messaging");
    expect(within(messages).getByText("7")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Announcements,/ })).toBeNull();
    for (const top of screen.getAllByRole("banner"))
      expect(within(top).queryByRole("link", { name: /Announcements/ })).toBeNull();
    // The sidebar entry under Communication stays.
    const nav = await mainNav();
    await openAll(nav);
    expect(within(nav).getByRole("link", { name: /Announcements/ })).toBeTruthy();
  });

  it("shows no count while nothing is unread", async () => {
    server.use(meHandler(person(STAFF)), ...background(), ...summaries(0, 0));
    renderApp("/account");
    expect(await screen.findByRole("link", { name: "Messages" })).toBeTruthy();
  });

  it("leaves Messages out when the module or the right is missing", async () => {
    const me = person(STAFF);
    const { "messaging.message.send": _drop, ...rest } = me.permissions;
    void _drop;
    me.permissions = rest;
    server.use(meHandler(me), ...background(), ...summaries(1, 1));
    renderApp("/account");
    await screen.findByRole("button", { name: "Notifications" });
    expect(screen.queryByRole("link", { name: /^Messages/ })).toBeNull();
  });
});

describe("notification kinds", () => {
  it("tells announcements from every other notification", () => {
    expect(notificationKind("announcements.published")).toBe("announcement");
    for (const kind of ["approval.requested", "leave.notice", "payroll.payslip_published"])
      expect(notificationKind(kind), kind).toBe("other");
  });

  it("labels each item in the bell, marks it read on opening and follows its link", async () => {
    const read: string[] = [];
    const opened: string[] = [];
    const item = (id: string, kind: string, title: string, link: string) => ({
      id,
      kind,
      title,
      body: "",
      link,
      source_module: "x",
      subject_type: "",
      subject_id: "",
      read_at: null,
      created_at: "2026-12-10T08:00:00Z",
    });
    server.use(
      meHandler(person(STAFF)),
      ...background(1),
      ...summaries(),
      http.get("*/api/v1/notifications", () =>
        page([
          item("n1", "announcements.published", "Office closed on Friday", "/announcements/a1"),
          item("n2", "payroll.payslip_published", "Payslip ready", "/payroll/payslips/p1"),
        ]),
      ),
      http.post("*/api/v1/notifications/n1/read", () => {
        read.push("n1");
        return HttpResponse.json({});
      }),
      http.get("*/api/v1/announcements/a1", () => {
        opened.push("a1");
        return HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "x", details: [], request_id: "r" } },
          { status: 404 },
        );
      }),
      csrf,
    );
    renderApp("/account");
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    const panel = await screen.findByRole("region", { name: "Latest notifications" });
    const labels = (await within(panel).findAllByTestId("notification-kind")).map(
      (n) => n.textContent,
    );
    expect(labels).toEqual(["Announcement", "Notification"]);
    const rows = within(panel).getAllByRole("listitem");
    expect(rows[0]!.querySelector("svg.lucide-megaphone")).toBeTruthy();
    expect(rows[1]!.querySelector("svg.lucide-bell")).toBeTruthy();
    expect(
      within(panel).getByRole("link", { name: "All announcements" }).getAttribute("href"),
    ).toBe("/announcements");
    expect(within(panel).getByRole("link", { name: "See all notifications" })).toBeTruthy();
    fireEvent.click(within(panel).getAllByRole("button", { name: /Office closed on Friday/ })[0]!);
    await waitFor(() => expect(read).toEqual(["n1"]));
    await waitFor(() => expect(opened).toEqual(["a1"]));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Latest notifications" })).toBeNull(),
    );
  });
});

describe("a closed group with something waiting", () => {
  it("tells a screen reader how many", async () => {
    server.use(meHandler(person(STAFF)), ...background(), ...summaries(2, 3));
    renderApp("/account");
    const nav = await mainNav();
    const toggle = await within(nav).findByRole("button", { name: /Communication/ });
    await waitFor(() => expect(toggle.textContent).toContain("5 waiting"));
  });
});

describe("the management list", () => {
  it("equals the server's Administrator baseline without the two view rights", async () => {
    const { readFileSync } = await import("node:fs");
    const text = readFileSync("../backend/orgflow/modules/accounts/baseline.py", "utf8");
    const block = /ADMINISTRATOR_BASELINE[^=]*=\s*\(([\s\S]*?)\n\)/.exec(text)?.[1] ?? "";
    const server = [...block.matchAll(/^\s*"([a-z_.]+)",/gm)]
      .map((m) => m[1]!)
      .filter((code) => code !== "organization.profile.view" && code !== "people.employee.view");
    expect(server.length).toBeGreaterThan(20);
    const { MANAGEMENT_PERMISSIONS } = await import("./permissions");
    expect([...MANAGEMENT_PERMISSIONS].sort()).toEqual([...server].sort());
    // The phone keeps its own copy of the list: it must be the same one.
    const phone = readFileSync("../mobile/src/admin/permissions.ts", "utf8");
    const phoneBlock =
      /MANAGEMENT_PERMISSIONS: readonly string\[\] = \[([\s\S]*?)\];/.exec(phone)?.[1] ?? "";
    const onPhone = [...phoneBlock.matchAll(/"([a-z_.]+)"/g)].map((m) => m[1]!);
    expect(onPhone.sort()).toEqual([...server].sort());
  });
});

describe("the Organization pages", () => {
  const stubs = [
    http.get("*/api/v1/departments", () => page([])),
    http.get("*/api/v1/branches", () => page([])),
    http.get("*/api/v1/employees", () => page([])),
  ];

  it("show a tab bar with the three pages for a manager, the current one marked", async () => {
    server.use(meHandler(person(MANAGER)), ...background(), ...summaries(), ...stubs);
    renderApp("/departments");
    const bar = await screen.findByRole("navigation", { name: "Organization" });
    const links = within(bar).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["Org chart", "Departments", "Branches"]);
    expect(
      within(bar).getByRole("link", { name: "Departments" }).getAttribute("aria-current"),
    ).toBe("page");
    expect(within(bar).getByRole("link", { name: "Org chart" }).getAttribute("aria-current")).toBe(
      null,
    );
    // The sidebar entry is marked on every one of the pages.
    const nav = await mainNav();
    const entry = within(nav)
      .getAllByRole("link", { name: "Organization" })
      .find((a) => a.getAttribute("href") === "/org-chart");
    expect(entry?.className).toContain("active");
  });

  it("list only the tabs the person may open", async () => {
    const me = person({ ...STAFF, "organization.department.manage": ["organization"] });
    me.modules = me.modules.filter((m) => m.key !== "people");
    server.use(meHandler(me), ...background(), ...summaries(), ...stubs);
    renderApp("/branches");
    const bar = await screen.findByRole("navigation", { name: "Organization" });
    expect(
      within(bar)
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["Departments", "Branches"]);
  });
});
