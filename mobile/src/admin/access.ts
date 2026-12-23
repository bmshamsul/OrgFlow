/**
 * Model of an access level for the editor: every right the level holds, each with its own reach.
 * The list of rights, their labels, descriptions and allowed reaches come from the server
 * (GET /permissions), so this file holds no permission list. Mirrors web/src/access.ts (no shared
 * package; keep the two in step) and adds the assignment limit helpers of web AssignLimit.tsx.
 */
import type { Grant, Permission, Role } from "@orgflow/api-client";

import { t, type MessageKey } from "../strings";

export type Reach = "own" | "reports" | "department" | "branch" | "organization";
/** Narrowest first. */
export const REACHES: Reach[] = ["own", "reports", "department", "branch", "organization"];

export const reachRank = (reach: string): number => REACHES.indexOf(reach as Reach);

export const REACH_LABEL: Record<Reach, MessageKey> = {
  own: "reachShortOwn",
  reports: "reachShortReports",
  department: "reachShortDepartment",
  branch: "reachShortBranch",
  organization: "reachShortOrganization",
};

export const PEOPLE_VIEW = "people.employee.view";

export type AccessModel = {
  /** permission code -> the reach it is held at */
  grants: Record<string, Reach>;
};

export const emptyModel = (): AccessModel => ({ grants: {} });

/** The reaches a right may be held at, narrowest first. */
export function allowedReaches(permission: Pick<Permission, "allowed_scopes">): Reach[] {
  return REACHES.filter((reach) => permission.allowed_scopes.includes(reach));
}

export const isReach = (scope: string): scope is Reach => REACHES.includes(scope as Reach);

/** What each template starts with. */
export const TEMPLATES: {
  key: string;
  title: MessageKey;
  help: MessageKey;
  grants: [string, Reach][];
}[] = [
  {
    key: "employee",
    title: "templateEmployee",
    help: "templateEmployeeHelp",
    grants: [[PEOPLE_VIEW, "own"]],
  },
  {
    key: "manager",
    title: "templateManager",
    help: "templateManagerHelp",
    grants: [[PEOPLE_VIEW, "reports"]],
  },
  {
    key: "head",
    title: "templateDepartmentHead",
    help: "templateDepartmentHeadHelp",
    grants: [[PEOPLE_VIEW, "department"]],
  },
  {
    key: "hr",
    title: "templateHr",
    help: "templateHrHelp",
    grants: [
      [PEOPLE_VIEW, "organization"],
      ["people.employee.create", "organization"],
      ["people.employee.update", "organization"],
      ["people.employee.transfer", "organization"],
      ["people.employee.view_personal", "organization"],
    ],
  },
  { key: "blank", title: "templateBlank", help: "templateBlankHelp", grants: [] },
];

export function modelFromTemplate(key: string): AccessModel {
  const template = TEMPLATES.find((x) => x.key === key);
  return { grants: Object.fromEntries(template?.grants ?? []) };
}

/** Every grant of the model, each with its own reach, in a stable order. */
export function toGrants(model: AccessModel): Grant[] {
  return Object.entries(model.grants)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([permission, scope]) => ({ permission, scope }));
}

/**
 * Reads stored grants. A level may hold one right at several reaches; the editor shows the widest
 * (saving it that way gives the same or wider access, never less) and reports how many it merged.
 */
export function fromGrants(grants: Grant[]): { model: AccessModel; merged: number } {
  const model: AccessModel = { grants: {} };
  let merged = 0;
  for (const g of grants) {
    if (!isReach(g.scope)) continue;
    const had = model.grants[g.permission];
    if (had !== undefined) merged += 1;
    if (had === undefined || reachRank(g.scope) > reachRank(had))
      model.grants[g.permission] = g.scope;
  }
  return { model, merged };
}

/** The reach a newly ticked right starts at: the directory reach of the level, else the department. */
export function defaultReach(permission: Permission, model: AccessModel): Reach {
  const allowed = allowedReaches(permission);
  const wanted = model.grants[PEOPLE_VIEW] ?? "department";
  if (allowed.includes(wanted)) return wanted;
  return allowed.includes("organization") ? "organization" : (allowed[0] ?? "organization");
}

const REACH_PHRASE: Record<Reach, MessageKey> = {
  own: "summaryOwnReach",
  reports: "summaryTeamReach",
  department: "summaryDepartmentReach",
  branch: "summaryBranchReach",
  organization: "summaryEveryoneReach",
};

/** One or two sentences that say what the access level allows. */
export function summarize(model: AccessModel, permissions: Permission[] = []): string {
  const parts: string[] = [];
  const view = model.grants[PEOPLE_VIEW];
  const has = (code: string) => model.grants[code] !== undefined;
  if (view === undefined) {
    parts.push(`${t("summaryNoPeople")}.`);
  } else {
    let sentence = t("summarySee", { reach: t(REACH_PHRASE[view]) });
    const verbs: string[] = [];
    if (has("people.employee.update")) verbs.push("edit");
    if (has("people.employee.transfer")) verbs.push("transfer");
    if (has("people.employee.deactivate")) verbs.push("deactivate");
    const doing: string[] = [];
    if (verbs.length)
      doing.push(
        t("summaryThem", {
          verbs:
            verbs.length === 1
              ? (verbs[0] ?? "")
              : `${verbs.slice(0, -1).join(", ")} and ${verbs[verbs.length - 1]}`,
        }),
      );
    if (has("people.employee.create")) doing.push(t("summaryAddNew"));
    if (has("people.employee.view_personal")) doing.push(t("summarySeePersonal"));
    if (doing.length) sentence += t("summaryAnd") + doing.join(t("summaryAnd"));
    parts.push(`${sentence}.`);
  }
  const people = new Set([
    PEOPLE_VIEW,
    "people.employee.update",
    "people.employee.transfer",
    "people.employee.deactivate",
    "people.employee.create",
    "people.employee.view_personal",
  ]);
  const byCode = new Map(permissions.map((p) => [p.code, p]));
  const areas: string[] = [];
  for (const code of Object.keys(model.grants)) {
    if (people.has(code)) continue;
    const area = byCode.get(code)?.module_label ?? code.split(".")[0] ?? code;
    if (!areas.includes(area)) areas.push(area);
  }
  parts.push(
    areas.length ? `${t("summaryAlso", { areas: areas.join(", ") })}.` : t("summaryNothingElse"),
  );
  return parts.join(" ");
}

/** What a level's assignment can be limited to, in one line (see the assign dialog). */
export function reachesOf(grants: { permission: string; scope: string }[]): {
  department: boolean;
  branch: boolean;
  organization: boolean;
} {
  return {
    department: grants.some((g) => g.scope === "department"),
    branch: grants.some((g) => g.scope === "branch"),
    organization: grants.some((g) => g.scope === "organization"),
  };
}

export type Limit = {
  mode: "default" | "branches" | "departments" | "all";
  branchIds: string[];
  departmentIds: string[];
  descendants: boolean;
};

export const noLimit = (): Limit => ({
  mode: "default",
  branchIds: [],
  departmentIds: [],
  descendants: true,
});

/** The access targets to save for a limit (empty: the level applies as it is). */
export function targetsOf(limit: Limit) {
  if (limit.mode === "branches")
    return limit.branchIds.map((id) => ({ kind: "branch" as const, id }));
  if (limit.mode === "departments")
    return limit.departmentIds.map((id) => ({
      kind: "department" as const,
      id,
      include_descendants: limit.descendants,
    }));
  return [];
}

/** Starting mode for a level: whole company when it only holds company-wide rights. */
export function initialLimit(role: Pick<Role, "grants"> | undefined): Limit {
  const found = reachesOf(role?.grants ?? []);
  return {
    ...noLimit(),
    mode: found.organization && !found.department && !found.branch ? "all" : "default",
  };
}

/** The limits a level can be given, in the order they are offered. */
export function limitModes(role: Pick<Role, "grants">): Limit["mode"][] {
  const found = reachesOf(role.grants);
  const modes: Limit["mode"][] = [];
  if (found.department || found.branch) modes.push("default");
  if (found.branch) modes.push("branches");
  if (found.department) modes.push("departments");
  if (found.organization) modes.push("all");
  return modes;
}

/** A level worth asking about: it holds department or branch rights that a limit can narrow. */
export const canLimit = (role: Pick<Role, "grants">): boolean => {
  const found = reachesOf(role.grants);
  return found.department || found.branch;
};

/** One line: "HR Manager for Chittagong Sales Office only". */
export function limitLine(role: Pick<Role, "name">, limit: Limit, names: string[]): string {
  if ((limit.mode === "branches" || limit.mode === "departments") && names.length)
    return t("limitLine", { level: role.name, where: names.join(", ") });
  if (limit.mode === "all") return t("limitLineAll", { level: role.name });
  return t("limitLineDefault", { level: role.name });
}
