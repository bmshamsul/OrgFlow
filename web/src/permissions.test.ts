import type { Me } from "@orgflow/api-client";
import { describe, expect, it } from "vitest";

import { canFor } from "./permissions";

const me = (permissions: Record<string, string[]>) =>
  ({ employee: { id: "me" }, permissions }) as unknown as Me;

describe("canFor", () => {
  it("lets an own-scope permission reach only the signed-in person", () => {
    const own = me({ "hr.history.view": ["own"] });
    expect(canFor(own, "hr.history.view", "me")).toBe(true);
    expect(canFor(own, "hr.history.view", "someone-else")).toBe(false);
  });
  it("leaves wider scopes to the server and refuses a permission that is not held", () => {
    expect(canFor(me({ "hr.history.view": ["own", "department"] }), "hr.history.view", "x")).toBe(
      true,
    );
    expect(canFor(me({}), "hr.history.view", "me")).toBe(false);
  });
});
