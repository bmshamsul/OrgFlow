import {
  permissionsList,
  usersEffectiveAccess,
  usersList,
  type ScopeSet,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { call } from "../api";
import { permissionTitle } from "../format";
import { t } from "../strings";
import { Combobox } from "./Combobox";
import { ErrorBanner, SectionCard } from "./ui";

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

/** Effective-access preview: the same resolver the server enforces (authorization-model.md 6). */
export function EffectiveAccess({ userId }: { userId?: string }) {
  const [selectedUser, setSelectedUser] = useState(userId ?? "");
  const [permission, setPermission] = useState("");
  const users = useQuery({
    queryKey: ["users-all"],
    queryFn: () => call(usersList({ query: { page_size: 100 } })),
    enabled: !userId,
  });
  const permissions = useQuery({
    queryKey: ["permissions"],
    queryFn: () => call(permissionsList({ query: { page_size: 100 } })),
  });
  const result = useQuery({
    queryKey: ["effective", selectedUser, permission],
    queryFn: () =>
      call(usersEffectiveAccess({ path: { user_id: selectedUser }, query: { permission } })),
    enabled: Boolean(selectedUser && permission),
  });
  return (
    <SectionCard title={t("effectiveAccess")} description={t("effectiveAccessHelp")}>
      <div className="form-row">
        {userId ? null : (
          <Combobox
            label={t("chooseAccount")}
            value={selectedUser}
            onChange={setSelectedUser}
            options={(users.data?.results ?? []).map((u) => ({
              value: u.id,
              label: u.display_name || u.email,
              detail: u.display_name ? u.email : undefined,
              seed: u.id,
            }))}
            placeholder={t("choose")}
          />
        )}
        <Combobox
          label={t("permission")}
          value={permission}
          onChange={setPermission}
          options={(permissions.data?.results ?? []).map((p) => ({
            value: p.code,
            label: permissionTitle(p.description, p.code),
            keywords: p.code,
          }))}
          placeholder={t("choose")}
        />
      </div>
      <ErrorBanner error={result.error} />
      {result.data ? (
        <p role="status" className="access-result">
          {describeScope(result.data.scope)}
        </p>
      ) : null}
    </SectionCard>
  );
}
