import { useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { problemMessage } from "../src/messages";
import { useSessionManager } from "../src/SessionContext";
import type { ServerCheck } from "../src/session";
import { serverFromInvite } from "../src/serverUrl";
import { t } from "../src/strings";
import { Body, Button, ErrorText, Field, Screen, Title } from "../src/ui";

/** Server connection (DR-06, security-architecture.md 3a.6). An invite link
 * ``orgflow://connect?server=...`` only pre-fills the address; the user always confirms the host. */
export default function Connect() {
  const manager = useSessionManager();
  const params = useLocalSearchParams<{ server?: string }>();
  const [address, setAddress] = useState(() => serverFromInvite(params.server));
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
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
      <Screen>
        <Title>{t("confirmTitle")}</Title>
        <Body testID="confirm-host">{t("confirmBody", { host: candidate.host })}</Body>
        <Button
          label={t("confirm")}
          onPress={() => void manager.useServer(candidate)}
          testID="confirm"
        />
        <Button label={t("changeAddress")} kind="secondary" onPress={() => setCandidate(null)} />
      </Screen>
    );
  }
  return (
    <Screen>
      <Title>{t("connectTitle")}</Title>
      <Body>{t("connectHelp")}</Body>
      <Field
        label={t("serverAddress")}
        value={address}
        onChangeText={setAddress}
        autoCapitalize="none"
        keyboardType="url"
        placeholder="https://orgflow.example.org"
        testID="server-address"
        onSubmitEditing={() => void check()}
      />
      <ErrorText>{error}</ErrorText>
      <Button
        label={checking ? t("checking") : t("check")}
        busy={checking}
        onPress={() => void check()}
        testID="check"
      />
    </Screen>
  );
}
