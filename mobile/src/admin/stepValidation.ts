/**
 * Mirror of web/src/stepValidation.ts (keep the two in step; a test compares them).
 * Per-step checks for the multi-step forms (PO decision 2026-12-24 14:43). Each function applies
 * the rules the server applies to the same fields (backend people/services.py and
 * organization/services.py), so "Next" stops where the final save would have failed.
 * They are pure: they return ``{ field: message }`` and an empty object when the step is valid.
 */
import { t } from "../strings";

export type Issues = Record<string, string>;

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE = /^\+[1-9]\d{6,14}$/;
const SEPARATORS = /[\s\-().]/g;
const CODE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

/** Limits of the server (``_LIMITS`` in people/services.py, organization/services.py). */
export const LIMITS = {
  first_name: 100,
  last_name: 100,
  job_title: 150,
  work_email: 254,
  personal_email: 254,
  work_phone: 40,
  personal_phone: 40,
  employee_code: 30,
  department_name: 150,
  department_code: 30,
  department_description: 1000,
  branch_name: 150,
  branch_code: 30,
  branch_address: 1000,
  branch_city: 100,
  branch_phone: 40,
} as const;

function tooLong(value: string, max: number): string | undefined {
  return value.trim().length > max ? t("tooLong", { max }) : undefined;
}

export function emailIssue(value: string, max = 254): string | undefined {
  const v = value.trim();
  if (!v) return undefined;
  if (v.length > max) return t("tooLong", { max });
  return EMAIL.test(v) ? undefined : t("emailInvalid");
}

/** A phone number is empty or "+", a country code and the number (7 to 15 digits in all). */
export function phoneIssue(value: string): string | undefined {
  const v = value.replace(SEPARATORS, "");
  if (!v) return undefined;
  return PHONE.test(v) ? undefined : t("phoneInvalid");
}

export function dateIssue(value: string): string | undefined {
  if (!value) return undefined;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))
    ? undefined
    : t("dateInvalid");
}

function put(issues: Issues, field: string, message: string | undefined) {
  if (message && !(field in issues)) issues[field] = message;
}

export type PersonalDraft = {
  first_name: string;
  last_name: string;
  personal_email: string;
  personal_phone: string;
};

/** Step 1 of add employee. The server requires the first name only. */
export function validatePersonal(d: PersonalDraft): Issues {
  const issues: Issues = {};
  if (!d.first_name.trim()) issues.first_name = t("firstNameRequired");
  else put(issues, "first_name", tooLong(d.first_name, LIMITS.first_name));
  put(issues, "last_name", tooLong(d.last_name, LIMITS.last_name));
  put(issues, "personal_email", emailIssue(d.personal_email, LIMITS.personal_email));
  put(issues, "personal_phone", phoneIssue(d.personal_phone));
  return issues;
}

export type JobDraft = {
  work_email: string;
  work_phone: string;
  employee_code: string;
  job_title: string;
  joined_on: string;
};

/** Step 2 of add employee: department and branch are required, the rest must be well formed. */
export function validateJob(
  d: JobDraft,
  placement: { department: string; branch: string; manualCode: boolean },
): Issues {
  const issues: Issues = {};
  put(issues, "work_email", emailIssue(d.work_email, LIMITS.work_email));
  put(issues, "work_phone", phoneIssue(d.work_phone));
  if (placement.manualCode) {
    const code = d.employee_code.trim();
    if (!code) issues.employee_code = t("codeRequired");
    else if (code.length > LIMITS.employee_code)
      issues.employee_code = t("tooLong", { max: LIMITS.employee_code });
    else if (!CODE.test(code)) issues.employee_code = t("codeInvalid");
  }
  put(issues, "job_title", tooLong(d.job_title, LIMITS.job_title));
  put(issues, "joined_on", dateIssue(d.joined_on));
  if (!placement.branch) issues.branch_id = t("branchRequired");
  if (!placement.department) issues.department_id = t("departmentRequired");
  return issues;
}

/** The access step: when access is given, an email and an access level are needed. */
export function validateAccess(a: { give: boolean; email: string; roleId: string }): Issues {
  const issues: Issues = {};
  if (!a.give) return issues;
  if (!a.email.trim()) issues.access_email = t("emailRequired");
  else put(issues, "access_email", emailIssue(a.email));
  if (!a.roleId) issues.access_role = t("accessLevelRequired");
  return issues;
}

/** Department, step by step: basics (name), placement (parent). */
export function validateDepartmentBasics(d: {
  name: string;
  code: string;
  description: string;
}): Issues {
  const issues: Issues = {};
  if (!d.name.trim()) issues.name = t("departmentNameRequired");
  else put(issues, "name", tooLong(d.name, LIMITS.department_name));
  put(issues, "code", tooLong(d.code, LIMITS.department_code));
  put(issues, "description", tooLong(d.description, LIMITS.department_description));
  return issues;
}

export function validateDepartmentPlacement(parent: string): Issues {
  return parent ? {} : { parent_id: t("parentRequired") };
}

/** Branch, step by step: basics (name, code), location (optional, but well formed). */
export function validateBranchBasics(d: { name: string; code: string }): Issues {
  const issues: Issues = {};
  if (!d.name.trim()) issues.name = t("branchNameRequired");
  else put(issues, "name", tooLong(d.name, LIMITS.branch_name));
  put(issues, "code", tooLong(d.code, LIMITS.branch_code));
  return issues;
}

export function validateBranchLocation(d: {
  city: string;
  address: string;
  phone: string;
}): Issues {
  const issues: Issues = {};
  put(issues, "city", tooLong(d.city, LIMITS.branch_city));
  put(issues, "address", tooLong(d.address, LIMITS.branch_address));
  put(issues, "phone", phoneIssue(d.phone));
  return issues;
}

/** The first step (1-based) that has problems, or 0 when every step is valid. */
export function firstInvalidStep(valid: boolean[]): number {
  const index = valid.findIndex((ok) => !ok);
  return index < 0 ? 0 : index + 1;
}

/** Where a request to open ``target`` may land: steps up to the first invalid one. */
export function reachableStep(target: number, valid: boolean[]): number {
  const bad = firstInvalidStep(valid);
  return bad === 0 ? target : Math.min(target, bad);
}
