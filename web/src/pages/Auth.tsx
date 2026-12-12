import { authLogin, authPasswordChange } from "@orgflow/api-client";
import { useState, type FormEvent } from "react";

import { call } from "../api";
import { Button, ErrorBanner, Field, Notice, fieldError } from "../components/ui";
import { useSession } from "../session";
import { t } from "../strings";

export function Login() {
  const { refresh, notice, clearNotice } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await call(authLogin({ body: { email, password } }));
      clearNotice();
      await refresh();
    } catch (caught) {
      setPassword("");
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main id="main" className="auth">
      <h1>{t("signInTitle")}</h1>
      {notice === "sessionEnded" ? <Notice>{t("sessionEnded")}</Notice> : null}
      <ErrorBanner error={error} />
      <form onSubmit={(e) => void submit(e)} noValidate>
        <Field
          label={t("email")}
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <Field
          label={t("password")}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <Button kind="primary" type="submit" busy={busy} disabled={!email || !password}>
          {busy ? t("signingIn") : t("signIn")}
        </Button>
      </form>
      <p className="muted">{t("forgotPassword")}</p>
    </main>
  );
}

export function PasswordForm({ forced }: { forced: boolean }) {
  const { refresh } = useSession();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [mismatch, setMismatch] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setMismatch(next !== repeat);
    if (next !== repeat) return;
    setBusy(true);
    setError(null);
    try {
      await call(authPasswordChange({ body: { current_password: current, new_password: next } }));
      setDone(true);
      setCurrent("");
      setNext("");
      setRepeat("");
      await refresh();
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="card">
      <h2>{t("changePasswordTitle")}</h2>
      {forced ? <Notice>{t("changePasswordRequired")}</Notice> : null}
      {done ? <Notice>{t("passwordChanged")}</Notice> : null}
      <ErrorBanner error={error} />
      <Field
        label={t("currentPassword")}
        type="password"
        autoComplete="current-password"
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
        error={fieldError(error, "current_password")}
      />
      <Field
        label={t("newPassword")}
        type="password"
        autoComplete="new-password"
        value={next}
        onChange={(e) => setNext(e.target.value)}
        error={fieldError(error, "new_password")}
      />
      <Field
        label={t("repeatPassword")}
        type="password"
        autoComplete="new-password"
        value={repeat}
        onChange={(e) => setRepeat(e.target.value)}
        error={mismatch ? t("passwordMismatch") : undefined}
      />
      <Button kind="primary" type="submit" busy={busy} disabled={!current || !next || !repeat}>
        {busy ? t("saving") : t("save")}
      </Button>
    </form>
  );
}

export function ForcedPasswordChange() {
  const { signOut } = useSession();
  return (
    <main id="main" className="auth">
      <PasswordForm forced />
      <Button onClick={() => void signOut()}>{t("signOut")}</Button>
    </main>
  );
}
