import {
  Lock,
  LogOut,
  RefreshCw,
  SearchX,
  ShieldAlert,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { Avatar } from "../components/Avatar";
import { TwoStepSection } from "../components/TwoStep";
import { Button, ButtonLink, Chip, DetailList, Page, SectionCard } from "../components/ui";
import { useSession } from "../session";
import { t } from "../strings";
import { PasswordForm } from "./Auth";

// --- my account ----------------------------------------------------------------------------------

export function Account() {
  const { me, signOutEverywhere } = useSession();
  const name = me?.employee?.full_name || me?.user.display_name || me?.user.email || "";
  return (
    <Page title={t("account")} description={t("accountDescription")}>
      <SectionCard>
        <div className="profile-header">
          <Avatar name={name} seed={me?.user.id} size={56} />
          <div className="profile-heading">
            <h2 className="profile-name">{name}</h2>
            <p className="profile-sub">{me?.user.email}</p>
            <div className="chip-row">
              {me?.roles.map((r) => (
                <Chip key={r.id} icon={Lock} tone="primary">
                  {r.name}
                </Chip>
              ))}
            </div>
          </div>
        </div>
        <DetailList
          rows={[
            { label: t("email"), value: me?.user.email },
            {
              label: t("linkedEmployee"),
              value: me?.employee
                ? `${me.employee.full_name} (${me.employee.employee_code})`
                : null,
            },
            { label: t("jobTitle"), value: me?.employee?.job_title },
            { label: t("roles"), value: me?.roles.map((r) => r.name).join(", ") },
          ]}
        />
      </SectionCard>
      <PasswordForm forced={false} />
      <TwoStepSection />
      <SectionCard title={t("signOutEverywhere")} description={t("signOutEverywhereHelp")}>
        <Button kind="danger" icon={LogOut} onClick={() => void signOutEverywhere()}>
          {t("signOutEverywhere")}
        </Button>
      </SectionCard>
    </Page>
  );
}

// --- status pages --------------------------------------------------------------------------------

function StatusBlock({
  icon: Icon,
  tone,
  title,
  body,
  action,
}: {
  icon: LucideIcon;
  tone: "primary" | "warning";
  title: string;
  body: string;
  action: ReactNode;
}) {
  return (
    <div className="status-block">
      <span className={`icon-circle icon-circle-large icon-circle-${tone}`}>
        <Icon size={28} aria-hidden="true" />
      </span>
      <h1 id="page-title">{title}</h1>
      <p>{body}</p>
      {action}
    </div>
  );
}

export function Forbidden() {
  return (
    <section className="status-page" aria-labelledby="page-title">
      <StatusBlock
        icon={ShieldAlert}
        tone="warning"
        title={t("forbiddenTitle")}
        body={t("forbiddenBody")}
        action={
          <ButtonLink kind="primary" to="/">
            {t("home")}
          </ButtonLink>
        }
      />
    </section>
  );
}

export function NotFound() {
  return (
    <section className="status-page" aria-labelledby="page-title">
      <StatusBlock
        icon={SearchX}
        tone="primary"
        title={t("notFoundTitle")}
        body={t("notFoundBody")}
        action={
          <ButtonLink kind="primary" to="/">
            {t("home")}
          </ButtonLink>
        }
      />
    </section>
  );
}

export function Interrupted({ kind }: { kind: "update_required" | "maintenance" }) {
  const update = kind === "update_required";
  return (
    <main id="main" className="status-screen">
      <StatusBlock
        icon={update ? RefreshCw : Wrench}
        tone={update ? "primary" : "warning"}
        title={t(update ? "updateTitle" : "maintenanceTitle")}
        body={t(update ? "updateBody" : "maintenanceBody")}
        action={
          <Button kind="primary" icon={RefreshCw} onClick={() => window.location.reload()}>
            {t("reload")}
          </Button>
        }
      />
    </main>
  );
}
