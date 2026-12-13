import {
  featuresDisable,
  featuresEnable,
  modulesDisable,
  modulesEnable,
  modulesList,
  type Module,
} from "@orgflow/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Info, Lock } from "lucide-react";
import { useState } from "react";

import { call } from "../api";
import { useToast } from "../components/Toast";
import { Chip, ErrorBanner, Loading, Page, StatusPill, Switch } from "../components/ui";
import { ME_KEY } from "../session";
import { t } from "../strings";

function ModuleCard({
  module: m,
  busy,
  onToggle,
}: {
  module: Module;
  busy: string | null;
  onToggle: (key: string, action: () => Promise<unknown>, message: string) => void;
}) {
  const blockers = m.enabled ? m.disable_blockers : m.enable_blockers;
  const switchable = m.configurable && m.available;
  return (
    <article className="module-card" data-module={m.key} aria-labelledby={`module-${m.key}`}>
      <header className="module-head">
        <div>
          <h3 id={`module-${m.key}`} className="module-name">
            {m.name}
          </h3>
          <code className="code-tag">{m.key}</code>
        </div>
        {!m.available ? (
          <Chip>{t("notAvailable")}</Chip>
        ) : !m.configurable ? (
          <Chip icon={Lock} tone="primary">
            {t("alwaysOn")}
          </Chip>
        ) : (
          <div className="module-switch">
            <StatusPill tone={m.enabled ? "success" : "neutral"}>
              {m.enabled ? t("enabled") : t("disabled")}
            </StatusPill>
            <Switch
              label={m.enabled ? t("enabled") : t("disabled")}
              hideLabel
              aria-label={m.name}
              checked={m.enabled}
              disabled={blockers.length > 0 || busy === m.key}
              onChange={() =>
                onToggle(
                  m.key,
                  () =>
                    call(
                      m.enabled
                        ? modulesDisable({ path: { key: m.key } })
                        : modulesEnable({ path: { key: m.key } }),
                    ),
                  m.enabled ? t("moduleTurnedOff") : t("moduleTurnedOn"),
                )
              }
            />
          </div>
        )}
      </header>
      <p className="module-description">{m.description}</p>
      {switchable && blockers.length ? (
        <p className="module-blocker">
          <Info size={16} aria-hidden="true" />
          <span>{blockers.join(" ")}</span>
        </p>
      ) : null}
      {m.features.length ? (
        <ul className="feature-list" aria-label={t("features")}>
          {m.features.map((f) => (
            <li key={f.key}>
              <span className="feature-name">{f.name}</span>
              {f.configurable && m.available ? (
                <Switch
                  label={f.enabled ? t("enabled") : t("disabled")}
                  hideLabel
                  aria-label={`${m.name}: ${f.name}`}
                  checked={f.setting}
                  disabled={busy === f.key}
                  onChange={() =>
                    onToggle(
                      f.key,
                      () =>
                        call(
                          f.setting
                            ? featuresDisable({ path: { key: f.key } })
                            : featuresEnable({ path: { key: f.key } }),
                        ),
                      f.setting ? t("featureTurnedOff") : t("featureTurnedOn"),
                    )
                  }
                />
              ) : (
                <span className="muted">{f.enabled ? t("enabled") : t("disabled")}</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

/** Module and feature configuration (BR-10, BR-13..BR-18): reasons for blocked changes are shown. */
export function ModulesPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const modules = useQuery({ queryKey: ["modules"], queryFn: () => call(modulesList()) });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  async function toggle(key: string, action: () => Promise<unknown>, message: string) {
    setError(null);
    setBusy(key);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: ["modules"] });
      await queryClient.invalidateQueries({ queryKey: ME_KEY });
      toast(message);
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(null);
    }
  }
  if (modules.isPending) return <Loading />;
  const all = modules.data?.results ?? [];
  const groups: { kind: Module["kind"]; title: string; help: string }[] = [
    { kind: "optional", title: t("modulesOptional"), help: t("modulesOptionalHelp") },
    { kind: "core", title: t("modulesCore"), help: t("modulesCoreHelp") },
    { kind: "platform", title: t("modulesPlatform"), help: t("modulesPlatformHelp") },
  ];
  return (
    <Page title={t("moduleConfig")} description={t("moduleConfigDescription")}>
      <ErrorBanner error={error ?? modules.error} />
      {groups.map(({ kind, title, help }) => {
        const rows = all.filter((m) => m.kind === kind);
        const available = rows.filter((m) => m.available);
        const later = rows.filter((m) => !m.available);
        return (
          <section key={kind} className="module-group" aria-labelledby={`group-${kind}`}>
            <div className="module-group-head">
              <h2 id={`group-${kind}`} className="section-heading">
                {title}
              </h2>
              <p className="muted">{help}</p>
            </div>
            {available.length ? (
              <div className="module-grid">
                {available.map((m) => (
                  <ModuleCard key={m.key} module={m} busy={busy} onToggle={toggle} />
                ))}
              </div>
            ) : null}
            {later.length ? (
              <div className="module-later">
                <p className="module-later-title">{t("notAvailable")}</p>
                <ul className="module-later-list">
                  {later.map((m) => (
                    <li key={m.key} data-module={m.key}>
                      <span className="module-later-name">{m.name}</span>
                      <span className="muted">{m.description}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>
        );
      })}
    </Page>
  );
}
