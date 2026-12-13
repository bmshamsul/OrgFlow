/**
 * Plain-language model of an access level, and its mapping to the stored grants (permission code +
 * scope). Mirrors web/src/access.ts (no shared package; keep the two in step): one question per
 * area, permission codes stay hidden.
 */
import type { Grant, Permission } from "@orgflow/api-client";

import { t, type MessageKey } from "../strings";

export type Reach = "none" | "own" | "reports" | "department" | "branch" | "organization";
export const REACHES: Reach[] = ["none", "own", "reports", "department", "branch", "organization"];

/** The people-directory rights that follow the "who can they see" choice. */
export const PEOPLE_VIEW = "people.employee.view";
export const PEOPLE_ACTIONS = [
  { code: "people.employee.create", label: "canAddEmployees" },
  { code: "people.employee.update", label: "canEditEmployees" },
  { code: "people.employee.transfer", label: "canTransferEmployees" },
  { code: "people.employee.deactivate", label: "canDeactivateEmployees" },
  // Sensitive: the server lets only holders of accounts.role.grant_sensitive give it.
  { code: "people.employee.view_personal", label: "canSeePersonalContact" },
] as const satisfies readonly { code: string; label: MessageKey }[];

export type Section = {
  key: string;
  title: MessageKey;
  help: MessageKey;
  /** Short name used in the summary sentence. */
  area: string;
  items: { code: string; label: MessageKey }[];
};

export const SECTIONS: Section[] = [
  {
    key: "organization",
    title: "sectionOrganization",
    help: "sectionOrganizationHelp",
    area: "the organization",
    items: [
      { code: "organization.profile.view", label: "canViewProfile" },
      { code: "organization.profile.update", label: "canEditProfile" },
      { code: "organization.settings.manage", label: "canManageSettings" },
      { code: "organization.department.manage", label: "canManageDepartments" },
      { code: "organization.branch.manage", label: "canManageBranches" },
    ],
  },
  {
    key: "accounts",
    title: "sectionAccounts",
    help: "sectionAccountsHelp",
    area: "user accounts",
    items: [
      { code: "accounts.user.view", label: "canViewUsers" },
      { code: "accounts.user.create", label: "canCreateUsers" },
      { code: "accounts.user.update", label: "canEditUsers" },
      { code: "accounts.user.activate", label: "canActivateUsers" },
      { code: "accounts.user.reset_password", label: "canResetPasswords" },
      { code: "accounts.user.link_employee", label: "canLinkEmployees" },
      { code: "accounts.session.revoke", label: "canEndSessions" },
      { code: "accounts.user.assign_role", label: "canAssignAccess" },
    ],
  },
  {
    key: "access",
    title: "sectionAccessLevels",
    help: "sectionAccessLevelsHelp",
    area: "access levels",
    items: [
      { code: "accounts.role.view", label: "canViewAccessLevels" },
      { code: "accounts.role.manage", label: "canEditAccessLevels" },
    ],
  },
  {
    key: "modules",
    title: "sectionModules",
    help: "sectionModulesHelp",
    area: "modules",
    items: [{ code: "modules.config.manage", label: "canConfigureModules" }],
  },
  {
    key: "records",
    title: "sectionRecords",
    help: "sectionRecordsHelp",
    area: "records",
    items: [
      { code: "audit.log.view", label: "canViewAudit" },
      { code: "audit.login_history.view", label: "canViewLogins" },
    ],
  },
];

export type AccessModel = {
  reach: Reach;
  /** Codes of the checked rights (people actions and section items). */
  rights: Set<string>;
  /** Grants this form does not show; they are saved unchanged. */
  kept: Grant[];
};

const FORM_CODES = new Set<string>([
  PEOPLE_VIEW,
  ...PEOPLE_ACTIONS.map((a) => a.code),
  ...SECTIONS.flatMap((s) => s.items.map((i) => i.code)),
]);

export const emptyModel = (): AccessModel => ({ reach: "none", rights: new Set(), kept: [] });

/** What each template starts with. */
export const TEMPLATES: {
  key: string;
  title: MessageKey;
  help: MessageKey;
  reach: Reach;
  rights: string[];
}[] = [
  {
    key: "employee",
    title: "templateEmployee",
    help: "templateEmployeeHelp",
    reach: "own",
    rights: [],
  },
  {
    key: "manager",
    title: "templateManager",
    help: "templateManagerHelp",
    reach: "reports",
    rights: [],
  },
  {
    key: "head",
    title: "templateDepartmentHead",
    help: "templateDepartmentHeadHelp",
    reach: "department",
    rights: [],
  },
  {
    key: "hr",
    title: "templateHr",
    help: "templateHrHelp",
    reach: "organization",
    rights: [
      "people.employee.create",
      "people.employee.update",
      "people.employee.transfer",
      "people.employee.view_personal",
    ],
  },
  { key: "blank", title: "templateBlank", help: "templateBlankHelp", reach: "none", rights: [] },
];

export function modelFromTemplate(key: string): AccessModel {
  const template = TEMPLATES.find((x) => x.key === key);
  return {
    reach: template?.reach ?? "none",
    rights: new Set(template?.rights ?? []),
    kept: [],
  };
}

/** Scope a right is stored with: organization for organization-only rights, "who can see" for people rights. */
function scopeFor(code: string, reach: Reach, permissions: Permission[]): string {
  const info = permissions.find((p) => p.code === code);
  if (info?.organization_only) return "organization";
  if (code === PEOPLE_VIEW || PEOPLE_ACTIONS.some((a) => a.code === code)) return reach;
  return "organization";
}

export function toGrants(model: AccessModel, permissions: Permission[]): Grant[] {
  const grants: Grant[] = [];
  if (model.reach !== "none")
    grants.push({
      permission: PEOPLE_VIEW,
      scope: scopeFor(PEOPLE_VIEW, model.reach, permissions),
    });
  for (const { code } of PEOPLE_ACTIONS)
    if (model.reach !== "none" && model.rights.has(code))
      grants.push({ permission: code, scope: scopeFor(code, model.reach, permissions) });
  for (const section of SECTIONS)
    for (const { code } of section.items)
      if (model.rights.has(code))
        grants.push({ permission: code, scope: scopeFor(code, model.reach, permissions) });
  return [...grants, ...model.kept];
}

export function fromGrants(grants: Grant[]): { model: AccessModel; aligned: boolean } {
  const view = grants.find((g) => g.permission === PEOPLE_VIEW)?.scope as Reach | undefined;
  const reach: Reach = view && REACHES.includes(view) ? view : "none";
  const rights = new Set<string>();
  let aligned = false;
  for (const g of grants) {
    if (!FORM_CODES.has(g.permission) || g.permission === PEOPLE_VIEW) continue;
    rights.add(g.permission);
    const people = PEOPLE_ACTIONS.some((a) => a.code === g.permission);
    // An action stored for a narrower group than "who can they see" is shown as following it.
    if (people && g.scope !== reach && g.scope !== "organization") aligned = true;
    // People actions without any directory view cannot be expressed in the form.
    if (people && reach === "none") aligned = true;
  }
  return {
    model: { reach, rights, kept: grants.filter((g) => !FORM_CODES.has(g.permission)) },
    aligned,
  };
}

const REACH_PHRASE: Record<Exclude<Reach, "none">, MessageKey> = {
  own: "summaryOwnReach",
  reports: "summaryTeamReach",
  department: "summaryDepartmentReach",
  branch: "summaryBranchReach",
  organization: "summaryEveryoneReach",
};

/** One or two sentences that say what the access level allows. */
export function summarize(model: AccessModel): string {
  const parts: string[] = [];
  if (model.reach === "none") {
    parts.push(`${t("summaryNoPeople")}.`);
  } else {
    let sentence = t("summarySee", { reach: t(REACH_PHRASE[model.reach]) });
    const verbs: string[] = [];
    if (model.rights.has("people.employee.update")) verbs.push("edit");
    if (model.rights.has("people.employee.transfer")) verbs.push("transfer");
    if (model.rights.has("people.employee.deactivate")) verbs.push("deactivate");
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
    if (model.rights.has("people.employee.create")) doing.push(t("summaryAddNew"));
    if (model.rights.has("people.employee.view_personal")) doing.push(t("summarySeePersonal"));
    if (doing.length) sentence += t("summaryAnd") + doing.join(t("summaryAnd"));
    parts.push(`${sentence}.`);
  }
  const areas = SECTIONS.filter((s) => s.items.some((i) => model.rights.has(i.code))).map(
    (s) => s.area,
  );
  parts.push(
    areas.length ? `${t("summaryAlso", { areas: areas.join(", ") })}.` : t("summaryNothingElse"),
  );
  return parts.join(" ");
}
