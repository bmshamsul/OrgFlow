import { authPasswordResetRequest } from "@orgflow/api-client";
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
  const { serverHost, notice, info } = useSession();
  const resetByEmail = Boolean(info?.auth_methods.includes("password_reset_email"));
  const [resetMessage, setResetMessage] = useState("");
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

  async function requestReset() {
    setError("");
    setResetMessage("");
    if (!email) {
      setError(t("enterEmailFirst"));
      return;
    }
    try {
      const result = await authPasswordResetRequest({ body: { email } });
      // 202 whether or not the account exists (no enumeration); a 429 has its own message.
      if (result.response?.status === 429) setError(messageForCode("RATE_LIMITED"));
      else setResetMessage(t("resetSent"));
    } catch {
      setError(t("unreachableNotice"));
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
      {resetByEmail ? (
        <Button
          label={t("forgotPassword")}
          kind="secondary"
          onPress={() => void requestReset()}
          testID="forgot-password"
        />
      ) : null}
      {resetMessage ? <Body testID="reset-sent">{resetMessage}</Body> : null}
      <Button
        label={t("changeServer")}
        kind="secondary"
        onPress={() => void manager.changeServer()}
        testID="change-server"
      />
    </Screen>
  );
}
