import {
  auditEntriesList,
  employeesGet,
  employeesList,
  type AuditEntry,
  type Employee,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import {
  Lock,
  LogOut,
  MapPin,
  Network,
  PlusCircle,
  RefreshCw,
  SearchX,
  ShieldAlert,
  UserPlus,
  UserRoundCheck,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { Link } from "react-router";

import { call } from "../api";
import { Avatar, PersonCell, SystemAvatar } from "../components/Avatar";
import {
  Button,
  ButtonLink,
  Chip,
  DetailList,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  RelativeTime,
  SectionCard,
} from "../components/ui";
import {
  useAccountDirectory,
  useAllEmployees,
  useBranches,
  useDepartments,
  useKnownNames,
} from "../data";
import { auditSentence, firstName, formatDate, formatLongDate } from "../format";
import { can, moduleOn } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { PasswordForm } from "./Auth";

// --- home ----------------------------------------------------------------------------------------

function Facts({ items }: { items: { icon: LucideIcon; value: number; label: string }[] }) {
  return (
    <ul className="facts" aria-label={t("organizationFacts")}>
      {items.map(({ icon: Icon, value, label }) => (
        <li key={label}>
          <Icon size={18} aria-hidden="true" />
          <strong>{value}</strong>
          <span>{label}</span>
        </li>
      ))}
    </ul>
  );
}

function PeopleByDepartment({ employees }: { employees: Employee[] }) {
  const rows = useMemo(() => {
    const counts = new Map<string, { name: string; count: number }>();
    for (const e of employees) {
      const key = e.department?.id ?? "none";
      const entry = counts.get(key) ?? { name: e.department?.name ?? t("noDepartment"), count: 0 };
      entry.count += 1;
      counts.set(key, entry);
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [employees]);
  const max = rows[0]?.count ?? 1;
  return (
    <SectionCard title={t("peopleByDepartment")}>
      {rows.length === 0 ? (
        <p className="muted">{t("noResults")}</p>
      ) : (
        <ul className="bars">
          {rows.slice(0, 8).map((row) => (
            <li key={row.name}>
              <span className="bar-label">{row.name}</span>
              <span className="bar-track" aria-hidden="true">
                <span className="bar-fill" style={{ width: `${(row.count / max) * 100}%` }} />
              </span>
              <span className="bar-value">{row.count}</span>
            </li>
          ))}
        </ul>
      )}
      {rows.length > 8 ? (
        <p className="card-footnote">{t("moreDepartments", { count: rows.length - 8 })}</p>
      ) : null}
    </SectionCard>
  );
}

function RecentlyJoined({ employees }: { employees: Employee[] }) {
  const recent = useMemo(
    () =>
      employees
        .filter((e) => e.joined_on)
        .sort((a, b) => (b.joined_on ?? "").localeCompare(a.joined_on ?? ""))
        .slice(0, 5),
    [employees],
  );
  return (
    <SectionCard title={t("recentlyJoined")}>
      {recent.length === 0 ? (
        <p className="muted">{t("recentlyJoinedEmpty")}</p>
      ) : (
        <ul className="list">
          {recent.map((e) => (
            <li key={e.id}>
              <PersonCell
                name={e.full_name}
                seed={e.id}
                secondary={[e.job_title, e.department?.name].filter(Boolean).join(" · ")}
                link={<Link to={`/employees/${e.id}`}>{e.full_name}</Link>}
              />
              <span className="list-meta">{formatDate(e.joined_on)}</span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

function RecentActivity({ employees }: { employees: Employee[] | undefined }) {
  const { me } = useSession();
  const feed = useQuery({
    queryKey: ["audit-recent"],
    queryFn: () => call(auditEntriesList({ query: { limit: 8 } })),
  });
  const accounts = useAccountDirectory(can(me, "accounts.user.view"));
  const names = useKnownNames(employees);
  const actorName = (entry: AuditEntry) => {
    if (entry.actor_type === "system" || !entry.actor_user_id) return t("system");
    const user = accounts.data?.get(entry.actor_user_id);
    return user ? user.display_name || user.email : t("someUser");
  };
  return (
    <SectionCard
      title={t("recentActivity")}
      actions={
        <ButtonLink kind="ghost" to="/audit">
          {t("viewAll")}
        </ButtonLink>
      }
    >
      <ErrorBanner error={feed.error} />
      {feed.isPending ? (
        <Loading />
      ) : (feed.data?.results.length ?? 0) === 0 ? (
        <p className="muted">{t("noResults")}</p>
      ) : (
        <ul className="activity">
          {feed.data?.results.map((entry) => {
            const actor = actorName(entry);
            const userId = entry.actor_user_id;
            return (
              <li key={entry.id}>
                {userId ? <Avatar name={actor} seed={userId} size={32} /> : <SystemAvatar />}
                <span className="activity-text">{auditSentence(entry, actor, names)}</span>
                <span className="list-meta">
                  <RelativeTime value={entry.at} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}

/** Home for people who cannot browse the directory: their own place in the organization. */
function Myself() {
  const { me } = useSession();
  const own = me?.employee;
  const detail = useQuery({
    queryKey: ["employee", own?.id],
    queryFn: () => call(employeesGet({ path: { employee_id: own?.id ?? "" } })),
    enabled: Boolean(own),
    retry: false,
  });
  const team = useQuery({
    queryKey: ["employees", { manager: own?.id }],
    queryFn: () => call(employeesList({ query: { manager: own?.id, page_size: 12 } })),
    enabled: Boolean(own) && detail.isSuccess,
    retry: false,
  });
  if (!own)
    return (
      <SectionCard>
        <EmptyState
          icon={UserRoundCheck}
          title={t("noLinkedProfile")}
          body={t("noLinkedProfileBody")}
        />
      </SectionCard>
    );
  const e = detail.data;
  return (
    <div className="grid-2">
      <SectionCard title={t("you")}>
        <PersonCell
          name={own.full_name}
          seed={own.id}
          size={56}
          secondary={[own.job_title, e?.department?.name].filter(Boolean).join(" · ")}
        />
        {e ? (
          <div className="chip-row">
            {e.department ? <Chip icon={Network}>{e.department.name}</Chip> : null}
            {e.branch ? <Chip icon={MapPin}>{e.branch.name}</Chip> : null}
          </div>
        ) : null}
      </SectionCard>
      <SectionCard title={t("reportsTo")}>
        {e?.manager ? (
          <PersonCell
            name={e.manager.full_name}
            seed={e.manager.id}
            secondary={e.manager.employee_code}
          />
        ) : (
          <p className="muted">{t("noManager")}</p>
        )}
      </SectionCard>
      {team.data && team.data.results.length > 0 ? (
        <SectionCard title={t("yourTeam")}>
          <ul className="avatar-row">
            {team.data.results.map((m) => (
              <li key={m.id}>
                <PersonCell name={m.full_name} seed={m.id} secondary={m.job_title} />
              </li>
            ))}
          </ul>
        </SectionCard>
      ) : null}
    </div>
  );
}

export function Home() {
  const { me } = useSession();
  const name = me?.employee?.full_name || me?.user.display_name || me?.user.email || "";
  const browse = moduleOn(me, "people") && can(me, "people.employee.view");
  const departments = useDepartments(false, browse);
  const branches = useBranches(false, browse);
  const everyone = useAllEmployees(browse);
  const hasJoinDates = Boolean(everyone.data?.rows.some((e) => e.joined_on));
  const actions: ReactNode[] = [];
  if (can(me, "people.employee.create"))
    actions.push(
      <ButtonLink key="e" kind="primary" icon={UserPlus} to="/employees/new">
        {t("addEmployee")}
      </ButtonLink>,
    );
  if (can(me, "accounts.user.create"))
    actions.push(
      <ButtonLink key="u" icon={PlusCircle} to="/users/new">
        {t("addUser")}
      </ButtonLink>,
    );
  return (
    <Page
      title={t("welcome", { name: firstName(name) })}
      description={formatLongDate(new Date())}
      actions={actions.length ? actions : undefined}
    >
      {browse ? (
        <>
          <Facts
            items={[
              { icon: Users, value: everyone.data?.count ?? 0, label: t("factPeople") },
              { icon: Network, value: departments.data?.length ?? 0, label: t("departments") },
              { icon: MapPin, value: branches.data?.length ?? 0, label: t("branches") },
            ]}
          />
          <div className={hasJoinDates ? "grid-2" : undefined}>
            {everyone.isPending ? (
              <SectionCard title={t("peopleByDepartment")}>
                <Loading />
              </SectionCard>
            ) : (
              <PeopleByDepartment employees={everyone.data?.rows ?? []} />
            )}
            {hasJoinDates ? <RecentlyJoined employees={everyone.data?.rows ?? []} /> : null}
          </div>
          <ErrorBanner error={everyone.error} />
        </>
      ) : (
        <Myself />
      )}
      {can(me, "audit.log.view") ? <RecentActivity employees={everyone.data?.rows} /> : null}
    </Page>
  );
}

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
