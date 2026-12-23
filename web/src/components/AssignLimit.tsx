import type { Branch, Department, Role } from "@orgflow/api-client";
import { useId, useMemo, useState } from "react";

import { reachesOf } from "../access";
import { t } from "../strings";
import { Checkbox, SearchField } from "./ui";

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
export function initialLimit(role: Role | undefined): Limit {
  const found = reachesOf(role?.grants ?? []);
  return {
    ...noLimit(),
    mode: found.organization && !found.department && !found.branch ? "all" : "default",
  };
}

function Picker({
  label,
  options,
  chosen,
  onChange,
}: {
  label: string;
  options: { id: string; name: string }[];
  chosen: string[];
  onChange: (ids: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const shown = options.filter((o) => o.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <fieldset className="limit-picker">
      <legend className="sr-only">{label}</legend>
      {options.length > 8 ? (
        <SearchField
          label={`${label}: ${t("search")}`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      ) : null}
      <div className="limit-options">
        {shown.map((o) => (
          <Checkbox
            key={o.id}
            label={o.name}
            checked={chosen.includes(o.id)}
            onChange={(e) =>
              onChange(e.target.checked ? [...chosen, o.id] : chosen.filter((id) => id !== o.id))
            }
          />
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Where a person's rights from a level apply. The level's department and branch rights follow the
 * person's own department or branch unless limited here to named offices or departments; rights at
 * the whole-company reach are never narrowed by it.
 */
export function AssignLimit({
  role,
  value,
  onChange,
  branches,
  departments,
}: {
  role: Role;
  value: Limit;
  onChange: (limit: Limit) => void;
  branches: Branch[];
  departments: Department[];
}) {
  const name = useId();
  const found = reachesOf(role.grants);
  const branchOptions = useMemo(
    () => branches.filter((b) => b.is_active).map((b) => ({ id: b.id, name: b.name })),
    [branches],
  );
  const departmentOptions = useMemo(
    () => departments.filter((d) => d.is_active).map((d) => ({ id: d.id, name: d.name })),
    [departments],
  );
  const narrowable = found.department || found.branch;
  const options: { mode: Limit["mode"]; label: string }[] = [];
  if (narrowable) options.push({ mode: "default", label: t("limitDefault") });
  if (found.branch) options.push({ mode: "branches", label: t("limitBranches") });
  if (found.department) options.push({ mode: "departments", label: t("limitDepartments") });
  if (found.organization) options.push({ mode: "all", label: t("limitAll") });
  if (options.length === 0) return null;
  const names = (ids: string[], list: { id: string; name: string }[]) =>
    list.filter((o) => ids.includes(o.id)).map((o) => o.name);
  const line =
    value.mode === "branches" && value.branchIds.length
      ? t("limitLine", {
          level: role.name,
          where: names(value.branchIds, branchOptions).join(", "),
        })
      : value.mode === "departments" && value.departmentIds.length
        ? t("limitLine", {
            level: role.name,
            where: names(value.departmentIds, departmentOptions).join(", "),
          })
        : value.mode === "all"
          ? t("limitLineAll", { level: role.name })
          : t("limitLineDefault", { level: role.name });
  return (
    <fieldset className="assign-limit">
      <legend>{t("limitTo")}</legend>
      <p className="perm-note">
        {t("limitCovers", {
          branch: role.grants.filter((g) => g.scope === "branch").length,
          department: role.grants.filter((g) => g.scope === "department").length,
          organization: role.grants.filter((g) => g.scope === "organization").length,
        })}
      </p>
      <div className="choice-group">
        {options.map((o) => (
          <label key={o.mode} className={`choice${value.mode === o.mode ? " choice-on" : ""}`}>
            <input
              type="radio"
              name={name}
              checked={value.mode === o.mode}
              onChange={() => onChange({ ...value, mode: o.mode })}
            />
            <span className="choice-text">
              <span className="choice-title">{o.label}</span>
            </span>
          </label>
        ))}
      </div>
      {value.mode === "branches" ? (
        <Picker
          label={t("limitBranches")}
          options={branchOptions}
          chosen={value.branchIds}
          onChange={(branchIds) => onChange({ ...value, branchIds })}
        />
      ) : null}
      {value.mode === "departments" ? (
        <>
          <Picker
            label={t("limitDepartments")}
            options={departmentOptions}
            chosen={value.departmentIds}
            onChange={(departmentIds) => onChange({ ...value, departmentIds })}
          />
          <Checkbox
            label={t("includeDescendants")}
            checked={value.descendants}
            onChange={(e) => onChange({ ...value, descendants: e.target.checked })}
          />
        </>
      ) : null}
      {found.organization && narrowable && value.mode !== "all" ? (
        <p className="perm-note">{t("limitOrgStays")}</p>
      ) : null}
      <p role="status" className="summary-text">
        {line}
      </p>
    </fieldset>
  );
}
