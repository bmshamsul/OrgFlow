import { orgYear } from "../orgDate";
import { employeesGet, leaveMyBalances, attendanceMyToday, tasksMyList } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { CheckCheck } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";

import { call } from "../api";
import { Avatar } from "./Avatar";
import { EmptyState, SectionCard } from "./ui";
import { as, clockTime, useAttendanceOn, type AttToday } from "../attendanceData";
import {
  announcementsOn,
  messagingOn,
  useAnnouncementsSummary,
  useMessagingSummary,
} from "../commData";
import { hrOn, openItemCount, useMyRequests } from "../hrData";
import { formatDays, useApprovalsAvailable, useLeaveOn, usePendingApprovals } from "../leaveData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { useOn, type Page, type Task } from "../workData";

type Balance = { leave_type: { id: string; name: string }; available: string | number };

/** The signed-in person at the top of Home: who they are, their time off and today. */
export function HomePersonal() {
  const { me } = useSession();
  const own = me?.employee;
  const detail = useQuery({
    queryKey: ["employee", own?.id],
    queryFn: () => call(employeesGet({ path: { employee_id: own?.id ?? "" } })),
    // The own record is read with people.employee.view; without it the panel uses /me.
    enabled: Boolean(own) && can(me, "people.employee.view"),
    retry: false,
  });
  const leaveOn = useLeaveOn("balances") && can(me, "leave.application.apply");
  const balances = useQuery({
    enabled: Boolean(own) && leaveOn,
    queryKey: ["leave", "balances", orgYear(me)],
    queryFn: () => call(leaveMyBalances({ query: { year: orgYear(me) } })),
    retry: false,
  });
  const attendanceOn = useAttendanceOn("checkin") && can(me, "attendance.record.checkin");
  const today = useQuery({
    enabled: Boolean(own) && attendanceOn,
    queryKey: ["attendance", "today"],
    queryFn: () => call(attendanceMyToday()).then((r) => as<AttToday>(r)),
    refetchInterval: 60_000,
    retry: false,
  });
  if (!own) return null;
  const e = detail.data;
  const rows = as<Balance[]>(balances.data ?? []);
  const showLeave = leaveOn && !balances.isError;
  const showToday = attendanceOn && !today.isError;
  const zone = today.data?.time_zone || "UTC";
  const open = today.data?.open_record;
  const day = today.data?.day;
  const facts: { label: string; value: ReactNode }[] = [
    { label: t("hmDepartment"), value: e?.department?.name },
    { label: t("hmBranch"), value: e?.branch?.name },
    {
      label: t("hmReportsTo"),
      value: e?.manager ? (
        <Link to={`/employees/${e.manager.id}`}>{e.manager.full_name}</Link>
      ) : null,
    },
    { label: t("hmEmployeeCode"), value: e?.employee_code ?? own.employee_code },
  ].filter((f) => f.value);
  return (
    <section className="home-me" aria-label={t("hmAboutMe")} data-testid="home-personal">
      <div className="home-me-person">
        <Avatar name={own.full_name} seed={own.id} size={80} />
        <div className="home-me-text">
          <h2 className="home-me-name">
            <Link to={`/employees/${own.id}`}>{own.full_name}</Link>
          </h2>
          <p className="home-me-title">{own.job_title || e?.job_title || ""}</p>
          <dl className="home-me-facts">
            {facts.map((f) => (
              <div key={f.label}>
                <dt>{f.label}</dt>
                <dd>{f.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
      {showLeave ? (
        <div className="home-me-block" data-testid="home-timeoff">
          <h3 className="home-me-heading">{t("hmTimeOff")}</h3>
          {rows.length === 0 ? (
            <p className="muted">{t("hmNoBalances")}</p>
          ) : (
            <ul className="home-balances">
              {rows.slice(0, 4).map((b) => (
                <li key={b.leave_type.id}>
                  <span className="home-balance-number">{formatDays(b.available)}</span>
                  <span className="home-balance-type">{b.leave_type.name}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="home-me-link">
            <Link to="/leave">{t("hmTimeOffAll")}</Link>
          </p>
        </div>
      ) : null}
      {showToday ? (
        <div className="home-me-block" data-testid="home-today">
          <h3 className="home-me-heading">{t("hmToday")}</h3>
          <p className="home-today-line" aria-live="polite">
            {today.isPending
              ? t("loading")
              : open && open.work_date === today.data?.date
                ? t("hmCheckedIn", { time: clockTime(open.check_in_at, zone) })
                : day?.check_in_at && day.check_out_at
                  ? t("hmCheckedOut", {
                      in: clockTime(day.check_in_at, zone),
                      out: clockTime(day.check_out_at, zone),
                    })
                  : t("hmNotCheckedIn")}
          </p>
          <p className="home-me-link">
            <Link to="/attendance">{t("hmTodayOpen")}</Link>
          </p>
        </div>
      ) : null}
    </section>
  );
}

function useTaskCount(view: string, enabled: boolean): number {
  return (
    useQuery({
      enabled,
      queryKey: ["tasks", "mine", "home-count", view],
      queryFn: () =>
        call(tasksMyList({ query: { view, page: 1, page_size: 1 } })).then(
          (r) => as<Page<Task>>(r).count,
        ),
      retry: false,
    }).data ?? 0
  );
}

type Todo = { key: string; label: string; count: number; to: string };

/** One plain list of what waits for the person, from the counts the app already has. */
export function MyTodos() {
  const { me } = useSession();
  const approvals = usePendingApprovals(useApprovalsAvailable()).data ?? 0;
  const announcements = useAnnouncementsSummary(announcementsOn(me)).data?.unread ?? 0;
  const messages = useMessagingSummary(messagingOn(me)).data?.unread_messages ?? 0;
  const tasksOn = useOn("tasks", "tasks") && can(me, "tasks.task.create");
  const dueToday = useTaskCount("today", tasksOn);
  const overdue = useTaskCount("overdue", tasksOn);
  const profileItems = openItemCount(
    useMyRequests(Boolean(me?.employee) && hrOn(me, "profiles")).data,
  );
  const todos: Todo[] = [
    { key: "approvals", label: t("hmTodoApprovals"), count: approvals, to: "/approvals" },
    { key: "overdue", label: t("hmTodoTasksOverdue"), count: overdue, to: "/tasks" },
    { key: "today", label: t("hmTodoTasksToday"), count: dueToday, to: "/tasks" },
    {
      key: "announcements",
      label: t("hmTodoAnnouncements"),
      count: announcements,
      to: "/announcements",
    },
    { key: "messages", label: t("hmTodoMessages"), count: messages, to: "/messaging" },
    {
      key: "profile",
      label: t("hrReqTodo", { count: profileItems }),
      count: profileItems,
      to: me?.employee ? `/employees/${me.employee.id}?tab=requests` : "/",
    },
  ].filter((x) => x.count > 0);
  return (
    <SectionCard title={t("hmTodos")} className="home-todos">
      {todos.length === 0 ? (
        <EmptyState icon={CheckCheck} title={t("hmTodosEmptyTitle")} body={t("hmTodosEmptyBody")} />
      ) : (
        <ul className="todo-list" data-testid="home-todos">
          {todos.map((todo) => (
            <li key={todo.key}>
              <Link to={todo.to} className="todo-row">
                <span className="todo-count" aria-hidden="true">
                  {todo.count > 99 ? "99+" : todo.count}
                </span>
                <span>
                  <span className="sr-only">{todo.count}: </span>
                  {todo.label}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
