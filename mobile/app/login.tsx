import { useState } from "react";

import { messageForCode } from "../src/messages";
import { useSession, useSessionManager } from "../src/SessionContext";
import { t } from "../src/strings";
import { Body, Button, ErrorText, Field, Screen, Title } from "../src/ui";

const NOTICES = {
  revoked: "revokedNotice",
  expired: "expiredNotice",
  unreachable: "unreachableNotice",
} as const;

export default function Login() {
  const manager = useSessionManager();
  const { serverHost, notice } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    setBusy(true);
    setError("");
    const result = await manager.login(email, password);
    setBusy(false);
    if (!result.ok) {
      setPassword("");
      setError(messageForCode(result.code, result.retryAfter));
    }
  }

  return (
    <Screen>
      <Title>{t("signInTo", { host: serverHost ?? "" })}</Title>
      {notice ? <Body testID="notice">{t(NOTICES[notice])}</Body> : null}
      {notice === "unreachable" ? (
        <Button label={t("retry")} kind="secondary" onPress={() => void manager.start()} />
      ) : null}
      <Field
        label={t("email")}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        keyboardType="email-address"
        autoComplete="email"
        testID="email"
      />
      <Field
        label={t("password")}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="current-password"
        testID="password"
        onSubmitEditing={() => void submit()}
      />
      <ErrorText>{error}</ErrorText>
      <Button
        label={busy ? t("signingIn") : t("signIn")}
        busy={busy}
        disabled={!email || !password}
        onPress={() => void submit()}
        testID="sign-in"
      />
      <Button
        label={t("changeServer")}
        kind="secondary"
        onPress={() => void manager.changeServer()}
        testID="change-server"
      />
    </Screen>
  );
}
