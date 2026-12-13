/** "Check what an account can reach": the same resolver the server enforces, for one permission. */
import { permissionsList, usersEffectiveAccess, type ScopeSet } from "@orgflow/api-client";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { t } from "../strings";
import { space } from "../theme";
import { ErrorText, Picker, PickerField, SectionCard, Txt } from "../ui";
import { call, useLoad } from "./api";
import { permissionTitle } from "./auditFormat";

export function describeScope(scope: ScopeSet): string {
  if (scope.all) return t("scopeAll");
  const parts: string[] = [];
  if (scope.own_account) parts.push(t("scopeOwnAccount"));
  if (scope.employee_ids.length)
    parts.push(t("scopeEmployees", { count: scope.employee_ids.length }));
  if (scope.department_ids.length)
    parts.push(t("scopeDepartments", { count: scope.department_ids.length }));
  if (scope.branch_ids.length) parts.push(t("scopeBranches", { count: scope.branch_ids.length }));
  return parts.length ? parts.join(", ") : t("scopeNone");
}

export function EffectiveAccess({ userId }: { userId: string }) {
  const [permission, setPermission] = useState("");
  const [open, setOpen] = useState(false);
  const permissions = useLoad(async () => {
    const result = await call(permissionsList({ query: { page_size: 100 } }));
    return result.ok ? { ok: true as const, data: result.data.results } : result;
  }, "permissions");
  const result = useLoad(
    () => call(usersEffectiveAccess({ path: { user_id: userId }, query: { permission } })),
    `${userId}|${permission}`,
    Boolean(permission),
  );
  const options = (permissions.data ?? []).map((p) => ({
    key: p.code,
    label: permissionTitle(p.description, p.code),
    detail: p.code,
  }));
  const chosen = options.find((o) => o.key === permission);
  return (
    <SectionCard title={t("effectiveAccess")} testID="effective-access">
      <View style={styles.stack}>
        <Txt variant="secondary" tone="secondary">
          {t("effectiveAccessHelp")}
        </Txt>
        <PickerField
          label={t("permission")}
          value={chosen?.label}
          placeholder={t("choose")}
          onPress={() => setOpen(true)}
          testID="effective-permission"
        />
        {permission && !result.loading && result.failed ? (
          <ErrorText>{t("error.UNKNOWN")}</ErrorText>
        ) : null}
        {permission && !result.loading && result.data ? (
          <Txt variant="cardTitle" accessibilityLiveRegion="polite" testID="effective-result">
            {describeScope(result.data.scope)}
          </Txt>
        ) : null}
      </View>
      <Picker
        visible={open}
        title={t("permission")}
        options={options}
        selected={permission || null}
        searchable
        onClose={() => setOpen(false)}
        onSelect={(key) => {
          setPermission(key ?? "");
          setOpen(false);
        }}
        testID="picker-effective"
      />
    </SectionCard>
  );
}

const styles = StyleSheet.create({ stack: { gap: space.md } });
