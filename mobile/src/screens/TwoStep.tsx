import {
  twoStepConfirm,
  twoStepDisable,
  twoStepRecoveryCodes,
  twoStepStart,
  twoStepStatus,
} from "@orgflow/api-client";
import { KeyRound, ShieldCheck, ShieldOff } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { Linking, Share, StyleSheet, View } from "react-native";

import { call, errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { longDay } from "../format";
import { useSessionManager } from "../SessionContext";
import { t } from "../strings";
import { QrCode } from "./QrCode";
import {
  AuthFrame,
  Button,
  ConfirmDialog,
  ErrorText,
  ListRow,
  SectionCard,
  Screen,
  Snackbar,
  TextField,
  Txt,
} from "../ui";

type Failure = Extract<Outcome<unknown>, { ok: false }>;

/** The sentence under a failed call: a wrong code or password is said plainly. */
function sentence(failure: Failure): string {
  const fields = fieldErrors(failure);
  if (fields.code) return t("tsWrongCode");
  if (fields.password) return t("tsWrongPassword");
  return errorText(failure);
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  return (
    <View style={styles.stack} testID="recovery-codes">
      <Txt variant="cardTitle" accessibilityRole="header">
        {t("tsRecoveryTitle")}
      </Txt>
      <Txt variant="secondary" tone="secondary">
        {t("tsRecoveryHelp")}
      </Txt>
      {codes.map((code) => (
        <Txt key={code} variant="body" selectable accessibilityLabel={code}>
          {code}
        </Txt>
      ))}
      <Button
        label={t("tsShareAll")}
        kind="outlined"
        onPress={() => void Share.share({ message: codes.join("\n") }).catch(() => undefined)}
        testID="share-recovery-codes"
      />
      <Button label={t("tsSaved")} onPress={onDone} testID="recovery-saved" />
    </View>
  );
}

/** Key, first code, then the recovery codes. The key is made once when the screen opens. */
export function TwoStepSetup({ onFinished }: { onFinished: () => void }) {
  const [setup, setSetup] = useState<{
    secret: string;
    uri: string;
    qr: { size: number; rows: string[] };
  } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [code, setCode] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      const result = await call(twoStepStart());
      if (result.ok) setSetup(result.data);
      else setFailure(result);
    })();
  }, []);

  async function confirm() {
    setTried(true);
    if (code.replace(/\s/g, "").length !== 6) return;
    setBusy(true);
    setFailure(null);
    const result = await call(twoStepConfirm({ body: { code } }));
    setBusy(false);
    if (result.ok) setCodes(result.data.recovery_codes);
    else setFailure(result);
  }

  if (codes) return <RecoveryCodes codes={codes} onDone={onFinished} />;
  if (!setup) return failure ? <ErrorText>{sentence(failure)}</ErrorText> : null;
  const grouped = setup.secret.replace(/(.{4})/g, "$1 ").trim();
  return (
    <View style={styles.stack}>
      <Txt variant="cardTitle" accessibilityRole="header">
        {t("tsStep1")}
      </Txt>
      <Txt variant="secondary" tone="secondary">
        {t("tsStep1Help")}
      </Txt>
      <View style={styles.qr}>
        <QrCode qr={setup.qr} />
      </View>
      <Txt variant="secondary" tone="secondary">
        {t("tsQrHelp")}
      </Txt>
      <Txt variant="label" tone="secondary">
        {t("tsKeyLabel")}
      </Txt>
      <Txt variant="sectionTitle" selectable testID="two-step-key">
        {grouped}
      </Txt>
      <Button
        label={t("tsOpenApp")}
        kind="outlined"
        onPress={() => void Linking.openURL(setup.uri).catch(() => undefined)}
        testID="open-authenticator"
      />
      <Button
        label={t("tsShareKey")}
        kind="outlined"
        onPress={() => void Share.share({ message: setup.secret }).catch(() => undefined)}
        testID="share-key"
      />
      <Txt variant="cardTitle" accessibilityRole="header">
        {t("tsStep2")}
      </Txt>
      <TextField
        label={t("tsCode")}
        helper={t("tsCodeHint")}
        value={code}
        onChangeText={setCode}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        maxLength={7}
        error={tried && code.replace(/\s/g, "").length !== 6 ? t("enterSixDigitCode") : undefined}
        testID="two-step-code"
      />
      <ErrorText>{failure ? sentence(failure) : ""}</ErrorText>
      <Button
        label={busy ? t("saving") : t("tsTurnOn")}
        busy={busy}
        onPress={() => void confirm()}
        testID="two-step-confirm"
      />
    </View>
  );
}

/** The forced setup when the organization requires two-step for this access level. */
export function ForcedTwoStepSetup() {
  const manager = useSessionManager();
  return (
    <AuthFrame title={t("tsRequiredTitle")} subtitle={t("tsRequiredHelp")}>
      <TwoStepSetup onFinished={() => void manager.loadMe()} />
      <Button label={t("signOut")} kind="text" onPress={() => void manager.logout()} />
    </AuthFrame>
  );
}

type Dialog = "off" | "renew" | null;

/** Status and actions, on the account screen. */
export function TwoStepScreen() {
  const status = useLoad(() => call(twoStepStatus()), "two-step");
  const load = status.reload;
  const [setting, setSetting] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<string[] | null>(null);
  const [message, setMessage] = useState("");
  const manager = useSessionManager();

  function close() {
    setDialog(null);
    setPassword("");
    setCode("");
    setRecovery("");
    setUseRecovery(false);
    setFailure(null);
  }

  async function switchOff() {
    setBusy(true);
    setFailure(null);
    const result = await call(
      twoStepDisable({
        body: useRecovery ? { password, recovery_code: recovery } : { password, code },
      }),
    );
    setBusy(false);
    if (!result.ok) return setFailure(result);
    close();
    setMessage(t("tsSwitchedOff"));
    load();
  }

  async function renew() {
    setBusy(true);
    setFailure(null);
    const result = await call(twoStepRecoveryCodes({ body: { password, code } }));
    setBusy(false);
    if (!result.ok) return setFailure(result);
    close();
    setFresh(result.data.recovery_codes);
    setMessage(t("tsRenewed"));
    load();
  }

  const fields = (allowRecovery: boolean) => (
    <View style={styles.stack}>
      <TextField
        label={t("tsPassword")}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="current-password"
        testID="two-step-password"
      />
      {useRecovery && allowRecovery ? (
        <TextField
          label={t("tsRecoveryCode")}
          value={recovery}
          onChangeText={setRecovery}
          autoCapitalize="none"
          testID="two-step-recovery"
        />
      ) : (
        <TextField
          label={t("tsCode")}
          value={code}
          onChangeText={setCode}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          maxLength={7}
          testID="two-step-dialog-code"
        />
      )}
      {allowRecovery ? (
        <Button
          label={useRecovery ? t("tsUseApp") : t("tsUseRecovery")}
          kind="text"
          onPress={() => setUseRecovery(!useRecovery)}
          testID="two-step-toggle-recovery"
        />
      ) : null}
    </View>
  );

  return (
    <Screen
      overlay={
        <Snackbar message={message} onDismiss={() => setMessage("")} testID="two-step-saved" />
      }
    >
      <SectionCard title={t("tsTitle")}>
        <View style={styles.stack}>
          <Txt variant="secondary" tone="secondary">
            {t("tsHelp")}
          </Txt>
          {status.failed ? <ErrorText>{t("loadFailed")}</ErrorText> : null}
          {status.data ? (
            <Txt variant="body" testID="two-step-status">
              {status.data.enabled ? t("tsOn") : t("tsOff")}
              {status.data.enabled && status.data.enabled_at
                ? ` · ${t("tsEnabledSince", { date: longDay(status.data.enabled_at) ?? "" })} · ${t("tsCodesLeft", { count: status.data.recovery_codes_left })}`
                : ""}
            </Txt>
          ) : null}
          {fresh ? <RecoveryCodes codes={fresh} onDone={() => setFresh(null)} /> : null}
          {setting ? (
            <TwoStepSetup
              onFinished={() => {
                setSetting(false);
                load();
                void manager.loadMe();
              }}
            />
          ) : null}
          {status.data && !status.data.enabled && !setting ? (
            <Button
              label={t("tsSetUp")}
              icon={ShieldCheck}
              onPress={() => setSetting(true)}
              testID="two-step-setup"
            />
          ) : null}
        </View>
        {status.data?.enabled && !fresh && !setting ? (
          <View style={styles.rows}>
            <ListRow
              icon={KeyRound}
              title={t("tsNewCodes")}
              onPress={() => setDialog("renew")}
              testID="two-step-renew"
            />
            <ListRow
              icon={ShieldOff}
              title={t("tsTurnOff")}
              onPress={() => setDialog("off")}
              testID="two-step-off"
            />
          </View>
        ) : null}
      </SectionCard>
      <ConfirmDialog
        visible={dialog === "off"}
        title={t("tsTurnOff")}
        body={t("tsTurnOffHelp")}
        confirmLabel={t("tsTurnOff")}
        danger
        busy={busy}
        error={failure ? sentence(failure) : undefined}
        onConfirm={() => void switchOff()}
        onCancel={close}
        testID="two-step-off-dialog"
      >
        {fields(true)}
      </ConfirmDialog>
      <ConfirmDialog
        visible={dialog === "renew"}
        title={t("tsNewCodes")}
        body={t("tsNewCodesHelp")}
        confirmLabel={t("tsConfirm")}
        busy={busy}
        error={failure ? sentence(failure) : undefined}
        onConfirm={() => void renew()}
        onCancel={close}
        testID="two-step-renew-dialog"
      >
        {fields(false)}
      </ConfirmDialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  rows: { marginTop: 8 },
  qr: { alignItems: "flex-start" },
});
