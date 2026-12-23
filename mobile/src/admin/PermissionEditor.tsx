/** The access-level editor (web components/PermissionEditor.tsx): every right the server lists,
 * grouped by module, each with its own reach. Nothing here lists a permission by hand. */
import type { Permission } from "@orgflow/api-client";
import { ChevronDown, ChevronRight } from "lucide-react-native";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { t } from "../strings";
import { space, useTheme } from "../theme";
import { Button, CheckRow, Picker, PickerField, SearchField, Txt } from "../ui";
import {
  REACH_LABEL,
  REACHES,
  allowedReaches,
  defaultReach,
  reachRank,
  type AccessModel,
  type Reach,
} from "./access";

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

export function PermissionEditor({
  permissions,
  model,
  onChange,
  readOnly,
  ownerOnly,
  stored,
}: Props) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [reachFor, setReachFor] = useState<Permission | null>(null);
  const [bulkFor, setBulkFor] = useState<Group | null>(null);
  const groups = useMemo(() => groupsOf(permissions), [permissions]);
  const needle = search.trim().toLowerCase();
  const matches = (p: Permission) =>
    !needle || `${p.label} ${p.description} ${p.module_label}`.toLowerCase().includes(needle);
  const isLocked = (p: Permission) => ownerOnly(p) && stored?.grants[p.code] === undefined;
  const reachOptions = (p: Permission): Reach[] => {
    const all = allowedReaches(p);
    const was = stored?.grants[p.code];
    if (ownerOnly(p) && was !== undefined) return all.filter((r) => reachRank(r) <= reachRank(was));
    return all;
  };
  const setRight = (p: Permission, reach: Reach | null) => {
    const grants = { ...model.grants };
    if (reach === null) delete grants[p.code];
    else grants[p.code] = reach;
    onChange({ grants });
  };
  const selectAll = (group: Group, reach: Reach) => {
    const grants = { ...model.grants };
    for (const p of group.rights) {
      if (!matches(p) || isLocked(p)) continue;
      const options = reachOptions(p);
      const use = options.includes(reach) ? reach : options.length === 1 ? options[0] : null;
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
    <View style={styles.stack} testID="permission-editor">
      <SearchField
        value={search}
        onChangeText={setSearch}
        placeholder={t("permSearch")}
        testID="perm-search"
      />
      {visible.length === 0 ? (
        <Txt variant="secondary" tone="muted">
          {t("permNoMatch")}
        </Txt>
      ) : null}
      {visible.map((group) => {
        const expanded = Boolean(needle) || Boolean(open[group.key]);
        const held = group.rights.filter((p) => model.grants[p.code] !== undefined).length;
        return (
          <View key={group.key} style={styles.group} testID={`perm-group-${group.key}`}>
            <GroupHeader
              label={group.label}
              count={t("permCount", { held, total: group.rights.length })}
              expanded={expanded}
              onPress={() => setOpen({ ...open, [group.key]: !open[group.key] })}
              testID={`perm-toggle-${group.key}`}
            />
            {expanded ? (
              <View style={styles.stack}>
                {!readOnly ? (
                  <View style={styles.actions}>
                    <Button
                      label={t("permSelectAll")}
                      kind="outlined"
                      fullWidth={false}
                      onPress={() => setBulkFor(group)}
                      testID={`perm-bulk-${group.key}`}
                    />
                    <Button
                      label={t("permClearAll")}
                      kind="text"
                      fullWidth={false}
                      onPress={() => clearAll(group)}
                      testID={`perm-clear-${group.key}`}
                    />
                  </View>
                ) : null}
                {group.shown.map((p) => {
                  const reach = model.grants[p.code];
                  const options = reachOptions(p);
                  const locked = isLocked(p);
                  const help = [
                    p.description,
                    p.sensitive ? t("permSensitive") : "",
                    locked ? t("ownerOnlyGive") : "",
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return (
                    <View key={p.code} style={styles.row} testID={`right-${p.code}`}>
                      <CheckRow
                        label={p.label}
                        help={help}
                        checked={reach !== undefined}
                        disabled={readOnly || locked}
                        onChange={(on) => {
                          if (!on) return setRight(p, null);
                          const start = defaultReach(p, model);
                          setRight(
                            p,
                            options.includes(start)
                              ? start
                              : (options[options.length - 1] ?? start),
                          );
                        }}
                        testID={`check-${p.code}`}
                      />
                      {reach !== undefined ? (
                        <PickerField
                          label={t("permReachFor", { right: p.label })}
                          value={t(REACH_LABEL[reach])}
                          disabled={readOnly || options.length < 2}
                          onPress={() => setReachFor(p)}
                          testID={`reach-${p.code}`}
                        />
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ) : null}
          </View>
        );
      })}
      <Picker
        visible={reachFor !== null}
        title={t("permReachTitle")}
        options={(reachFor ? reachOptions(reachFor) : []).map((r) => ({
          key: r,
          label: t(REACH_LABEL[r]),
        }))}
        selected={reachFor ? (model.grants[reachFor.code] ?? null) : null}
        onClose={() => setReachFor(null)}
        onSelect={(key) => {
          if (reachFor && key) setRight(reachFor, key as Reach);
          setReachFor(null);
        }}
        testID="picker-reach"
      />
      <Picker
        visible={bulkFor !== null}
        title={bulkFor ? t("permSelectAllFor", { module: bulkFor.label }) : ""}
        options={REACHES.map((r) => ({ key: r, label: t(REACH_LABEL[r]) }))}
        selected={null}
        onClose={() => setBulkFor(null)}
        onSelect={(key) => {
          if (bulkFor && key) selectAll(bulkFor, key as Reach);
          setBulkFor(null);
        }}
        testID="picker-bulk"
      />
    </View>
  );
}

function GroupHeader({
  label,
  count,
  expanded,
  onPress,
  testID,
}: {
  label: string;
  count: string;
  expanded: boolean;
  onPress: () => void;
  testID: string;
}) {
  const theme = useTheme();
  const Icon = expanded ? ChevronDown : ChevronRight;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${count}`}
      accessibilityState={{ expanded }}
      onPress={onPress}
      android_ripple={{ color: theme.ripple }}
      testID={testID}
      style={styles.header}
    >
      <Icon size={18} strokeWidth={1.75} color={theme.textMuted} />
      <Txt variant="cardTitle" style={styles.grow}>
        {label}
      </Txt>
      <Txt variant="caption" tone="muted">
        {count}
      </Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.md },
  group: { gap: space.sm },
  header: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.sm },
  grow: { flex: 1 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  row: { gap: space.xs },
});
