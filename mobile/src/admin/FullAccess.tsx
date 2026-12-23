/** "Everything they can do": every right of a person, grouped by area, with the access levels each
 * one comes from. Read only. */
import { usersAccessOverview, type HeldPermission } from "@orgflow/api-client";
import { StyleSheet, View } from "react-native";

import { hasMessage, t } from "../strings";
import { space } from "../theme";
import { Chip, ErrorText, Notice, SectionCard, Skeleton, Txt } from "../ui";
import { call, useLoad } from "./api";

function scopeName(scope: string): string {
  const key = `acxScope${scope}`;
  return hasMessage(key) ? t(key) : scope;
}

function sourceText(source: HeldPermission["sources"][number]): string {
  const base = `${source.role_name} (${scopeName(source.scope).toLowerCase()})`;
  return source.limits.length
    ? `${base}, ${t("acxLimitedTo", { names: source.limits.map((l) => l.name).join(", ") })}`
    : base;
}

export function FullAccess({ userId, version = 0 }: { userId: string; version?: number }) {
  const overview = useLoad(
    () => call(usersAccessOverview({ path: { user_id: userId } })),
    `${userId}|${version}`,
  );
  const groups = new Map<string, { label: string; rows: HeldPermission[] }>();
  for (const row of [...(overview.data?.permissions ?? [])].sort((a, b) => a.order - b.order)) {
    const group = groups.get(row.module) ?? { label: row.module_label, rows: [] };
    group.rows.push(row);
    groups.set(row.module, group);
  }
  return (
    <SectionCard title={t("acxEverything")} testID="full-access">
      <Txt variant="secondary" tone="secondary">
        {t("acxEverythingHelp")}
      </Txt>
      {overview.loading && !overview.data ? <Skeleton height={64} /> : null}
      {overview.failed && !overview.data ? <ErrorText>{t("loadFailed")}</ErrorText> : null}
      {overview.data && groups.size === 0 ? (
        <Txt variant="secondary" tone="muted" testID="full-access-none">
          {t("acxNoRights")}
        </Txt>
      ) : null}
      {[...groups.entries()].map(([key, group]) => (
        <View key={key} style={styles.group} testID={`access-group-${key}`}>
          <Txt variant="cardTitle" accessibilityRole="header">
            {group.label}
          </Txt>
          {group.rows.map((row) => (
            <View key={row.code} style={styles.row} testID={`access-${row.code}`}>
              <View style={styles.head}>
                <Txt variant="body" style={styles.grow}>
                  {row.label}
                </Txt>
                <Chip label={scopeName(row.reach)} />
                {row.sensitive ? <Chip label={t("acxSensitiveTag")} /> : null}
              </View>
              <Txt variant="caption" tone="muted">
                {t("acxFrom", { sources: row.sources.map(sourceText).join("; ") })}
              </Txt>
              {!row.module_enabled ? (
                <Txt variant="caption" tone="muted">
                  {t("acxModuleOff")}
                </Txt>
              ) : null}
            </View>
          ))}
        </View>
      ))}
      {overview.data && overview.data.implicit.length > 0 ? (
        <View style={styles.group}>
          <Txt variant="cardTitle" accessibilityRole="header">
            {t("acxImplicitTitle")}
          </Txt>
          <Notice>{overview.data.implicit.map((i) => i.text).join("\n")}</Notice>
        </View>
      ) : null}
    </SectionCard>
  );
}

const styles = StyleSheet.create({
  group: { gap: space.sm, marginTop: space.md },
  row: { gap: space.xs },
  head: { flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" },
  grow: { flex: 1 },
});
