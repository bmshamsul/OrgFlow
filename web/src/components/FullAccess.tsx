import { usersAccessOverview } from "@orgflow/api-client";
import type { HeldPermission } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Lock } from "lucide-react";

import { call } from "../api";
import { hasMessage, t, type MessageKey } from "../strings";
import { Chip, ErrorBanner, Loading, Notice, SectionCard } from "./ui";

function scopeName(scope: string): string {
  const key = `scope.${scope}`;
  return hasMessage(key) ? t(key as MessageKey) : scope;
}

function sourceText(source: HeldPermission["sources"][number]): string {
  const scope = scopeName(source.scope);
  const base = `${source.role_name} (${scope.toLowerCase()})`;
  return source.limits.length
    ? `${base}, ${t("acxLimitedTo", { names: source.limits.map((l) => l.name).join(", ") })}`
    : base;
}

/** "Everything they can do": every right of a person, grouped by area, with the access level each
 * one comes from. Read only; the server lists it from the same grants it enforces. */
export function FullAccess({ userId }: { userId: string }) {
  const overview = useQuery({
    queryKey: ["access-overview", userId],
    queryFn: () => call(usersAccessOverview({ path: { user_id: userId } })),
  });
  const groups = new Map<string, { label: string; rows: HeldPermission[] }>();
  for (const row of [...(overview.data?.permissions ?? [])].sort((a, b) => a.order - b.order)) {
    const group = groups.get(row.module) ?? { label: row.module_label, rows: [] };
    group.rows.push(row);
    groups.set(row.module, group);
  }
  return (
    <SectionCard title={t("acxEverything")} description={t("acxEverythingHelp")}>
      <ErrorBanner error={overview.error} />
      {overview.isPending ? <Loading /> : null}
      {overview.data && groups.size === 0 ? <p className="muted">{t("acxNoRights")}</p> : null}
      {[...groups.entries()].map(([key, group]) => (
        <section key={key} className="access-group" aria-labelledby={`acx-${key}`}>
          <h3 id={`acx-${key}`} className="access-group-title">
            {group.label}
          </h3>
          <ul className="access-list">
            {group.rows.map((row) => (
              <li key={row.code} className="access-row">
                <div>
                  <strong>{row.label}</strong> <Chip tone="primary">{scopeName(row.reach)}</Chip>{" "}
                  {row.sensitive ? (
                    <Chip icon={Lock} tone="warning">
                      {t("acxSensitiveTag")}
                    </Chip>
                  ) : null}
                </div>
                <p className="muted">{row.description}</p>
                <p className="perm-note">
                  {t("acxFrom", { sources: row.sources.map(sourceText).join("; ") })}
                </p>
                {!row.module_enabled ? <p className="perm-note">{t("acxModuleOff")}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {overview.data && overview.data.implicit.length > 0 ? (
        <section className="access-group" aria-labelledby="acx-implicit">
          <h3 id="acx-implicit" className="access-group-title">
            {t("acxImplicitTitle")}
          </h3>
          <Notice>
            <ul className="plain-list">
              {overview.data.implicit.map((item) => (
                <li key={item.key}>{item.text}</li>
              ))}
            </ul>
          </Notice>
        </section>
      ) : null}
    </SectionCard>
  );
}
