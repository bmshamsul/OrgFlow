import { leaveApplicationsList, leaveCalendar, type LeaveApplication } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";

import { call } from "../api";
import { Combobox } from "../components/Combobox";
import { RequestStatus, TypeLabel } from "../components/LeaveBits";
import { Tabs } from "../components/Tabs";
import {
  Button,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Page,
  Pager,
  SectionCard,
  SkeletonRows,
  TableWrap,
  rowOpener,
} from "../components/ui";
import { departmentOptions, useBranches, useDepartments } from "../data";
import {
  as,
  formatDays,
  formatRange,
  isoDate,
  useHolidays,
  useLeaveOn,
  useLeaveTypes,
  type PersonBrief,
  type TypeRef,
} from "../leaveData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";
import { useQueryPage } from "../queryState";
import { orgToday } from "../orgDate";

const PAGE_SIZE = 20;

type Away = {
  application_id: string;
  employee: { id: string; full_name: string };
  leave_type: TypeRef;
  start_date: string;
  end_date: string;
  half_day: boolean;
  days: string;
  status: string;
};

function useScopeFilters() {
  const departments = useDepartments();
  const branches = useBranches();
  return {
    departments,
    branches,
    departmentChoices: departmentOptions(departments.data),
    branchChoices: (branches.data ?? [])
      .filter((b) => b.is_active)
      .map((b) => ({ value: b.id, label: b.name })),
  };
}

function weekdayName(date: Date): string {
  return new Intl.DateTimeFormat("en", { weekday: "long" }).format(date).toLowerCase();
}

export function CalendarView() {
  const { me } = useSession();
  // The calendar's "today" is the organization's day, not the browser's.
  const [ty = 1970, tm = 1, td = 1] = orgToday(me).split("-").map(Number);
  const today = new Date(ty, tm - 1, td);
  const [month, setMonth] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const [department, setDepartment] = useState("");
  const [branch, setBranch] = useState("");
  const filters = useScopeFilters();
  const first = month;
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  // Monday-first grid: the weeks that touch the month.
  const lead = (first.getDay() + 6) % 7;
  const gridStart = new Date(first.getFullYear(), first.getMonth(), 1 - lead);
  const weeks = Math.ceil((lead + last.getDate()) / 7);
  const gridEnd = new Date(
    gridStart.getFullYear(),
    gridStart.getMonth(),
    gridStart.getDate() + weeks * 7 - 1,
  );
  const from = isoDate(gridStart);
  const to = isoDate(gridEnd);
  const away = useQuery({
    queryKey: ["leave", "calendar", { from, to, department, branch }],
    queryFn: () =>
      call(
        leaveCalendar({
          query: { from, to, department: department || undefined, branch: branch || undefined },
        }),
      ),
  });
  const holidays = useHolidays(month.getFullYear());
  const nextYear = useHolidays(
    gridEnd.getFullYear(),
    gridEnd.getFullYear() !== month.getFullYear(),
  );
  const holidayByDate = new Map(
    [...(holidays.data ?? []), ...(nextYear.data ?? [])].map((h) => [h.date, h.name] as const),
  );
  const off = new Set(me?.organization?.weekly_off_days ?? []);
  const items = as<Away[]>(away.data ?? []);
  const days = useMemo(
    () =>
      Array.from({ length: weeks * 7 }, (_, i) => {
        const date = new Date(
          gridStart.getFullYear(),
          gridStart.getMonth(),
          gridStart.getDate() + i,
        );
        return { date, key: isoDate(date) };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [from, weeks],
  );
  const title = new Intl.DateTimeFormat("en", { month: "long", year: "numeric" }).format(month);
  const monthItems = items.filter(
    (i) => i.end_date >= isoDate(first) && i.start_date <= isoDate(last),
  );
  const todayKey = isoDate(today);
  const shift = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));

  return (
    <div className="tab-stack">
      <SectionCard
        title={title}
        actions={
          <div className="year-switch" role="group" aria-label={t("calendarMonth")}>
            <Button icon={ChevronLeft} aria-label={t("previousMonth")} onClick={() => shift(-1)} />
            <Button onClick={() => setMonth(new Date(today.getFullYear(), today.getMonth(), 1))}>
              {t("today")}
            </Button>
            <Button icon={ChevronRight} aria-label={t("nextMonth")} onClick={() => shift(1)} />
          </div>
        }
        flush
      >
        <div className="toolbar">
          <Combobox
            label={t("department")}
            hideLabel
            className="toolbar-combo"
            options={filters.departmentChoices}
            value={department}
            onChange={setDepartment}
            placeholder={t("allDepartments")}
            clearable
          />
          <Combobox
            label={t("branch")}
            hideLabel
            className="toolbar-combo"
            options={filters.branchChoices}
            value={branch}
            onChange={setBranch}
            placeholder={t("allBranches")}
            clearable
          />
        </div>
        <ErrorBanner error={away.error} />
        <TableWrap label={t("calendarFor", { month: title })}>
          <table className="calendar" aria-busy={away.isPending || undefined}>
            <caption className="sr-only">{t("calendarFor", { month: title })}</caption>
            <thead>
              <tr>
                {days.slice(0, 7).map(({ date, key }) => (
                  <th key={key} scope="col">
                    {new Intl.DateTimeFormat("en", { weekday: "short" }).format(date)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: weeks }, (_, week) => (
                <tr key={week}>
                  {days.slice(week * 7, week * 7 + 7).map(({ date, key }) => {
                    const inMonth = date.getMonth() === month.getMonth();
                    const here = items.filter((i) => i.start_date <= key && i.end_date >= key);
                    const holiday = holidayByDate.get(key);
                    const weekend = off.has(weekdayName(date));
                    return (
                      <td
                        key={key}
                        className={[
                          "cal-day",
                          inMonth ? "" : "cal-outside",
                          weekend ? "cal-off" : "",
                          key === todayKey ? "cal-today" : "",
                        ].join(" ")}
                      >
                        <span className="cal-number">{date.getDate()}</span>
                        {holiday ? <span className="cal-holiday">{holiday}</span> : null}
                        <ul className="cal-items">
                          {here.slice(0, 3).map((item) => (
                            <li
                              key={`${item.application_id}-${key}`}
                              className={`cal-item type-color-${item.leave_type.color % 8}${item.status === "pending" ? " cal-pending" : ""}`}
                              title={`${item.employee.full_name}: ${item.leave_type.name}`}
                            >
                              <span className="cal-item-text">{item.employee.full_name}</span>
                            </li>
                          ))}
                          {here.length > 3 ? (
                            <li className="cal-more">
                              {t("moreAway", { count: here.length - 3 })}
                            </li>
                          ) : null}
                        </ul>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </SectionCard>
      <SectionCard title={t("awayThisMonth")} description={t("awayThisMonthHelp")}>
        {monthItems.length === 0 ? (
          <p className="muted">{away.isPending ? t("loading") : t("nobodyAway")}</p>
        ) : (
          <ul className="list away-list">
            {monthItems.map((item) => (
              <li key={item.application_id}>
                <span>
                  <strong>{item.employee.full_name}</strong>
                  <span className="muted">
                    {" "}
                    · <TypeLabel type={item.leave_type} /> ·{" "}
                    {formatRange(item.start_date, item.end_date)}
                    {item.half_day ? ` (${t("halfDay")})` : ` · ${formatDays(item.days)}`}
                  </span>
                </span>
                {item.status === "pending" ? <RequestStatus status="pending" /> : null}
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}

function TeamApplications() {
  const navigate = useNavigate();
  const [page, setPage] = useQueryPage("apps.");
  const [status, setStatus] = useState("");
  const [department, setDepartment] = useState("");
  const [leaveType, setLeaveType] = useState("");
  const filters = useScopeFilters();
  const types = useLeaveTypes(true);
  const list = useQuery({
    queryKey: ["leave", "team", { page, status, department, leaveType }],
    queryFn: () =>
      call(
        leaveApplicationsList({
          query: {
            page,
            page_size: PAGE_SIZE,
            status: status || undefined,
            department: department || undefined,
            leave_type: leaveType || undefined,
          },
        }),
      ),
  });
  const rows: LeaveApplication[] = list.data?.results ?? [];
  const reset = () => setPage(1);
  return (
    <SectionCard flush>
      <div className="toolbar">
        <FilterSelect
          label={t("filterByStatus")}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            reset();
          }}
          options={[
            { value: "", label: t("allStatuses") },
            { value: "pending", label: t("status.pending") },
            { value: "approved", label: t("status.approved") },
            { value: "rejected", label: t("status.rejected") },
            { value: "cancelled", label: t("status.cancelled") },
          ]}
        />
        <Combobox
          label={t("department")}
          hideLabel
          className="toolbar-combo"
          options={filters.departmentChoices}
          value={department}
          onChange={(value) => {
            setDepartment(value);
            reset();
          }}
          placeholder={t("allDepartments")}
          clearable
        />
        <Combobox
          label={t("leaveType")}
          hideLabel
          className="toolbar-combo"
          options={(types.data ?? []).map((x) => ({ value: x.id, label: x.name }))}
          value={leaveType}
          onChange={(value) => {
            setLeaveType(value);
            reset();
          }}
          placeholder={t("allLeaveTypes")}
          clearable
        />
      </div>
      <ErrorBanner error={list.error} />
      {!list.isPending && rows.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title={t("noTeamApplications")}
          body={t("noApplicationsBody")}
        />
      ) : (
        <TableWrap label={t("teamApplications")}>
          <table className="data-table table-clickable">
            <thead>
              <tr>
                <th scope="col">{t("employee")}</th>
                <th scope="col">{t("leaveType")}</th>
                <th scope="col">{t("dates")}</th>
                <th scope="col">{t("days")}</th>
                <th scope="col">{t("status")}</th>
              </tr>
            </thead>
            <tbody>
              {list.isPending ? <SkeletonRows columns={5} /> : null}
              {rows.map((a) => {
                const person = as<PersonBrief>((a as { employee?: unknown }).employee);
                return (
                  <tr key={a.id} onClick={rowOpener(() => navigate(`/leave/applications/${a.id}`))}>
                    <td>
                      <Link to={`/leave/applications/${a.id}`}>{person.full_name}</Link>
                      {person.department ? (
                        <div className="muted">{person.department.name}</div>
                      ) : null}
                    </td>
                    <td>
                      <TypeLabel type={as<TypeRef>(a.leave_type)} />
                    </td>
                    <td>{formatRange(a.start_date, a.end_date)}</td>
                    <td>{formatDays(a.days)}</td>
                    <td>
                      <RequestStatus status={a.status} notice={a.is_notice} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
      {list.data && list.data.count > PAGE_SIZE ? (
        <Pager page={page} pageSize={PAGE_SIZE} count={list.data.count} onPage={setPage} />
      ) : null}
    </SectionCard>
  );
}

export function TeamLeave() {
  const on = useLeaveOn("applications");
  const { me } = useSession();
  const [params, setParams] = useSearchParams();
  if (!on || !can(me, "leave.application.view")) return <NotFound />;
  const tab = params.get("tab") ?? "calendar";
  return (
    <Page title={t("teamLeave")} description={t("teamLeaveDescription")}>
      <Tabs
        label={t("teamLeaveTabs")}
        active={tab}
        onChange={(key) => setParams(key === "calendar" ? {} : { tab: key }, { replace: true })}
        tabs={[
          { key: "calendar", label: t("calendar"), panel: <CalendarView /> },
          { key: "applications", label: t("applications"), panel: <TeamApplications /> },
        ]}
      />
    </Page>
  );
}
