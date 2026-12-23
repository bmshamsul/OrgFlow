import type { Permission } from "@orgflow/api-client";
import { Lock } from "lucide-react";
import { useId, useMemo, useState } from "react";

import {
  REACH_LABEL,
  allowedReaches,
  defaultReach,
  reachRank,
  type AccessModel,
  type Reach,
} from "../access";
import { t } from "../strings";
import { Chip, SearchField } from "./ui";

type Props = {
  permissions: Permission[];
  model: AccessModel;
  onChange: (model: AccessModel) => void;
  readOnly: boolean;
  /** True for a right only an Owner may give or widen (a sensitive right, for anyone else). */
  ownerOnly: (permission: Permission) => boolean;
  /** The level as stored: a right it already holds is shown and may be narrowed, never widened. */
  stored: AccessModel | null;
};

type Group = { key: string; label: string; order: number; rights: Permission[] };

function groupsOf(permissions: Permission[]): Group[] {
  const map = new Map<string, Group>();
  for (const p of permissions) {
    const group = map.get(p.module) ?? {
      key: p.module,
      label: p.module_label,
      order: p.order,
      rights: [],
    };
    group.order = Math.min(group.order, p.order);
    group.rights.push(p);
    map.set(p.module, group);
  }
  const groups = [...map.values()].sort((a, b) => a.order - b.order);
  for (const g of groups) g.rights.sort((a, b) => a.order - b.order);
  return groups;
}

/** Every registered right, grouped by module, each with its own reach. */
export function PermissionEditor({
  permissions,
  model,
  onChange,
  readOnly,
  ownerOnly,
  stored,
}: Props) {
  const isLocked = (p: Permission) => ownerOnly(p) && stored?.grants[p.code] === undefined;
  const [search, setSearch] = useState("");
  const groups = useMemo(() => groupsOf(permissions), [permissions]);
  const needle = search.trim().toLowerCase();
  const matches = (p: Permission) =>
    !needle || `${p.label} ${p.description} ${p.module_label}`.toLowerCase().includes(needle);

  const setRight = (permission: Permission, reach: Reach | null) => {
    const grants = { ...model.grants };
    if (reach === null) delete grants[permission.code];
    else grants[permission.code] = reach;
    onChange({ grants });
  };
  // Someone who may not give an owner-only right may still narrow one the level already holds.
  const reachOptions = (p: Permission): Reach[] => {
    const all = allowedReaches(p);
    const was = stored?.grants[p.code];
    if (ownerOnly(p) && was !== undefined) return all.filter((r) => reachRank(r) <= reachRank(was));
    return all;
  };
  const selectAll = (group: Group, reach: Reach) => {
    const grants = { ...model.grants };
    for (const p of group.rights) {
      if (!matches(p) || isLocked(p)) continue;
      const allowed = allowedReaches(p);
      const use =
        allowed.includes(reach) && reachOptions(p).includes(reach)
          ? reach
          : allowed.length === 1
            ? allowed[0]
            : null;
      if (use) grants[p.code] = use;
    }
    onChange({ grants });
  };
  const clearAll = (group: Group) => {
    const grants = { ...model.grants };
    for (const p of group.rights) if (matches(p) && !isLocked(p)) delete grants[p.code];
    onChange({ grants });
  };

  const visible = groups
    .map((g) => ({ ...g, shown: g.rights.filter(matches) }))
    .filter((g) => g.shown.length > 0);

  return (
    <div className="perm-editor">
      <SearchField
        label={t("permSearch")}
        placeholder={t("permSearch")}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {visible.length === 0 ? <p className="perm-note">{t("permNoMatch")}</p> : null}
      {visible.map((group) => (
        <ModuleGroup
          key={group.key}
          group={group}
          shown={group.shown}
          open={Boolean(needle)}
          model={model}
          readOnly={readOnly}
          isLocked={isLocked}
          reachOptions={reachOptions}
          setRight={(p, reach) => setRight(p, reach)}
          onSelectAll={(reach) => selectAll(group, reach)}
          onClear={() => clearAll(group)}
          defaultFor={(p) => defaultReach(p, model)}
        />
      ))}
    </div>
  );
}

function ModuleGroup({
  group,
  shown,
  open,
  model,
  readOnly,
  isLocked,
  reachOptions,
  setRight,
  onSelectAll,
  onClear,
  defaultFor,
}: {
  group: Group;
  shown: Permission[];
  open: boolean;
  model: AccessModel;
  readOnly: boolean;
  isLocked: (p: Permission) => boolean;
  reachOptions: (p: Permission) => Reach[];
  setRight: (p: Permission, reach: Reach | null) => void;
  onSelectAll: (reach: Reach) => void;
  onClear: () => void;
  defaultFor: (p: Permission) => Reach;
}) {
  const bulk = useId();
  const held = group.rights.filter((p) => model.grants[p.code] !== undefined).length;
  return (
    <details className="perm-group" open={open || undefined} data-module={group.key}>
      <summary>
        <span className="perm-group-title">{group.label}</span>
        <span className="perm-count">{t("permCount", { held, total: group.rights.length })}</span>
      </summary>
      {!readOnly ? (
        <div className="perm-bulk">
          <label htmlFor={bulk} className="sr-only">
            {t("permSelectAllLabel", { module: group.label })}
          </label>
          <select
            id={bulk}
            className="filter-select"
            value=""
            onChange={(e) => {
              if (e.target.value) onSelectAll(e.target.value as Reach);
            }}
          >
            <option value="">{t("permSelectAll")}</option>
            {(["own", "reports", "department", "branch", "organization"] as Reach[]).map((r) => (
              <option key={r} value={r}>
                {t("permSelectAllAt", { reach: t(REACH_LABEL[r]) })}
              </option>
            ))}
          </select>
          <button type="button" className="btn btn-ghost" onClick={onClear}>
            {t("permClearAll")}
          </button>
        </div>
      ) : null}
      <ul className="perm-list">
        {shown.map((p) => {
          const reach = model.grants[p.code];
          const locked = isLocked(p);
          const options = reachOptions(p);
          const rowId = `perm-${p.code}`;
          return (
            <li key={p.code} className="perm-row">
              <div className="perm-main">
                <div className="checkbox">
                  <input
                    id={rowId}
                    type="checkbox"
                    checked={reach !== undefined}
                    disabled={readOnly || locked}
                    aria-describedby={`${rowId}-help`}
                    onChange={(e) => {
                      const start = defaultFor(p);
                      setRight(
                        p,
                        e.target.checked
                          ? options.includes(start)
                            ? start
                            : (options[options.length - 1] ?? start)
                          : null,
                      );
                    }}
                  />
                  <label htmlFor={rowId}>{p.label}</label>
                </div>
                <p id={`${rowId}-help`} className="perm-help">
                  {p.description}
                  {p.sensitive ? (
                    <>
                      {" "}
                      <Chip icon={Lock} tone="primary">
                        {t("permSensitive")}
                      </Chip>
                    </>
                  ) : null}
                  {locked ? <span> {t("ownerOnlyGive")}</span> : null}
                </p>
              </div>
              <select
                className="filter-select perm-reach"
                aria-label={t("permReachFor", { right: p.label })}
                value={reach ?? ""}
                disabled={readOnly || reach === undefined || options.length < 2}
                onChange={(e) => setRight(p, e.target.value as Reach)}
              >
                {reach === undefined ? <option value="">{t("permNotGiven")}</option> : null}
                {options.map((r) => (
                  <option key={r} value={r}>
                    {t(REACH_LABEL[r])}
                  </option>
                ))}
              </select>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
