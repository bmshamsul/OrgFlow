/** Every page route follows the same rules as its menu entry (typed addresses show "not allowed"). */
import { describe, expect, it } from "vitest";
import type { Me } from "@orgflow/api-client";

import fixtures from "../../mobile/test-support/roleFixtures.json";
import { navigation } from "./components/Layout";
import { routeAllowed, routeVerdict } from "./routeAccess";
import { ADMIN } from "./test-utils";

const ROLES = fixtures.roles as Record<
  string,
  { employee: boolean; permissions: Record<string, string[]> }
>;

function meFor(role: { employee: boolean; permissions: Record<string, string[]> }): Me {
  return {
    ...ADMIN,
    employee: role.employee
      ? { id: "e1", employee_code: "E1", full_name: "Asha", job_title: "Engineer" }
      : null,
    roles: [],
    permissions: role.permissions,
    modules: fixtures.modules as Me["modules"],
  } as Me;
}

describe("route access", () => {
  const roleNames = Object.keys(ROLES);

  it.each(roleNames)("%s: a menu entry the menu shows opens, one it hides does not", (name) => {
    const me = meFor(ROLES[name]!);
    const items = navigation(me).flatMap((group) => group.items);
    for (const item of items) {
      // The Organization entry points at its first tab; My HR is also open to linked people.
      if (item.to === "/my-hr" || item.to.startsWith("/departments")) continue;
      const allowed = routeAllowed(me, item.to);
      if (item.visible) expect(allowed, `${name} ${item.to}`).toBe(true);
      // The short menu hides wide entries (team, report, settings) that the page still allows.
      else if (!item.wide) expect(allowed, `${name} ${item.to}`).toBe(false);
    }
  });

  it("shows nothing for a person with no rights and no employee record", () => {
    const me = meFor({ employee: false, permissions: {} });
    for (const path of [
      "/payroll",
      "/payroll/runs/1",
      "/payroll/settlements/1",
      "/finance/budgets",
      "/sales/invoices/new",
      "/settings/hr",
      "/recruitment/candidates/1",
      "/training/admin",
      "/employees/1",
    ]) {
      expect(routeAllowed(me, path), path).toBe(false);
    }
  });

  it("leaves pages open to every signed-in person", () => {
    const me = meFor({ employee: false, permissions: {} });
    for (const path of ["/", "/account", "/notifications", "/no-such-page"]) {
      expect(routeAllowed(me, path), path).toBe(true);
    }
  });

  it("says 'No access' for setup pages and 'not found' for the others", () => {
    const me = meFor({ employee: false, permissions: {} });
    expect(routeVerdict(me, "/roles")).toBe("forbidden");
    expect(routeVerdict(me, "/payroll/runs/1")).toBe("missing");
    expect(routeVerdict(me, "/account")).toBe("ok");
  });
});
