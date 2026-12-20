import {
  auditEntriesList,
  employeesGet,
  employeesList,
  employeesSummary,
  type AuditEntry,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { MapPin, Network, Share2, UserPlus, UserRoundCheck, PlusCircle } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";

import { call } from "../api";
import { Avatar, PersonCell, SystemAvatar } from "../components/Avatar";
import { HrHomeCards } from "../components/HrHome";
import { AttendanceHomeCards } from "../components/AttendanceHome";
import { LeaveHomeCards } from "../components/LeaveHome";
import { FinanceHomeCards } from "../components/FinanceHome";
import { SalesHomeCards } from "../components/SalesHome";
import { WorkHomeCards } from "../components/WorkHome";
import { CommHomeCards } from "../components/CommHome";
import { BarChart, Columns, Donut, StatTile, topSlices } from "../components/charts";
import {
  ButtonLink,
  Chip,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  RelativeTime,
  SectionCard,
} from "../components/ui";
import { useAccountDirectory, useKnownNames } from "../data";
import { auditSentence, firstName, formatLongDate } from "../format";
import { can, moduleOn, reachBeyondOwn } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";

const monthName = (key: string, style: "short" | "long") => {
  const [year, month] = key.split("-").map(Number);
  const date = new Date(year ?? 1970, (month ?? 1) - 1, 1);
  return new Intl.DateTimeFormat(
    "en",
    style === "short" ? { month: "short" } : { month: "long", year: "numeric" },
  ).format(date);
};

const dayMonth = (value: string) => {
  const date = new Date(`${value}T00:00:00`);
  return `${date.getDate()} ${new Intl.DateTimeFormat("en", { month: "short" }).format(date)}`;
};

function Anniversaries({
  items,
}: {
  items: { employee: { id: string; full_name: string }; date: string; years: number }[];
}) {
  return (
    <SectionCard title={t("upcomingAnniversaries")}>
      {items.length === 0 ? (
        <p className="muted">{t("noAnniversaries")}</p>
      ) : (
        <ul className="list">
          {items.slice(0, 6).map((item) => (
            <li key={`${item.employee.id}-${item.date}`}>
              <PersonCell
                name={item.employee.full_name}
                seed={item.employee.id}
                secondary={t("anniversaryLine", {
                  years: item.years === 1 ? t("yearsOne") : t("yearsMany", { count: item.years }),
                  date: dayMonth(item.date),
                })}
                link={<Link to={`/employees/${item.employee.id}`}>{item.employee.full_name}</Link>}
              />
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

function RecentChanges() {
  const { me } = useSession();
  const feed = useQuery({
    queryKey: ["audit-recent"],
    queryFn: () => call(auditEntriesList({ query: { limit: 6 } })),
  });
  const accounts = useAccountDirectory(can(me, "accounts.user.view"));
  const names = useKnownNames(undefined);
  const actorName = (entry: AuditEntry) => {
    if (entry.actor_type === "system" || !entry.actor_user_id) return t("system");
    const user = accounts.data?.get(entry.actor_user_id);
    return user ? user.display_name || user.email : t("someUser");
  };
  return (
    <SectionCard
      title={t("recentChanges")}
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

function Dashboard() {
  const { me } = useSession();
  const summary = useQuery({
    queryKey: ["workforce-summary"],
    queryFn: () => call(employeesSummary()),
  });
  const data = summary.data;
  if (summary.isPending) return <Loading />;
  if (!data) return <ErrorBanner error={summary.error} />;
  const departments = topSlices(data.by_department, 8);
  const branches = topSlices(data.by_branch, 6);
  return (
    <>
      <ErrorBanner error={summary.error} />
      <div className="stat-row" role="group" aria-label={t("organizationFacts")}>
        <StatTile
          label={t("headcount")}
          value={data.active}
          note={data.inactive > 0 ? t("inactivePeople", { count: data.inactive }) : undefined}
        />
        <StatTile label={t("newThisMonth")} value={data.joined_this_month} />
        <StatTile label={t("leftLast90")} value={data.left_last_90_days} />
        <StatTile label={t("withoutManager")} value={data.without_manager} />
      </div>
      <div className="grid-2">
        <SectionCard title={t("headcountByDepartment")}>
          {departments.length === 0 ? (
            <p className="muted">{t("noPeopleYet")}</p>
          ) : (
            <BarChart name={t("headcountByDepartment")} slices={departments} />
          )}
        </SectionCard>
        <SectionCard title={t("byBranch")}>
          {branches.length === 0 ? (
            <p className="muted">{t("noPeopleYet")}</p>
          ) : (
            <Donut name={t("byBranch")} slices={branches} />
          )}
        </SectionCard>
      </div>
      <div className="grid-2 grid-2-wide">
        <SectionCard title={t("newHires")} description={t("newHiresHelp")}>
          {data.hires_by_month.every((m) => m.count === 0) ? (
            <p className="muted">{t("noHiresLastYear")}</p>
          ) : (
            <Columns
              name={t("newHires")}
              points={data.hires_by_month.map((m) => ({
                key: m.month,
                label: monthName(m.month, "short"),
                full: monthName(m.month, "long"),
                value: m.count,
              }))}
            />
          )}
        </SectionCard>
        <Anniversaries items={data.anniversaries} />
      </div>
      {can(me, "audit.log.view") ? <RecentChanges /> : null}
    </>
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
  const browse = moduleOn(me, "people") && reachBeyondOwn(me) && can(me, "people.employee.view");
  const actions: ReactNode[] = [];
  if (can(me, "people.employee.create"))
    actions.push(
      <ButtonLink key="e" kind="primary" icon={UserPlus} to="/employees/new">
        {t("addEmployee")}
      </ButtonLink>,
    );
  if (browse)
    actions.push(
      <ButtonLink key="o" icon={Share2} to="/org-chart">
        {t("orgChart")}
      </ButtonLink>,
    );
  if (!browse && can(me, "accounts.user.create"))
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
      <div className="home-cards">
        <CommHomeCards />
        <LeaveHomeCards />
        <AttendanceHomeCards />
        <WorkHomeCards />
        <FinanceHomeCards />
        <SalesHomeCards />
        <HrHomeCards />
      </div>
      {browse ? <Dashboard /> : <Myself />}
      {!browse && can(me, "audit.log.view") ? <RecentChanges /> : null}
    </Page>
  );
}
