/** Which destinations the navigation bar shows (usability only; the server enforces access). */
import { describe, expect, it } from "@jest/globals";
import type { Me } from "@orgflow/api-client";

import { dateLine, firstNameOf, greetingFor, personDetail } from "../src/format";
import { accessFor, tabsFor } from "../src/navigation";
import { AVATAR_TINTS, initialsOf, tintFor } from "../src/theme";
import { meBody } from "../test-support/fakeServer";

const me = (overrides: Record<string, unknown> = {}) => meBody(overrides) as unknown as Me;
const MODULES = [
  { key: "people", features: [] },
  { key: "organization", features: [] },
];

describe("navigation tabs", () => {
  it("shows only Home and Me without a session", () => {
    expect(tabsFor(null)).toEqual(["index", "profile"]);
  });

  it("hides People without people.employee.view, and when the people module is off", () => {
    // Someone whose rights stop at their own record has the short menu: Home and Me.
    expect(tabsFor(me({ modules: MODULES }))).toEqual(["index", "profile"]);
    const manages = { "organization.department.manage": ["organization"] };
    expect(tabsFor(me({ modules: MODULES, permissions: manages }))).toEqual([
      "index",
      "organization",
      "profile",
    ]);
    const permissions = { "people.employee.view": ["organization"] };
    expect(tabsFor(me({ modules: MODULES, permissions }))).toEqual([
      "index",
      "directory",
      "organization",
      "profile",
    ]);
    const off = [{ key: "organization", features: [] }];
    expect(tabsFor(me({ modules: off, permissions }))).toEqual([
      "index",
      "organization",
      "profile",
    ]);
  });

  it("gives a person whose people view stops at their own record only Home and Me", () => {
    const own = { "people.employee.view": ["own"] };
    expect(tabsFor(me({ modules: MODULES, permissions: own }))).toEqual(["index", "profile"]);
    expect(accessFor(me({ modules: MODULES, permissions: own })).reach).toBe(false);
  });

  it("hides the Organization tab when the organization module is off", () => {
    expect(tabsFor(me({ modules: [{ key: "people", features: [] }] }))).toEqual([
      "index",
      "profile",
    ]);
  });

  it("offers the organization profile only with organization.profile.view", () => {
    expect(accessFor(me({ modules: MODULES })).organizationProfile).toBe(false);
    const permissions = { "organization.profile.view": ["organization"] };
    expect(accessFor(me({ modules: MODULES, permissions })).organizationProfile).toBe(true);
    expect(accessFor(me({ modules: [], permissions })).organizationProfile).toBe(false);
  });
});

describe("display helpers", () => {
  it("uses the employee first name, then the account name, then the email", () => {
    const employee = { id: "e", employee_code: "E1", full_name: "Ana Maria Silva", job_title: "" };
    expect(firstNameOf(me({ employee }))).toBe("Ana");
    expect(firstNameOf(me())).toBe("Ana");
    const bare = meBody();
    bare.user = { ...bare.user, display_name: "" };
    expect(firstNameOf(bare as unknown as Me)).toBe("ana");
    expect(firstNameOf(null)).toBe("");
  });

  it("greets by time of day", () => {
    expect(greetingFor("Ana", new Date(2026, 11, 13, 9))).toBe("Good morning, Ana");
    expect(greetingFor("Ana", new Date(2026, 11, 13, 14))).toBe("Good afternoon, Ana");
    expect(greetingFor("Ana", new Date(2026, 11, 13, 20))).toBe("Good evening, Ana");
    expect(dateLine(new Date(2026, 11, 13))).toBe("Sunday, December 13");
  });

  it("builds initials from the first and last name", () => {
    expect(initialsOf("Ana Maria Silva")).toBe("AS");
    expect(initialsOf("Ana")).toBe("A");
    expect(initialsOf("  ")).toBe("?");
  });

  it("picks a stable avatar tint per id", () => {
    expect(tintFor("abc")).toBe(tintFor("abc"));
    expect(AVATAR_TINTS).toContain(tintFor("another id"));
  });

  it("describes a person as title and department, falling back to the code", () => {
    const base = { job_title: "Lead", department: { name: "Engineering" }, employee_code: "E1" };
    expect(personDetail(base)).toBe("Lead · Engineering");
    expect(personDetail({ ...base, job_title: "", department: null })).toBe("E1");
  });
});
