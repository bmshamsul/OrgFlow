/** Module and feature configuration (web Modules.tsx; BR-10, BR-13..BR-18). A switch turns an
 * optional module or feature on or off; when the server says it cannot (a dependency), the reason
 * is shown and the switch is off limits. The web asks no confirmation for these switches, and
 * neither does this screen. */
import {
  featuresDisable,
  featuresEnable,
  modulesDisable,
  modulesEnable,
  modulesList,
  type Module,
} from "@orgflow/api-client";
import { Blocks, Info, Lock } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { useSessionManager } from "../SessionContext";
import { t } from "../strings";
import { space, useTheme } from "../theme";
import {
  Chip,
  EmptyState,
  ErrorText,
  Screen,
  SectionCard,
  Skeleton,
  Snackbar,
  StatusPill,
  SwitchRow,
  Txt,
} from "../ui";
import { call, errorText, useLoad, type Outcome } from "./api";

type Toggle = (key: string, action: () => Promise<Outcome<unknown>>, message: string) => void;

function ModuleCard({
  module: m,
  busy,
  onToggle,
}: {
  module: Module;
  busy: string | null;
  onToggle: Toggle;
}) {
  const theme = useTheme();
  const blockers = m.enabled ? m.disable_blockers : m.enable_blockers;
  const switchable = m.configurable && m.available;
  return (
    <View
      style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
      testID={`module-${m.key}`}
    >
      <View style={styles.head}>
        <View style={styles.grow}>
          <Txt variant="cardTitle" accessibilityRole="header">
            {m.name}
          </Txt>
          <Txt variant="caption" tone="muted">
            {m.key}
          </Txt>
        </View>
        {!m.available ? (
          <Chip label={t("notAvailable")} />
        ) : !m.configurable ? (
          <Chip icon={Lock} label={t("alwaysOn")} />
        ) : (
          <StatusPill
            label={m.enabled ? t("enabled") : t("disabled")}
            tone={m.enabled ? "success" : "neutral"}
          />
        )}
      </View>
      <Txt variant="secondary" tone="secondary">
        {m.description}
      </Txt>
      {m.available && m.configurable ? (
        <SwitchRow
          label={m.name}
          help={m.enabled ? t("enabled") : t("disabled")}
          value={m.enabled}
          onChange={() =>
            !(blockers.length > 0 || busy === m.key) &&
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
          testID={`module-switch-${m.key}`}
        />
      ) : null}
      {switchable && blockers.length ? (
        <View style={styles.blocker} testID={`module-blocker-${m.key}`}>
          <Info size={16} strokeWidth={1.75} color={theme.textMuted} />
          <Txt variant="secondary" tone="secondary" style={styles.grow}>
            {blockers.join(" ")}
          </Txt>
        </View>
      ) : null}
      {m.features.length ? (
        <View style={styles.features} accessibilityLabel={t("features")}>
          <Txt variant="label" tone="secondary">
            {t("features")}
          </Txt>
          {m.features.map((f) =>
            f.configurable && m.available ? (
              <SwitchRow
                key={f.key}
                label={f.name}
                help={`${m.name}: ${f.enabled ? t("enabled") : t("disabled")}`}
                value={f.setting}
                onChange={() =>
                  busy !== f.key &&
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
                testID={`feature-switch-${f.key}`}
              />
            ) : (
              <View key={f.key} style={styles.head}>
                <Txt variant="body" style={styles.grow}>
                  {f.name}
                </Txt>
                <Txt variant="secondary" tone="muted">
                  {f.enabled ? t("enabled") : t("disabled")}
                </Txt>
              </View>
            ),
          )}
        </View>
      ) : null}
    </View>
  );
}

export function ModulesScreen() {
  const manager = useSessionManager();
  const loaded = useLoad(async () => {
    const result = await call(modulesList());
    return result.ok ? { ok: true as const, data: result.data.results } : result;
  }, "modules");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  const toggle: Toggle = async (key, action, done) => {
    setError("");
    setBusy(key);
    const result = await action();
    setBusy(null);
    if (result.ok) {
      loaded.reload();
      void manager.loadMe();
      setMessage(done);
    } else setError(errorText(result));
  };

  if (loaded.loading && !loaded.data)
    return (
      <Screen testID="modules">
        <Skeleton height={120} />
        <Skeleton height={120} />
      </Screen>
    );
  if (!loaded.data)
    return (
      <Screen centered testID="modules">
        <EmptyState
          icon={Blocks}
          title={t("loadFailed")}
          action={{ label: t("retry"), onPress: loaded.reload }}
        />
      </Screen>
    );
  const all = loaded.data;
  const groups: { kind: Module["kind"]; title: string; help: string }[] = [
    { kind: "optional", title: t("modulesOptional"), help: t("modulesOptionalHelp") },
    { kind: "core", title: t("modulesCore"), help: t("modulesCoreHelp") },
    { kind: "platform", title: t("modulesPlatform"), help: t("modulesPlatformHelp") },
  ];
  return (
    <Screen
      testID="modules"
      overlay={
        <Snackbar message={message} onDismiss={() => setMessage("")} testID="modules-note" />
      }
    >
      <Txt variant="secondary" tone="secondary">
        {t("moduleConfigDescription")}
      </Txt>
      {error ? <ErrorText testID="modules-error">{error}</ErrorText> : null}
      {groups.map(({ kind, title, help }) => {
        const rows = all.filter((m) => m.kind === kind);
        const available = rows.filter((m) => m.available);
        const later = rows.filter((m) => !m.available);
        if (rows.length === 0) return null;
        return (
          <View key={kind} style={styles.group} testID={`modules-${kind}`}>
            <Txt variant="sectionTitle" accessibilityRole="header">
              {title}
            </Txt>
            <Txt variant="secondary" tone="secondary">
              {help}
            </Txt>
            {available.map((m) => (
              <ModuleCard key={m.key} module={m} busy={busy} onToggle={toggle} />
            ))}
            {later.length ? (
              <SectionCard title={t("notAvailable")}>
                {later.map((m) => (
                  <View key={m.key} testID={`module-${m.key}`}>
                    <Txt variant="cardTitle">{m.name}</Txt>
                    <Txt variant="secondary" tone="muted">
                      {m.description}
                    </Txt>
                  </View>
                ))}
              </SectionCard>
            ) : null}
          </View>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  group: { gap: space.md },
  grow: { flex: 1 },
  head: { flexDirection: "row", alignItems: "center", gap: space.sm },
  card: { borderWidth: 1, borderRadius: 8, padding: space.lg, gap: space.md },
  blocker: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  features: { gap: space.sm },
});
