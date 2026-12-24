import { describe, expect, it } from "@jest/globals";

import {
  emailIssue,
  firstInvalidStep,
  phoneIssue,
  reachableStep,
  validateAccess,
  validateBranchLocation,
  validateDepartmentPlacement,
  validateJob,
  validatePersonal,
} from "../src/admin/stepValidation";

const job = { work_email: "", work_phone: "", employee_code: "", job_title: "", joined_on: "" };
const placed = { department: "d1", branch: "b1", manualCode: false };

describe("step rules (the server's rules)", () => {
  it("requires the first name only on the personal step", () => {
    const person = { first_name: "", last_name: "", personal_email: "", personal_phone: "" };
    expect(validatePersonal(person)).toEqual({ first_name: "Enter a first name." });
    expect(validatePersonal({ ...person, first_name: "Rafi" })).toEqual({});
  });

  it("checks email and phone formats", () => {
    expect(emailIssue("nobody")).toBe("Enter a valid email address.");
    expect(emailIssue("a@b.co")).toBeUndefined();
    expect(phoneIssue("01712345678")).toMatch(/country code/);
    expect(phoneIssue("+880 1712 345678")).toBeUndefined();
  });

  it("requires a department and a branch, and a well formed manual code", () => {
    expect(validateJob(job, { department: "", branch: "", manualCode: false })).toEqual({
      branch_id: "Choose a branch.",
      department_id: "Choose a department.",
    });
    expect(validateJob({ ...job, employee_code: "-x" }, { ...placed, manualCode: true })).toEqual({
      employee_code: "Use letters, digits and . _ / - only.",
    });
    expect(validateJob({ ...job, joined_on: "2026-02-30x" }, placed).joined_on).toBeTruthy();
  });

  it("asks for an email and an access level only when access is given", () => {
    expect(validateAccess({ give: false, email: "", roleId: "" })).toEqual({});
    expect(Object.keys(validateAccess({ give: true, email: "", roleId: "" }))).toEqual([
      "access_email",
      "access_role",
    ]);
  });

  it("checks the department parent and the branch phone", () => {
    expect(validateDepartmentPlacement("")).toEqual({ parent_id: "Choose the parent department." });
    expect(validateBranchLocation({ city: "", address: "", phone: "12" }).phone).toBeTruthy();
  });

  it("allows jumping forward only up to the first invalid step", () => {
    expect(firstInvalidStep([true, false, true])).toBe(2);
    expect(reachableStep(3, [true, false, true])).toBe(2);
    expect(reachableStep(3, [true, true, true])).toBe(3);
  });
});
