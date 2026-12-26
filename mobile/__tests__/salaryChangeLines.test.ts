import { describe, expect, it } from "@jest/globals";
import { changeLines } from "../src/payroll/SalaryChanges";
import type { SalaryChange } from "../src/payroll/model";

const change = (over: Partial<SalaryChange>): SalaryChange => ({
  id: "c1",
  employee: { id: "e1", employee_code: "E1", full_name: "Nadia" },
  status: "pending",
  effective_from: "2026-12-01",
  reason: "Yearly raise",
  requested_by: { id: "u1", name: "Mina" },
  requested_at: "2026-11-20T00:00:00Z",
  decided_by: null,
  decision_note: "",
  current: { structure: { id: "s", name: "Staff" }, basic: "50000.00" },
  proposed: {
    structure: { id: "s", name: "Staff" },
    basic: "55000.00",
    effective_from: "2026-12-01",
    overrides: [],
  },
  can: { approve: false, reject: false, cancel: false },
  ...over,
});

describe("changeLines", () => {
  it("shows the two salaries when the amounts are visible", () => {
    const lines = changeLines(change({}), "BDT").join("\n");
    expect(lines).toContain("55,000.00");
    expect(lines).toContain("50,000.00");
  });

  it("shows the status only, with no amounts, when the server hides them", () => {
    const lines = changeLines(
      change({
        amounts_visible: false,
        current: {},
        proposed: { structure: null, basic: "", effective_from: "2026-12-01", overrides: [] },
      }),
      "BDT",
    ).join("\n");
    expect(lines).toContain("Not shown to you");
    expect(lines).not.toMatch(/BDT|NaN|Now:/);
  });
});
