import { Link } from "react-router";

import { Button, Page } from "../components/ui";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { PasswordForm } from "./Auth";

export function Home() {
  const { me } = useSession();
  const name = me?.employee?.full_name || me?.user.display_name || me?.user.email || "";
  return (
    <Page title={t("welcome", { name })}>
      {me?.organization ? <p>{me.organization.name}</p> : null}
      <section aria-label={t("enabledModules")}>
        <h2>{t("enabledModules")}</h2>
        <ul>
          {me?.modules.map((m) => (
            <li key={m.key}>{m.key}</li>
          ))}
        </ul>
      </section>
      <ul>
        {can(me, "people.employee.view") ? (
          <li>
            <Link to="/employees">{t("employees")}</Link>
          </li>
        ) : null}
        <li>
          <Link to="/departments">{t("departments")}</Link>
        </li>
        <li>
          <Link to="/account">{t("account")}</Link>
        </li>
      </ul>
    </Page>
  );
}

export function Account() {
  const { me, signOutEverywhere } = useSession();
  return (
    <Page title={t("account")}>
      <dl className="card">
        <dt>{t("email")}</dt>
        <dd>{me?.user.email}</dd>
        <dt>{t("linkedEmployee")}</dt>
        <dd>
          {me?.employee ? `${me.employee.full_name} (${me.employee.employee_code})` : t("none")}
        </dd>
        <dt>{t("roles")}</dt>
        <dd>{me?.roles.map((r) => r.name).join(", ") || t("none")}</dd>
      </dl>
      <PasswordForm forced={false} />
      <section className="card" aria-label={t("signOutEverywhere")}>
        <h2>{t("signOutEverywhere")}</h2>
        <p className="muted">{t("signOutEverywhereHelp")}</p>
        <Button kind="danger" onClick={() => void signOutEverywhere()}>
          {t("signOutEverywhere")}
        </Button>
      </section>
    </Page>
  );
}

export function Forbidden() {
  return (
    <Page title={t("forbiddenTitle")}>
      <p>{t("forbiddenBody")}</p>
      <Link to="/">{t("home")}</Link>
    </Page>
  );
}

export function NotFound() {
  return (
    <Page title={t("notFoundTitle")}>
      <p>{t("notFoundBody")}</p>
      <Link to="/">{t("home")}</Link>
    </Page>
  );
}

export function Interrupted({ kind }: { kind: "update_required" | "maintenance" }) {
  const update = kind === "update_required";
  return (
    <main id="main" className="auth">
      <h1>{t(update ? "updateTitle" : "maintenanceTitle")}</h1>
      <p>{t(update ? "updateBody" : "maintenanceBody")}</p>
      <Button kind="primary" onClick={() => window.location.reload()}>
        {t("reload")}
      </Button>
    </main>
  );
}
