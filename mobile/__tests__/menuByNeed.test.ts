/** Menus by need: who has the short menu, and what the narrowing leaves. */
import { describe, expect, it } from "@jest/globals";
import type { Me } from "@orgflow/api-client";

import { reachBeyondOwn, reachesOthers } from "../src/admin/permissions";
import { attendanceAccess, leaveAccess } from "../src/features";
import { financeAccess } from "../src/finance/access";
import { hrAccess } from "../src/hr/access";
import { payrollAccess } from "../src/payroll/access";
import { salesAccess } from "../src/sales/access";
import {
  narrowAttendance,
  narrowFinance,
  narrowHr,
  narrowLeave,
  narrowPayroll,
  narrowSales,
  narrowWork,
  notificationKind,
  shortMenu,
} from "../src/menuByNeed";
import { workAccess } from "../src/work/access";
import { meBody } from "../test-support/fakeServer";

const me = (overrides: Record<string, unknown> = {}) => meBody(overrides) as unknown as Me;
const MODULES = [
  { key: "people", features: [] },
  { key: "leave", features: ["leave.applications", "leave.types", "leave.reports"] },
  { key: "attendance", features: ["attendance.checkin", "attendance.reports"] },
  { key: "tasks", features: ["tasks.tasks", "tasks.reports"] },
  { key: "finance", features: ["finance.expenses", "finance.reports", "finance.advances"] },
];
const OWN = ["own"];
const STAFF = {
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
  "finance.expense.create": OWN,
  "finance.expense.view": OWN,
  "finance.report.view": OWN,
};
const EMPLOYEE = { id: "e1", employee_code: "E1", full_name: "Ana", job_title: "Analyst" };

describe("reachBeyondOwn", () => {
  it("is false for nobody and for rights that stop at the own record", () => {
    expect(reachBeyondOwn(null)).toBe(false);
    expect(reachBeyondOwn(me())).toBe(false);
    expect(reachBeyondOwn(me({ permissions: STAFF }))).toBe(false);
    expect(shortMenu(me({ permissions: STAFF }))).toBe(true);
  });

  it("is true for people view beyond own, structure or settings management or a management right", () => {
    expect(reachBeyondOwn(me({ permissions: { "people.employee.view": ["reports"] } }))).toBe(true);
    for (const code of [
      "organization.department.manage",
      "organization.branch.manage",
      "organization.settings.manage",
      "audit.log.view",
      "accounts.role.manage",
    ]) {
      expect(reachBeyondOwn(me({ permissions: { ...STAFF, [code]: ["organization"] } }))).toBe(
        true,
      );
    }
  });

  it("is true for the Owner and Administrator levels", () => {
    const level = (system_key: string) =>
      me({ permissions: STAFF, roles: [{ id: "r", name: system_key, system_key }] });
    expect(reachBeyondOwn(level("owner"))).toBe(true);
    expect(reachBeyondOwn(level("administrator"))).toBe(true);
    expect(reachBeyondOwn(level("custom"))).toBe(false);
  });
});

describe("the short menu", () => {
  const staff = me({ modules: MODULES, permissions: STAFF, employee: EMPLOYEE });
  const manager = me({
    modules: MODULES,
    permissions: { ...STAFF, "people.employee.view": ["reports"] },
    employee: EMPLOYEE,
  });

  it("keeps the person's own pages and drops team, report and settings entries", () => {
    const leave = narrowLeave(leaveAccess(staff), staff);
    expect(leave.mine).toBe(true);
    expect([leave.team, leave.report, leave.manageTypes]).toEqual([false, false, false]);
    expect(leave.any).toBe(true);
    const attendance = narrowAttendance(attendanceAccess(staff), staff);
    expect(attendance.mine).toBe(true);
    expect([attendance.team, attendance.report, attendance.settings]).toEqual([
      false,
      false,
      false,
    ]);
    const work = narrowWork(workAccess(staff), staff);
    expect(work.tasksMine).toBe(true);
    expect([work.tasksTeam, work.tasksReport]).toEqual([false, false]);
    const finance = narrowFinance(financeAccess(staff), staff);
    expect(finance.myClaims).toBe(true);
    expect([finance.teamClaims, finance.reports]).toEqual([false, false]);
  });

  it("changes nothing for a person who reaches beyond their own record", () => {
    expect(shortMenu(manager)).toBe(false);
    expect(narrowLeave(leaveAccess(manager), manager)).toEqual(leaveAccess(manager));
    expect(leaveAccess(manager).team).toBe(true);
    expect(attendanceAccess(manager).team).toBe(true);
  });
});

describe("an officer with no people view", () => {
  const ORG = ["organization"];
  const officer = me({
    modules: [
      ...MODULES.filter((m) => m.key !== "finance"),
      {
        key: "finance",
        features: [
          "finance.expenses",
          "finance.reports",
          "finance.advances",
          "finance.reimbursements",
        ],
      },
      { key: "payroll", features: ["payroll.structures", "payroll.runs", "payroll.imports"] },
      { key: "sales", features: ["sales.parties", "sales.reports"] },
      { key: "hr", features: ["hr.profiles", "hr.documents"] },
    ],
    permissions: {
      ...STAFF,
      "payroll.run.process": ORG,
      "finance.reimbursement.manage": ORG,
      "sales.settings.manage": ORG,
      "sales.report.view": ["reports"],
      "hr.field.manage": ORG,
    },
    employee: EMPLOYEE,
  });

  it("keeps the entries their own right opens", () => {
    expect(shortMenu(officer)).toBe(true);
    expect(narrowPayroll(payrollAccess(officer), officer).runs).toBe(true);
    expect(narrowFinance(financeAccess(officer), officer).pay).toBe(true);
    expect(narrowSales(salesAccess(officer), officer).settings).toBe(true);
    expect(narrowSales(salesAccess(officer), officer).reports).toBe(true);
    expect(narrowHr(hrAccess(officer), officer).configure).toBe(true);
    expect(reachesOthers(officer, "sales.report.view")).toBe(true);
  });

  it("still drops what only reaches their own record", () => {
    expect(narrowFinance(financeAccess(officer), officer).reports).toBe(false);
    expect(narrowLeave(leaveAccess(officer), officer).team).toBe(false);
  });
});

describe("notificationKind", () => {
  it("groups the server's kinds", () => {
    expect(notificationKind("approval.requested")).toBe("approval");
    expect(notificationKind("leave.notice")).toBe("leave");
    expect(notificationKind("messaging.message")).toBe("message");
    expect(notificationKind("announcements.published")).toBe("announcement");
    expect(notificationKind("tasks.assigned")).toBe("task");
    expect(notificationKind("payroll.payslip_published")).toBe("payslip");
    expect(notificationKind("calendar.invited")).toBe("other");
  });
});
