/** Pure helpers of the administration screens: strings, access model, audit sentences. */
import { describe, expect, it } from "@jest/globals";
import type { AuditEntry } from "@orgflow/api-client";

import {
  canLimit,
  fromGrants,
  initialLimit,
  limitModes,
  modelFromTemplate,
  noLimit,
  summarize,
  targetsOf,
  toGrants,
} from "../src/admin/access";
import {
  auditSentence,
  dayLabel,
  fieldChanges,
  formatDateTime,
  formatTime,
  humanize,
  setDisplayZone,
} from "../src/admin/auditFormat";
import { timezoneChoices } from "../src/admin/refOptions";
import { baseEn } from "../src/strings";
import { accessEn } from "../src/strings.access";
import { adminEn } from "../src/strings.admin";
import { attendanceEn } from "../src/strings.attendance";
import { commEn } from "../src/strings.comm";
import { jobsEn } from "../src/strings.jobs";
import { financeEn } from "../src/strings.finance";
import { offboardingEn } from "../src/strings.offboarding";
import { hrEn } from "../src/strings.hr";
import { leaveEn } from "../src/strings.leave";
import { manageEn } from "../src/strings.manage";
import { payfileEn } from "../src/strings.payfile";
import { payrollEn } from "../src/strings.payroll";
import { pushEn } from "../src/strings.push";
import { reportsEn } from "../src/strings.reports";
import { salesEn } from "../src/strings.sales";
import { viewerEn } from "../src/strings.viewer";
import { workEn } from "../src/strings.work";
import { recruitEn } from "../src/strings.recruit";

describe("strings", () => {
  it("never repeat a key across the dictionaries", () => {
    const seen = new Map<string, string>();
    const dictionaries = {
      "strings.ts": baseEn,
      "strings.access.ts": accessEn,
      "strings.admin.ts": adminEn,
      "strings.manage.ts": manageEn,
      "strings.leave.ts": leaveEn,
      "strings.hr.ts": hrEn,
      "strings.attendance.ts": attendanceEn,
      "strings.jobs.ts": jobsEn,
      "strings.push.ts": pushEn,
      "strings.payroll.ts": payrollEn,
      "strings.payfile.ts": payfileEn,
      "strings.work.ts": workEn,
      "strings.recruit.ts": recruitEn,
      "strings.finance.ts": financeEn,
      "strings.offboarding.ts": offboardingEn,
      "strings.sales.ts": salesEn,
      "strings.comm.ts": commEn,
      "strings.reports.ts": reportsEn,
      "strings.viewer.ts": viewerEn,
    };
    for (const [file, dictionary] of Object.entries(dictionaries))
      for (const key of Object.keys(dictionary)) {
        expect({ key, file: seen.get(key) ?? file }).toEqual({ key, file });
        seen.set(key, file);
      }
    expect(seen.size).toBeGreaterThan(600);
  });
});

describe("access model", () => {
  it("turns the HR template into grants and back, each right with its own reach", () => {
    const model = modelFromTemplate("hr");
    const grants = toGrants(model);
    expect(grants).toContainEqual({ permission: "people.employee.view", scope: "organization" });
    expect(grants).toContainEqual({
      permission: "people.employee.view_personal",
      scope: "organization",
    });
    const back = fromGrants(grants);
    expect(back.merged).toBe(0);
    expect(back.model).toEqual(model);
    expect(summarize(back.model)).toMatch(/see their personal email and phone/);
  });

  it("round-trips leave at department and payroll at own", () => {
    const grants = [
      { permission: "leave.application.view", scope: "department" },
      { permission: "payroll.payslip.view", scope: "own" },
    ];
    expect(toGrants(fromGrants(grants).model)).toEqual(grants);
  });

  it("shows a right stored at several reaches at the widest and counts it", () => {
    const { model, merged } = fromGrants([
      { permission: "leave.application.view", scope: "own" },
      { permission: "leave.application.view", scope: "branch" },
    ]);
    expect(model.grants["leave.application.view"]).toBe("branch");
    expect(merged).toBe(1);
  });

  it("offers a limit only for levels with office or department rights", () => {
    const level = (...scopes: string[]) => ({
      grants: scopes.map((scope) => ({ permission: "x.y.z", scope })),
    });
    expect(canLimit(level("branch"))).toBe(true);
    expect(limitModes(level("branch"))).toEqual(["default", "branches"]);
    expect(limitModes(level("department", "organization"))).toEqual([
      "default",
      "departments",
      "all",
    ]);
    expect(canLimit(level("organization", "own"))).toBe(false);
    expect(initialLimit(level("organization")).mode).toBe("all");
    expect(targetsOf({ ...noLimit(), mode: "branches", branchIds: ["b1"] })).toEqual([
      { kind: "branch", id: "b1" },
    ]);
    expect(targetsOf({ ...noLimit(), mode: "default", branchIds: ["b1"] })).toEqual([]);
  });

  it("describes an access level without any people rights", () => {
    expect(summarize(modelFromTemplate("blank"))).toBe(
      "People with this access level cannot see the people directory. They have no other rights.",
    );
  });
});

describe("audit text", () => {
  const entry = (extra: Partial<AuditEntry> = {}): AuditEntry => ({
    id: "a1",
    at: "2026-12-13T08:30:00Z",
    actor_type: "user",
    actor_user_id: "u2",
    module: "people",
    action: "employee.transfer",
    entity_type: "people.employee",
    entity_id: "e1",
    changes: {},
    context: {},
    severity: "info",
    request_id: null,
    ip: null,
    ...extra,
  });

  it("writes one sentence with the known name of the record", () => {
    expect(auditSentence(entry(), "Omar", new Map([["e1", "Eve Nine"]]))).toBe(
      "Omar transferred employee Eve Nine",
    );
    expect(auditSentence(entry(), "Omar", new Map())).toBe("Omar transferred an employee");
  });

  it("shows names instead of ids in field changes", () => {
    const changes = fieldChanges(
      entry({ changes: { department_id: { old: "d1", new: "d2" } } }),
      new Map([
        ["d1", "Sales"],
        ["d2", "Support"],
      ]),
    );
    expect(changes).toEqual([{ field: "department", before: "Sales", after: "Support" }]);
  });

  it("labels days and codes", () => {
    const now = new Date(2026, 11, 14, 12);
    expect(dayLabel(new Date(2026, 11, 14, 8).toISOString(), now)).toBe("Today");
    expect(dayLabel(new Date(2026, 11, 13, 8).toISOString(), now)).toBe("Yesterday");
    expect(dayLabel(new Date(2026, 11, 1, 8).toISOString(), now)).toBe("Tuesday 1 Dec 2026");
    expect(humanize("password_reset")).toBe("Password reset");
  });
});

describe("time zones", () => {
  it("groups by region and sorts by city", () => {
    const choices = timezoneChoices(["Europe/London", "Asia/Dhaka", "UTC", "Asia/Colombo"]);
    expect(choices.map((c) => `${c.group}/${c.label}`)).toEqual([
      "Asia/Colombo",
      "Asia/Dhaka",
      "Europe/London",
      "Other/UTC",
    ]);
  });
});

describe("audit times follow the organization's zone (L11)", () => {
  const instant = "2026-12-24T22:00:00Z"; // 04:00 on the 25th in Dhaka, 14:00 on the 24th in Los Angeles
  it("shows the time and day in the set zone", () => {
    setDisplayZone("Asia/Dhaka");
    expect(formatTime(instant)).toBe("04:00");
    expect(formatDateTime(instant)).toBe("25 Dec 2026, 04:00");
    expect(dayLabel(instant, new Date("2026-12-25T01:00:00Z"))).toBe("Today");
    setDisplayZone("America/Los_Angeles");
    expect(formatTime(instant)).toBe("14:00");
    expect(formatDateTime(instant)).toBe("24 Dec 2026, 14:00");
    setDisplayZone(undefined);
  });
});
