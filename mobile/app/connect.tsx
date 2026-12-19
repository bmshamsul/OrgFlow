import { Server } from "lucide-react-native";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { problemMessage } from "../src/messages";
import { useSession, useSessionManager } from "../src/SessionContext";
import type { ServerCheck } from "../src/session";
import { serverFromInvite } from "../src/serverUrl";
import { t } from "../src/strings";
import { radius, space, useTheme } from "../src/theme";
import { AuthFrame, Body, Button, Txt, TextField } from "../src/ui";

/** Server connection (DR-06, security-architecture.md 3a.6). An invite link
 * ``orgflow://connect?server=...`` only pre-fills the address; the user always confirms the host. */
export default function Connect() {
  const manager = useSessionManager();
  const theme = useTheme();
  const params = useLocalSearchParams<{ server?: string }>();
  // The build's own server address failed its check: show it with the reason.
  const { connectHint } = useSession();
  const [address, setAddress] = useState(
    () => connectHint?.address ?? serverFromInvite(params.server),
  );
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState(() =>
    connectHint ? problemMessage(connectHint.problem) : "",
  );
  const [candidate, setCandidate] = useState<Extract<ServerCheck, { ok: true }> | null>(null);

  async function check() {
    setChecking(true);
    setError("");
    const result = await manager.checkServer(address);
    setChecking(false);
    if (result.ok) setCandidate(result);
    else setError(problemMessage(result.problem));
  }

  if (candidate) {
    return (
      <AuthFrame title={t("confirmTitle")}>
        <View style={[styles.host, { backgroundColor: theme.surfaceMuted }]}>
          <Server size={20} strokeWidth={1.75} color={theme.primary} />
          <Txt variant="cardTitle" style={styles.hostName} numberOfLines={2}>
            {candidate.host}
          </Txt>
        </View>
        <Body testID="confirm-host" tone="secondary">
          {t("confirmBody", { host: candidate.host })}
        </Body>
        <Button
          label={t("confirm")}
          onPress={() => void manager.useServer(candidate)}
          testID="confirm"
        />
        <Button label={t("changeAddress")} kind="text" onPress={() => setCandidate(null)} />
      </AuthFrame>
    );
  }
  return (
    <AuthFrame title={t("connectTitle")} subtitle={t("connectHelp")}>
      <TextField
        label={t("serverAddress")}
        value={address}
        onChangeText={setAddress}
        autoCapitalize="none"
        keyboardType="url"
        placeholder="https://orgflow.example.org"
        testID="server-address"
        onSubmitEditing={() => void check()}
        error={error}
        errorTestID="error"
      />
      <Button
        label={checking ? t("checking") : t("check")}
        busy={checking}
        onPress={() => void check()}
        testID="check"
      />
    </AuthFrame>
  );
}

const styles = StyleSheet.create({
  host: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.control,
  },
  hostName: { flex: 1 },
});
