import {
  twoStepConfirm,
  twoStepDisable,
  twoStepRecoveryCodes,
  twoStepStart,
  twoStepStatus,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Download, KeyRound, ShieldCheck, ShieldOff } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { call } from "../api";
import { formatDate } from "../format";
import { useSession } from "../session";
import { t } from "../strings";
import { ConfirmDialog } from "./Dialog";
import { QrCode } from "./QrCode";
import { useToast } from "./Toast";
import { Button, ErrorBanner, Loading, SectionCard, TextField, fieldError } from "./ui";

const STATUS_KEY = ["two-step"];

/** A key in groups of four so it is easy to type. */
function grouped(secret: string): string {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

/** The banner shows an error only when no field next to it can show it. */
function generalError(error: unknown, ...fields: string[]): unknown {
  return fields.some((field) => fieldError(error, field)) ? null : error;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast(t("tsCopied"));
    } catch {
      toast(t("tsCopyFailed"), "error");
    }
  }
  return (
    <Button icon={copied ? Check : Copy} onClick={() => void copy()}>
      {label}
    </Button>
  );
}

/** The recovery codes, shown once, with copy and download. */
export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const text = `${t("tsRecoveryTitle")}\n\n${codes.join("\n")}\n`;
  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "orgflow-recovery-codes.txt";
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="callout" role="group" aria-label={t("tsRecoveryTitle")}>
      <p className="callout-title">{t("tsRecoveryTitle")}</p>
      <p className="callout-help">{t("tsRecoveryHelp")}</p>
      <ul className="recovery-codes" aria-label={t("tsRecoveryList")}>
        {codes.map((code) => (
          <li key={code}>
            <code className="secret">{code}</code>
          </li>
        ))}
      </ul>
      <div className="form-actions">
        <CopyButton value={codes.join("\n")} label={t("tsCopyAll")} />
        <Button icon={Download} onClick={download}>
          {t("tsDownload")}
        </Button>
        <Button kind="primary" icon={Check} onClick={onDone}>
          {t("tsSaved")}
        </Button>
      </div>
    </div>
  );
}

/** Start, show the key, check the first code, then show the recovery codes. */
export function TwoStepSetup({ onFinished }: { onFinished: () => void }) {
  const queryClient = useQueryClient();
  const { refresh } = useSession();
  const toast = useToast();
  const [code, setCode] = useState("");
  const [tried, setTried] = useState(false);
  const start = useMutation({ mutationFn: () => call(twoStepStart()) });
  // The key is made once, when the screen opens; a second key would invalidate the first.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    start.mutate();
  }, [start]);
  const confirm = useMutation({
    mutationFn: (value: string) => call(twoStepConfirm({ body: { code: value } })),
    onSuccess: async () => {
      toast(t("tsSwitchedOn"));
      await queryClient.invalidateQueries({ queryKey: STATUS_KEY });
    },
  });

  if (confirm.data) {
    return (
      <RecoveryCodes
        codes={confirm.data.recovery_codes}
        onDone={() => {
          void refresh();
          onFinished();
        }}
      />
    );
  }
  if (!start.data) {
    return (
      <div className="form-stack">
        {start.error ? <ErrorBanner error={start.error} /> : <Loading />}
      </div>
    );
  }
  const setup = start.data;
  function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (code.replace(/\s/g, "").length !== 6) return;
    confirm.mutate(code);
  }
  return (
    <form onSubmit={submit} noValidate className="form-stack">
      <h3 className="subheading">{t("tsStep1")}</h3>
      <p className="muted">{t("tsStep1Help")}</p>
      <div className="qr-box">
        <QrCode qr={setup.qr} />
        <p className="muted">{t("tsQrHelp")}</p>
      </div>
      <div className="callout-secret">
        <span id="ts-key-label" className="callout-label">
          {t("tsKeyLabel")}
        </span>
        <code className="secret" aria-labelledby="ts-key-label" data-testid="two-step-key">
          {grouped(setup.secret)}
        </code>
        <CopyButton value={setup.secret} label={t("tsCopyKey")} />
      </div>
      <div className="callout-secret">
        <span id="ts-uri-label" className="callout-label">
          {t("tsAddressLabel")}
        </span>
        <code className="secret secret-wrap" aria-labelledby="ts-uri-label">
          {setup.uri}
        </code>
        <CopyButton value={setup.uri} label={t("tsCopyAddress")} />
      </div>
      <h3 className="subheading">{t("tsStep2")}</h3>
      <ErrorBanner error={generalError(confirm.error, "code")} />
      <TextField
        label={t("tsCode")}
        hint={t("tsCodeHint")}
        inputMode="numeric"
        autoComplete="one-time-code"
        spellCheck={false}
        maxLength={7}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        error={
          fieldError(confirm.error, "code") ??
          (tried && code.replace(/\s/g, "").length !== 6 ? t("enterSixDigitCode") : undefined)
        }
      />
      <div className="form-actions">
        <Button kind="primary" type="submit" icon={ShieldCheck} busy={confirm.isPending}>
          {t("tsTurnOn")}
        </Button>
      </div>
    </form>
  );
}

type Dialog = "off" | "renew" | null;

/** "Two-step sign-in" on the Account page. */
export function TwoStepSection() {
  const queryClient = useQueryClient();
  const { refresh } = useSession();
  const toast = useToast();
  const status = useQuery({ queryKey: STATUS_KEY, queryFn: () => call(twoStepStatus()) });
  const [setting, setSetting] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [fresh, setFresh] = useState<string[] | null>(null);

  function close() {
    setDialog(null);
    setPassword("");
    setCode("");
    setRecovery("");
    setUseRecovery(false);
  }
  const off = useMutation({
    mutationFn: () =>
      call(
        twoStepDisable({
          body: useRecovery ? { password, recovery_code: recovery } : { password, code },
        }),
      ),
    onSuccess: async () => {
      close();
      toast(t("tsSwitchedOff"));
      await queryClient.invalidateQueries({ queryKey: STATUS_KEY });
      await refresh();
    },
  });
  const renew = useMutation({
    mutationFn: () => call(twoStepRecoveryCodes({ body: { password, code } })),
    onSuccess: async (data) => {
      close();
      setFresh(data.recovery_codes);
      toast(t("tsRenewed"));
      await queryClient.invalidateQueries({ queryKey: STATUS_KEY });
    },
  });

  if (!status.data)
    return (
      <SectionCard title={t("tsTitle")}>
        {status.error ? <ErrorBanner error={status.error} /> : <Loading />}
      </SectionCard>
    );
  const data = status.data;
  const fields = (allowRecovery: boolean, error: unknown) => (
    <div className="form-stack">
      <TextField
        label={t("tsPassword")}
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={fieldError(error, "password")}
      />
      {useRecovery && allowRecovery ? (
        <TextField
          label={t("tsRecoveryCode")}
          autoComplete="off"
          value={recovery}
          onChange={(e) => setRecovery(e.target.value)}
          error={fieldError(error, "code")}
        />
      ) : (
        <TextField
          label={t("tsCode")}
          inputMode="numeric"
          autoComplete="one-time-code"
          spellCheck={false}
          maxLength={7}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          error={fieldError(error, "code")}
        />
      )}
      {allowRecovery ? (
        <Button kind="ghost" onClick={() => setUseRecovery(!useRecovery)}>
          {useRecovery ? t("tsUseApp") : t("tsUseRecovery")}
        </Button>
      ) : null}
    </div>
  );
  return (
    <SectionCard title={t("tsTitle")} description={t("tsHelp")}>
      <p>
        <strong>{data.enabled ? t("tsOn") : t("tsOff")}</strong>
        {data.enabled && data.enabled_at
          ? ` · ${t("tsEnabledSince", { date: formatDate(data.enabled_at) })} · ${t("tsCodesLeft", { count: data.recovery_codes_left })}`
          : null}
      </p>
      {fresh ? <RecoveryCodes codes={fresh} onDone={() => setFresh(null)} /> : null}
      {!data.enabled && !setting ? (
        <div className="form-actions">
          <Button kind="primary" icon={ShieldCheck} onClick={() => setSetting(true)}>
            {t("tsSetUp")}
          </Button>
        </div>
      ) : null}
      {setting ? <TwoStepSetup onFinished={() => setSetting(false)} /> : null}
      {data.enabled && !fresh && !setting ? (
        <div className="form-actions">
          <Button icon={KeyRound} onClick={() => setDialog("renew")}>
            {t("tsNewCodes")}
          </Button>
          <Button kind="danger" icon={ShieldOff} onClick={() => setDialog("off")}>
            {t("tsTurnOff")}
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={dialog === "off"}
        title={t("tsTurnOffTitle")}
        body={t("tsTurnOffHelp")}
        confirmLabel={t("tsTurnOff")}
        danger
        busy={off.isPending}
        onCancel={close}
        onConfirm={() => off.mutate()}
        error={<ErrorBanner error={generalError(off.error, "code", "password")} />}
      >
        {fields(true, off.error)}
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === "renew"}
        title={t("tsNewCodes")}
        body={`${t("tsNewCodesHelp")} ${t("tsRenewHelp")}`}
        confirmLabel={t("tsConfirm")}
        busy={renew.isPending}
        onCancel={close}
        onConfirm={() => renew.mutate()}
        error={<ErrorBanner error={generalError(renew.error, "code", "password")} />}
      >
        {fields(false, renew.error)}
      </ConfirmDialog>
    </SectionCard>
  );
}
