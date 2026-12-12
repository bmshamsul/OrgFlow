import {
  featuresDisable,
  featuresEnable,
  modulesDisable,
  modulesEnable,
  modulesList,
  type Module,
} from "@orgflow/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { call } from "../api";
import { Button, ErrorBanner, Loading, Page } from "../components/ui";
import { ME_KEY } from "../session";
import { t } from "../strings";

/** Module and feature configuration (BR-10, BR-13..BR-18): reasons for blocked changes are shown. */
export function ModulesPage() {
  const queryClient = useQueryClient();
  const modules = useQuery({ queryKey: ["modules"], queryFn: () => call(modulesList()) });
  const [error, setError] = useState<unknown>(null);
  async function toggle(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: ["modules"] });
      await queryClient.invalidateQueries({ queryKey: ME_KEY });
    } catch (caught) {
      setError(caught);
    }
  }
  if (modules.isPending) return <Loading />;
  const groups: [string, Module[]][] = [
    ["optional", []],
    ["core", []],
    ["platform", []],
  ];
  for (const m of modules.data?.results ?? [])
    groups.find(([kind]) => kind === m.kind)?.[1].push(m);
  return (
    <Page title={t("moduleConfig")}>
      <ErrorBanner error={error ?? modules.error} />
      {groups.map(([kind, rows]) => (
        <section key={kind} className="card" aria-label={kind}>
          <h2>{kind}</h2>
          <table>
            <thead>
              <tr>
                <th>{t("name")}</th>
                <th>{t("status")}</th>
                <th>{t("features")}</th>
                <th>{t("actions")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => {
                const blockers = m.enabled ? m.disable_blockers : m.enable_blockers;
                return (
                  <tr key={m.key} data-module={m.key}>
                    <td>
                      <strong>{m.name}</strong> <code>{m.key}</code>
                      <div className="muted">{m.description}</div>
                    </td>
                    <td>
                      {!m.available
                        ? t("notAvailable")
                        : !m.configurable
                          ? t("alwaysOn")
                          : m.enabled
                            ? t("enabled")
                            : t("disabled")}
                    </td>
                    <td>
                      <ul className="tree">
                        {m.features.map((f) => (
                          <li key={f.key}>
                            {f.name}: {f.enabled ? t("enabled") : t("disabled")}{" "}
                            {f.configurable && m.available ? (
                              <Button
                                aria-label={`${f.setting ? t("disable") : t("enable")} ${f.key}`}
                                onClick={() =>
                                  void toggle(() =>
                                    call(
                                      f.setting
                                        ? featuresDisable({ path: { key: f.key } })
                                        : featuresEnable({ path: { key: f.key } }),
                                    ),
                                  )
                                }
                              >
                                {f.setting ? t("disable") : t("enable")}
                              </Button>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td>
                      {m.configurable && m.available ? (
                        <Button
                          kind={m.enabled ? "danger" : "primary"}
                          aria-label={`${m.enabled ? t("disable") : t("enable")} ${m.key}`}
                          disabled={blockers.length > 0}
                          onClick={() =>
                            void toggle(() =>
                              call(
                                m.enabled
                                  ? modulesDisable({ path: { key: m.key } })
                                  : modulesEnable({ path: { key: m.key } }),
                              ),
                            )
                          }
                        >
                          {m.enabled ? t("disable") : t("enable")}
                        </Button>
                      ) : null}
                      {m.configurable && blockers.length ? (
                        <div className="muted">{blockers.join(" ")}</div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ))}
    </Page>
  );
}
